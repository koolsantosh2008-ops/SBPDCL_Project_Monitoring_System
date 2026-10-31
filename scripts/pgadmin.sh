#!/usr/bin/env bash
# pgAdmin on the AWS demo host, served at https://<site>/pgadmin for people who need to look at the data.
#   scripts/pgadmin.sh     (re)create it — safe to run again, e.g. after a pgAdmin upgrade or a password change
#
# - Always on (restarts with the server). CloudFront → host port 8080, which only CloudFront can reach.
# - Signs in with  viewer@sbpdcl.co.in  + the password in Parameter Store /sbpdcl/pgadmin-password.
# - Connects to the database as the READ-ONLY role "viewer" (password in /sbpdcl/db-viewer-password, filled
#   in automatically). It can read every table except login secrets; it cannot change anything.
set -euo pipefail
source "$(dirname "$0")/_aws.sh"
IMAGE=dpage/pgadmin4:9.18.0
LOGIN=viewer@sbpdcl.co.in

for p in /sbpdcl/pgadmin-password /sbpdcl/db-viewer-password; do
  aws ssm get-parameter --name $p >/dev/null 2>&1 || {
    aws ssm put-parameter --name $p --type SecureString --value "$(openssl rand -hex 12)" >/dev/null
    echo "  created $p"
  }
done

echo "▶ Setting up pgAdmin on $INSTANCE"
run "$(cat <<HOST
set -e
get() { aws ssm get-parameter --region $REGION --name "\$1" --with-decryption --query Parameter.Value --output text; }
# earlier on-demand tools, no longer used
docker rm -f sbpdcl-portainer sbpdcl-pgadmin >/dev/null 2>&1 || true
rm -rf /var/lib/sbpdcl/portainer /var/lib/sbpdcl/pgadmin

# ---- read-only database role ----
VPW=\$(get /sbpdcl/db-viewer-password)
docker exec -i sbpdcl-db psql -q -U sbpdcl -d sbpdcl_pms -v ON_ERROR_STOP=1 -v vpw="\$VPW" <<'SQL'
SELECT 'CREATE ROLE viewer LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'viewer') \gexec
ALTER ROLE viewer PASSWORD :'vpw';
ALTER ROLE viewer SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE sbpdcl_pms TO viewer;
GRANT USAGE ON SCHEMA public TO viewer;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO viewer;
ALTER DEFAULT PRIVILEGES FOR ROLE sbpdcl IN SCHEMA public GRANT SELECT ON TABLES TO viewer;
-- login secrets stay hidden
REVOKE SELECT ON sessions, login_challenges, users FROM viewer;
SELECT format('GRANT SELECT (%s) ON users TO viewer', string_agg(quote_ident(column_name), ', '))
  FROM information_schema.columns WHERE table_name = 'users' AND column_name <> 'password_hash' \gexec
SQL
echo "read-only role ready"

# ---- pgAdmin ----
D=/var/lib/sbpdcl/pgadmin-web
U=\$D/data/storage/$(echo $LOGIN | tr @ _)
mkdir -p \$U
cat > \$D/servers.json <<'J'
{ "Servers": { "1": { "Name": "SBPDCL PMS (live data, read-only)", "Group": "Servers", "Host": "sbpdcl-db", "Port": 5432,
  "MaintenanceDB": "sbpdcl_pms", "Username": "viewer", "SSLMode": "prefer", "PassFile": "/pgpass" } } }
J
umask 077; printf 'sbpdcl-db:5432:*:viewer:%s\n' "\$VPW" > \$U/pgpass
chown -R 5050:5050 \$D
docker rm -f sbpdcl-pgadmin-web >/dev/null 2>&1 || true
docker run -d --name sbpdcl-pgadmin-web --network sbpdcl --restart unless-stopped --memory 350m -p 8080:80 \
  -e PGADMIN_DEFAULT_EMAIL=$LOGIN -e PGADMIN_DEFAULT_PASSWORD="\$(get /sbpdcl/pgadmin-password)" \
  -e SCRIPT_NAME=/pgadmin -e PGADMIN_CONFIG_MAX_LOGIN_ATTEMPTS=10 -e PGADMIN_CONFIG_ENHANCED_COOKIE_PROTECTION=False \
  -e PGADMIN_REPLACE_SERVERS_ON_STARTUP=True -e GUNICORN_CMD_ARGS="--keep-alive 75" \
  -v \$D/data:/var/lib/pgadmin -v \$D/servers.json:/pgadmin4/servers.json:ro \
  $IMAGE >/dev/null
for i in \$(seq 1 60); do curl -sf -o /dev/null http://127.0.0.1:8080/pgadmin/misc/ping && break; sleep 3; done
curl -sf -o /dev/null http://127.0.0.1:8080/pgadmin/misc/ping && echo "pgAdmin is up" || { docker logs --tail 20 sbpdcl-pgadmin-web; exit 1; }
# the read-only login works
docker exec -e PGPASSWORD="\$VPW" sbpdcl-db psql -U viewer -h 127.0.0.1 -d sbpdcl_pms -Atc "SELECT 'viewer can read ' || count(*) || ' projects' FROM projects"
docker exec -e PGPASSWORD="\$VPW" sbpdcl-db psql -U viewer -h 127.0.0.1 -d sbpdcl_pms -Atc "DELETE FROM bills" 2>&1 | tail -1
HOST
)"
echo "▶ pgAdmin: $(node -p "require('$ROOT/infra/outputs.json').SbpdclPms.Url")/pgadmin   login $LOGIN"

#!/usr/bin/env bash
# pgAdmin for the AWS demo database, running on the EC2 host and reachable only through an SSM tunnel.
#   scripts/pgadmin.sh     start pgAdmin on the host → open http://localhost:5050 (Ctrl-C stops it again)
#
# pgAdmin listens on the host's 127.0.0.1 only; nothing is opened to the internet. It is stopped when you
# exit so the small (1 GB) server keeps its memory for the API and database. Its settings are kept.
# NOTE: this is the live demo data — edits are real.
set -euo pipefail
source "$(dirname "$0")/_aws.sh"
IMAGE=dpage/pgadmin4:9.18.0

echo "▶ Starting pgAdmin on $INSTANCE"
run "$(cat <<HOST
set -e
D=/var/lib/sbpdcl/pgadmin
mkdir -p \$D/data
DBPW=\$(aws ssm get-parameter --region $REGION --name /sbpdcl/db-password --with-decryption --query Parameter.Value --output text)
cat > \$D/servers.json <<'J'
{ "Servers": { "1": { "Name": "SBPDCL PMS (AWS demo)", "Group": "Servers", "Host": "sbpdcl-db", "Port": 5432,
  "MaintenanceDB": "sbpdcl_pms", "Username": "sbpdcl", "SSLMode": "prefer", "PassFile": "/pgpass" } } }
J
umask 077; printf 'sbpdcl-db:5432:*:sbpdcl:%s\n' "\$DBPW" > \$D/pgpass
chown -R 5050:5050 \$D
if ! docker ps --format '{{.Names}}' | grep -qx sbpdcl-pgadmin; then
  docker rm -f sbpdcl-pgadmin >/dev/null 2>&1 || true
  docker run -d --name sbpdcl-pgadmin --network sbpdcl --restart no --memory 350m -p 127.0.0.1:5050:80 \
    -e PGADMIN_DEFAULT_EMAIL=pgadmin4@pgadmin.org -e PGADMIN_DEFAULT_PASSWORD=\$(openssl rand -hex 16) \
    -e PGADMIN_CONFIG_SERVER_MODE=False -e PGADMIN_CONFIG_MASTER_PASSWORD_REQUIRED=False \
    -v \$D/data:/var/lib/pgadmin -v \$D/servers.json:/pgadmin4/servers.json:ro -v \$D/pgpass:/pgpass:ro \
    $IMAGE >/dev/null
fi
for i in \$(seq 1 60); do curl -sf -o /dev/null http://127.0.0.1:5050/misc/ping && break; sleep 3; done
curl -sf -o /dev/null http://127.0.0.1:5050/misc/ping && echo "pgAdmin is up" || { docker logs --tail 20 sbpdcl-pgadmin; exit 1; }
HOST
)"

serve 5050 pgAdmin "docker rm -f sbpdcl-pgadmin >/dev/null; echo stopped"

#!/usr/bin/env bash
# pgAdmin for the AWS demo database, running on the EC2 host and reachable only through an SSM tunnel.
#   scripts/pgadmin.sh     start pgAdmin on the host → open http://localhost:5050 (Ctrl-C stops it again)
#
# pgAdmin listens on the host's 127.0.0.1 only; nothing is opened to the internet. It is stopped when you
# exit so the small (1 GB) server keeps its memory for the API and database. Its settings are kept.
# NOTE: this is the live demo data — edits are real.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXPECTED_ACCOUNT=521218410307
REGION=ap-southeast-2
LOCAL_PORT=${LOCAL_PORT:-5050}
IMAGE=dpage/pgadmin4:9.18.0

export AWS_CONFIG_FILE="$ROOT/.aws/config" AWS_SHARED_CREDENTIALS_FILE="$ROOT/.aws/credentials"
export AWS_PROFILE=sbpdcl AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
export PATH="$ROOT/.tools/bin:$PATH"
command -v session-manager-plugin >/dev/null || { echo "session-manager-plugin missing: brew install --cask session-manager-plugin"; exit 1; }
aws sts get-caller-identity >/dev/null 2>&1 || { echo "Not signed in. Run: AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region $REGION"; exit 1; }
[ "$(aws sts get-caller-identity --query Account --output text)" = "$EXPECTED_ACCOUNT" ] || { echo "Refusing: wrong AWS account"; exit 1; }
INSTANCE=$(node -p "require('$ROOT/infra/outputs.json').SbpdclPms.InstanceId")

run() { # run a shell script on the host; prints its output, fails if it fails
  local id status
  id=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --timeout-seconds 600 \
        --parameters "commands=[\"echo $(printf '%s' "$1" | base64 | tr -d '\n') | base64 -d | bash\"]" --query Command.CommandId --output text)
  for i in $(seq 1 120); do
    status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
    case $status in Success|Failed|Cancelled|TimedOut) break ;; esac; sleep 3
  done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE" --query '[StandardOutputContent,StandardErrorContent]' --output text | sed '/^\s*$/d' | tail -15
  [ "$status" = Success ]
}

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

stop() { echo; echo "▶ Stopping pgAdmin on the host"; run "docker rm -f sbpdcl-pgadmin >/dev/null; echo stopped" || true; }
trap 'kill $TUNNEL 2>/dev/null; stop' EXIT
trap 'exit 0' INT TERM

aws ssm start-session --target "$INSTANCE" --document-name AWS-StartPortForwardingSession \
  --parameters "{\"portNumber\":[\"5050\"],\"localPortNumber\":[\"$LOCAL_PORT\"]}" >/dev/null &
TUNNEL=$!
for i in $(seq 1 30); do nc -z localhost "$LOCAL_PORT" 2>/dev/null && break; sleep 1; done
echo "▶ pgAdmin: http://localhost:$LOCAL_PORT   (Ctrl-C to close and stop it)"
[ -t 1 ] && open "http://localhost:$LOCAL_PORT" || true
wait $TUNNEL

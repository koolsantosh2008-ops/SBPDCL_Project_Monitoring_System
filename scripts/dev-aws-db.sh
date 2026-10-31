#!/usr/bin/env bash
# Run the local API against the database (and S3 files) of the AWS demo.
#   scripts/dev-aws-db.sh           tunnel + local API on :3000 (start the UI separately: cd frontend && npm run dev)
#   scripts/dev-aws-db.sh --tunnel  tunnel only: Postgres on localhost:15432 (for psql / DBeaver)
#
# The database is never exposed to the internet: this opens an SSM port-forwarding session through the
# EC2 host. Uses ONLY the project-local AWS login in .aws/ (profile "sbpdcl"). Secrets are never printed.
# NOTE: this is the live demo data. db:reset is blocked here; anything else you change is real.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXPECTED_ACCOUNT=${SBPDCL_ACCOUNT:-521218410307}   # override for another account
REGION=${SBPDCL_REGION:-ap-southeast-2}
LOCAL_PORT=${LOCAL_PORT:-15432}
TUNNEL_ONLY=false; [ "${1:-}" = --tunnel ] && TUNNEL_ONLY=true

export AWS_CONFIG_FILE="$ROOT/.aws/config" AWS_SHARED_CREDENTIALS_FILE="$ROOT/.aws/credentials"
export AWS_PROFILE=sbpdcl AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
export PATH="$ROOT/.tools/bin:$PATH"   # session-manager-plugin (unpacked here, no admin rights needed)
command -v session-manager-plugin >/dev/null || { echo "session-manager-plugin missing: brew install --cask session-manager-plugin"; exit 1; }
aws sts get-caller-identity >/dev/null 2>&1 || { echo "Not signed in. Run: AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region $REGION"; exit 1; }
[ "$(aws sts get-caller-identity --query Account --output text)" = "$EXPECTED_ACCOUNT" ] || { echo "Refusing: wrong AWS account"; exit 1; }

# Stack outputs (bucket names, server id…). Written by `cdk deploy`; fetched from AWS on a fresh clone.
[ -f "$ROOT/infra/outputs.json" ] || aws cloudformation describe-stacks --stack-name SbpdclPms --query 'Stacks[0].Outputs' --output json \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0));console.log(JSON.stringify({SbpdclPms:Object.fromEntries(o.map(x=>[x.OutputKey,x.OutputValue]))},null,1))' > "$ROOT/infra/outputs.json"
out() { node -p "require('$ROOT/infra/outputs.json').SbpdclPms.$1"; }
INSTANCE=$(out InstanceId)

# The database container's address on the host's Docker network.
CMD=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript \
  --parameters '{"commands":["docker inspect -f \"{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}\" sbpdcl-db"]}' \
  --query Command.CommandId --output text)
for i in $(seq 1 30); do
  DB_IP=$(aws ssm get-command-invocation --command-id "$CMD" --instance-id "$INSTANCE" --query StandardOutputContent --output text 2>/dev/null | tr -d '[:space:]') || true
  [ -n "${DB_IP:-}" ] && break; sleep 2
done
[ -n "${DB_IP:-}" ] || { echo "Could not find the database container on $INSTANCE (is the instance running?)"; exit 1; }

echo "▶ Tunnel localhost:$LOCAL_PORT → $INSTANCE → Postgres"
aws ssm start-session --target "$INSTANCE" --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "{\"host\":[\"$DB_IP\"],\"portNumber\":[\"5432\"],\"localPortNumber\":[\"$LOCAL_PORT\"]}" >/dev/null &
TUNNEL=$!
trap 'kill $TUNNEL 2>/dev/null' EXIT INT TERM
for i in $(seq 1 30); do nc -z localhost "$LOCAL_PORT" 2>/dev/null && break; sleep 1; done
nc -z localhost "$LOCAL_PORT" || { echo "Tunnel did not open"; exit 1; }

if [ "$TUNNEL_ONLY" = true ]; then
  echo "  connect with user sbpdcl, database sbpdcl_pms, password from SSM /sbpdcl/db-password"
  echo "  (Ctrl-C to close)"
  wait $TUNNEL; exit
fi

DBPW=$(aws ssm get-parameter --name /sbpdcl/db-password --with-decryption --query Parameter.Value --output text)
# Short-lived credentials so the API can read/write the demo's S3 buckets (photos, bills).
eval "$(aws configure export-credentials --profile sbpdcl --format env)"; unset AWS_PROFILE

echo "▶ API on http://localhost:3000 using the AWS database and S3 (Ctrl-C to stop)"
cd "$ROOT/backend"
DB_TARGET=aws \
DATABASE_URL="postgres://sbpdcl:$DBPW@localhost:$LOCAL_PORT/sbpdcl_pms" \
STORAGE_DRIVER=s3 S3_MEDIA_BUCKET="$(out MediaBucket)" S3_DOCUMENTS_BUCKET="$(out DocumentsBucket)" \
SHOW_DEV_OTP=true \
  npm run dev

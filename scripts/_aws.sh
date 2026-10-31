# Shared helpers for the scripts that reach the AWS demo host (sourced, not run).
# Uses ONLY the project-local AWS login in .aws/ (profile "sbpdcl"). Secrets are never printed.

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXPECTED_ACCOUNT=${SBPDCL_ACCOUNT:-521218410307}   # override for another account
REGION=${SBPDCL_REGION:-ap-southeast-2}

export AWS_CONFIG_FILE="$ROOT/.aws/config" AWS_SHARED_CREDENTIALS_FILE="$ROOT/.aws/credentials"
export AWS_PROFILE=sbpdcl AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
export PATH="$ROOT/.tools/bin:$PATH"   # session-manager-plugin (unpacked here, no admin rights needed)
command -v session-manager-plugin >/dev/null || { echo "session-manager-plugin missing: brew install --cask session-manager-plugin"; exit 1; }
aws sts get-caller-identity >/dev/null 2>&1 || { echo "Not signed in. Run: AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region $REGION"; exit 1; }
[ "$(aws sts get-caller-identity --query Account --output text)" = "$EXPECTED_ACCOUNT" ] || { echo "Refusing: wrong AWS account"; exit 1; }
# Stack outputs (bucket names, server id…). Written by `cdk deploy`; fetched from AWS on a fresh clone.
[ -f "$ROOT/infra/outputs.json" ] || aws cloudformation describe-stacks --stack-name SbpdclPms --query 'Stacks[0].Outputs' --output json \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0));console.log(JSON.stringify({SbpdclPms:Object.fromEntries(o.map(x=>[x.OutputKey,x.OutputValue]))},null,1))' > "$ROOT/infra/outputs.json"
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

# Serve a port that listens on the host's 127.0.0.1 at localhost:<port>, until Ctrl-C; then run <cleanup>.
serve() { # serve <port> <name> <cleanup command for the host>
  local port=$1 name=$2 cleanup=$3
  aws ssm start-session --target "$INSTANCE" --document-name AWS-StartPortForwardingSession \
    --parameters "{\"portNumber\":[\"$port\"],\"localPortNumber\":[\"$port\"]}" >/dev/null &
  TUNNEL=$!
  trap "kill $TUNNEL 2>/dev/null; echo; echo '▶ Stopping $name on the host'; run '$cleanup' || true" EXIT
  trap 'exit 0' INT TERM
  for i in $(seq 1 30); do nc -z localhost "$port" 2>/dev/null && break; sleep 1; done
  echo "▶ $name: http://localhost:$port   (Ctrl-C to close and stop it)"
  [ -t 1 ] && open "http://localhost:$port" || true
  wait $TUNNEL
}

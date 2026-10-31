#!/usr/bin/env bash
# Deploy SBPDCL PMS to AWS (option A).
#   scripts/deploy.sh            infra + API + UI
#   scripts/deploy.sh --seed     …and load the small demo data (first time only)
#   scripts/deploy.sh --app      API + UI only (skip infrastructure)
#   scripts/deploy.sh --ui       UI only (website change)
#
# Uses ONLY the project-local AWS login in .aws/ (profile "sbpdcl"); your other
# AWS profiles are never read. Sign in first with:
#   AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region ap-southeast-2
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXPECTED_ACCOUNT=${SBPDCL_ACCOUNT:-521218410307}   # override for another account
REGION=${SBPDCL_REGION:-ap-southeast-2}
SEED=false; APP_ONLY=false; UI_ONLY=false
for a in "$@"; do case $a in --seed) SEED=true ;; --app) APP_ONLY=true ;; --ui) UI_ONLY=true; APP_ONLY=true ;; esac; done

say() { printf '\n\033[1;33m▶ %s\033[0m\n' "$*"; }

# ---- credentials: project-local profile only ----
export AWS_CONFIG_FILE="$ROOT/.aws/config" AWS_SHARED_CREDENTIALS_FILE="$ROOT/.aws/credentials"
# AWS CLI calls use the profile directly, so the browser-login session refreshes itself.
export AWS_PROFILE=sbpdcl
aws sts get-caller-identity >/dev/null 2>&1 || { echo "Not signed in. Run: AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region $REGION"; exit 1; }
# CDK gets a fresh short-lived copy of the credentials just for its own run.
cdk() { ( eval "$(aws configure export-credentials --profile sbpdcl --format env)"; unset AWS_PROFILE; npx cdk "$@" ); }
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION CDK_DEFAULT_REGION=$REGION JSII_SILENCE_WARNING_UNTESTED_NODE_VERSION=1
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
[ "$ACCOUNT" = "$EXPECTED_ACCOUNT" ] || { echo "Refusing: signed in to $ACCOUNT, expected $EXPECTED_ACCOUNT"; exit 1; }
export CDK_DEFAULT_ACCOUNT=$ACCOUNT
echo "Account $ACCOUNT · region $REGION"

# ---- secrets (created once; never printed) ----
ensure_param() {
  aws ssm get-parameter --name "$1" >/dev/null 2>&1 || {
    aws ssm put-parameter --name "$1" --type "$2" --value "$(openssl rand -hex 32)" >/dev/null
    echo "  created $1"
  }
}
say "Secrets in Parameter Store"
ensure_param /sbpdcl/jwt-secret SecureString
ensure_param /sbpdcl/db-password SecureString
ensure_param /sbpdcl/origin-secret String

# ---- infrastructure ----
cd "$ROOT/infra"
if [ "$APP_ONLY" = false ]; then
  say "Infrastructure (CDK)"
  PL=$(aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query 'PrefixLists[0].PrefixListId' --output text)
  echo "  CloudFront prefix list: $PL"
  aws cloudformation describe-stacks --stack-name CDKToolkit >/dev/null 2>&1 || cdk bootstrap "aws://$ACCOUNT/$REGION" -c cfPrefixList="$PL"
  cdk deploy SbpdclPms --require-approval never -c cfPrefixList="$PL" --outputs-file outputs.json
fi
# Stack outputs (bucket names, server id…). Written by `cdk deploy`; fetched from AWS on a fresh clone.
[ -f "$ROOT/infra/outputs.json" ] || aws cloudformation describe-stacks --stack-name SbpdclPms --query 'Stacks[0].Outputs' --output json \
  | node -e 'const o=JSON.parse(require("fs").readFileSync(0));console.log(JSON.stringify({SbpdclPms:Object.fromEntries(o.map(x=>[x.OutputKey,x.OutputValue]))},null,1))' > "$ROOT/infra/outputs.json"
out() { node -p "require('./outputs.json').SbpdclPms.$1"; }
REPO=$(out RepoUri); INSTANCE=$(out InstanceId); WEB=$(out WebBucket); DIST=$(out DistributionId); URL=$(out Url)

if [ "$UI_ONLY" = false ]; then
# ---- API image ----
say "API image → ECR"
TAG=$(date +%Y%m%d-%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "${REPO%%/*}" >/dev/null
docker build --platform linux/arm64 -t "$REPO:$TAG" -t "$REPO:latest" "$ROOT/backend"
docker push -q "$REPO:$TAG" && docker push -q "$REPO:latest"

# ---- start on the host via SSM ----
say "Waiting for the server to be ready"
for i in $(seq 1 60); do
  [ "$(aws ssm describe-instance-information --filters Key=InstanceIds,Values="$INSTANCE" --query 'InstanceInformationList[0].PingStatus' --output text 2>/dev/null)" = Online ] \
    && aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --parameters 'commands=["test -x /opt/sbpdcl/deploy.sh"]' --query Command.CommandId --output text >/dev/null 2>&1 && break
  sleep 10
done
run() { # run a shell command on the host and print its output
  local id status
  id=$(aws ssm send-command --instance-ids "$INSTANCE" --document-name AWS-RunShellScript --timeout-seconds 900 \
        --parameters "commands=[\"$1\"]" --query Command.CommandId --output text)
  for i in $(seq 1 120); do
    status=$(aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE" --query Status --output text 2>/dev/null || echo Pending)
    case $status in Success|Failed|Cancelled|TimedOut) break ;; esac; sleep 5
  done
  aws ssm get-command-invocation --command-id "$id" --instance-id "$INSTANCE" --query '[StandardOutputContent,StandardErrorContent]' --output text | tail -25
  [ "$status" = Success ]
}
say "Starting API ($TAG)"
# first boot may still be installing Docker
run "for i in \$(seq 1 60); do test -x /opt/sbpdcl/deploy.sh && systemctl is-active --quiet docker && break; sleep 5; done; /opt/sbpdcl/deploy.sh $TAG"

if [ "$SEED" = true ]; then
  say "Loading demo data"
  run "docker exec sbpdcl-api node dist/db/seed.js"
fi

fi # UI_ONLY

# ---- UI ----
say "UI → S3 + CloudFront"
cd "$ROOT/frontend"
VITE_DEMO=true npm run build >/dev/null
aws s3 sync dist "s3://$WEB" --delete --exclude index.html --cache-control "public,max-age=31536000,immutable" --only-show-errors
aws s3 cp dist/index.html "s3://$WEB/index.html" --cache-control "no-cache" --only-show-errors
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query Invalidation.Id --output text >/dev/null

say "Done → $URL"

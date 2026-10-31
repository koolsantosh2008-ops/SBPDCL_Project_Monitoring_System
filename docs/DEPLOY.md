# Deploying to AWS

The demo runs in AWS account `521218410307`, region **Sydney (`ap-southeast-2`)**. That account is a free-plan "project" which only allows its own region, so Mumbai is blocked there. Production should run in **SBPDCL's own AWS account in Mumbai**; see [Moving to production](#moving-to-production).

Live site: https://dxd3zq7x6yigu.cloudfront.net

## What runs

```
Browser ──HTTPS──► CloudFront ──/*──────────► S3 (website files)
                       ├──────/api/*────────► EC2 :80   → API container (Node.js)  ─┐
                       └──────/pgadmin*─────► EC2 :8080 → pgAdmin container (read-only) ─┤
                                                           PostgreSQL 16 container ◄─┘
                                              API ──► S3 media (photos/videos), S3 documents (bills, LOA copies, backups)
```

| Piece | Service |
|---|---|
| Website | S3 bucket (private) behind **CloudFront** (HTTPS) |
| API | Docker image in **ECR** (`sbpdcl-api`), running on one **EC2 t4g.micro** (AWS Graviton = **ARM64**, 1 GB RAM + 2 GB swap) with an Elastic IP |
| Database | **PostgreSQL 16 container on the same EC2 server**, not RDS (to save credits); data on the encrypted disk |
| Backups | `pg_dump` every night at 02:00 IST to the documents bucket, `backups/`, kept 30 days |
| Photos / videos | S3 **media** bucket (moved to cheaper storage after 90 days) |
| Bills, LOA copies | S3 **documents** bucket (versioned) |
| Data viewer | **pgAdmin** at `/pgadmin`, connected with a **read-only** database account |
| Secrets | SSM Parameter Store, under `/sbpdcl/…` |
| Logs | CloudWatch Logs `/sbpdcl/api` (30 days) |

- The server accepts traffic **only from CloudFront**: AWS's CloudFront address list plus a secret header for `/api`. No SSH port is open; admin access is through **SSM Session Manager**.
- Everything is defined in `infra/` (AWS CDK) and deployed by `scripts/deploy.sh`.
- Rough cost is **US$12–18 a month**, paid from the account's credits.

## 1. Install these on your computer (once)

| Tool | Why | Get it |
|---|---|---|
| Node.js 22+ | Builds the website and runs CDK | [nodejs.org](https://nodejs.org) |
| Docker Desktop | Builds the API image | [docker.com](https://www.docker.com/products/docker-desktop/) |
| AWS CLI v2, **2.32 or newer** | Talks to AWS; has the `aws login` browser sign-in | [AWS CLI install guide](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) |
| bash | The deploy scripts are bash | Built in on macOS/Linux; on Windows use **WSL** (below) |
| AWS Session Manager plugin | Only for `scripts/pgadmin.sh`, `scripts/dev-aws-db.sh` and server commands, not for deploying | [Plugin install guide](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html) (macOS: `brew install --cask session-manager-plugin`) |

## 2. Sign in to AWS

The scripts use **only** a project-local AWS profile in `.aws/` inside the repo; your other AWS profiles are never touched. `.aws/` is git-ignored.

```bash
mkdir -p .aws && printf '[profile sbpdcl]\nregion = ap-southeast-2\n' > .aws/config    # first time only
AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region ap-southeast-2
```

A browser page opens: sign in to the AWS account and click **Allow**. The sign-in lasts a few hours; when a deploy says `Not signed in`, run the `aws login` line again.

## 3. Deploy

From the repo root:

```bash
./scripts/deploy.sh            # everything: infrastructure + API + website (first time, or after changing infra/)
./scripts/deploy.sh --app      # code change: rebuild API image + website (most common)
./scripts/deploy.sh --ui       # website only (frontend change)
./scripts/deploy.sh --seed     # first time on a new stack: also load the demo data (refuses if data exists)
```

What it does:
1. Checks you're signed in to account `521218410307` (it refuses any other).
2. Creates the secrets once: JWT key, database password, CloudFront secret.
3. Runs CDK if needed.
4. Builds the API image **for linux/arm64** and pushes it to ECR.
5. Restarts the API on the server through SSM. New database migrations run automatically when the API starts.
6. Builds the website, uploads it to S3, and refreshes CloudFront.

A successful run ends with `API healthy (<tag>)` and `Done → https://…`. Reload the site; if a phone still shows the old version, close and reopen the tab.

On a fresh clone, `infra/outputs.json` (bucket names, server ID) doesn't exist yet. The scripts fetch it from the AWS stack automatically.

## Windows

### Recommended: WSL (Ubuntu)

The scripts are bash, so the easiest path is WSL:

1. In PowerShell (admin): `wsl --install -d Ubuntu`, then restart.
2. Install **Docker Desktop** for Windows. Under *Settings → Resources → WSL integration*, turn on **Ubuntu**.
3. In the Ubuntu terminal:
   ```bash
   sudo apt update && sudo apt install -y unzip curl git netcat-openbsd openssl
   # Node.js 22
   curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && source ~/.bashrc && nvm install 22
   # AWS CLI v2
   curl -sSo awscliv2.zip https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip && unzip -q awscliv2.zip && sudo ./aws/install
   ```
4. Clone the repo **inside WSL** (e.g. `~/SBPDCL…`), not under `/mnt/c`. It's much faster there and keeps Unix line endings.
5. Sign in and deploy exactly as in steps 2–3. If `aws login` can't open a browser, copy the address it prints into your Windows browser.

### Without WSL (PowerShell only)

You can do the same steps by hand. The infrastructure must already exist; use a Mac, Linux or WSL machine for `infra/` changes.

```powershell
$env:AWS_CONFIG_FILE = "$PWD\.aws\config"; $env:AWS_PROFILE = "sbpdcl"; $env:AWS_REGION = "ap-southeast-2"
aws login --profile sbpdcl --region ap-southeast-2
aws sts get-caller-identity --query Account --output text      # must print 521218410307

function Out($k) { aws cloudformation describe-stacks --stack-name SbpdclPms --query "Stacks[0].Outputs[?OutputKey=='$k'].OutputValue" --output text }
$REPO = Out RepoUri; $INSTANCE = Out InstanceId; $WEB = Out WebBucket; $DIST = Out DistributionId
$TAG = Get-Date -Format "yyyyMMdd-HHmmss"

# API image (must be ARM64, see below)
aws ecr get-login-password | docker login --username AWS --password-stdin $REPO.Split('/')[0]
docker build --platform linux/arm64 -t "${REPO}:$TAG" -t "${REPO}:latest" backend
docker push "${REPO}:$TAG"; docker push "${REPO}:latest"
aws ssm send-command --instance-ids $INSTANCE --document-name AWS-RunShellScript --parameters "commands=['/opt/sbpdcl/deploy.sh $TAG']"
# Check it: EC2 → Systems Manager → Run Command → Command history (or CloudWatch log group /sbpdcl/api)

# Website
cd frontend; $env:VITE_DEMO = "true"; npm ci; npm run build
aws s3 sync dist "s3://$WEB" --delete --exclude index.html --cache-control "public,max-age=31536000,immutable"
aws s3 cp dist/index.html "s3://$WEB/index.html" --cache-control "no-cache"
aws cloudfront create-invalidation --distribution-id $DIST --paths "/*"
```

## Building an image that runs on the EC2 server (ARM64)

The server is a **t4g.micro (AWS Graviton, ARM64)**. An image built for a normal Intel/AMD PC (`amd64`) **won't start** there; the container fails with `exec format error` and the deploy never reports *API healthy*. So the image is always built with `--platform linux/arm64`. `scripts/deploy.sh` already does this.

| Your machine | What happens |
|---|---|
| Mac with Apple Silicon (M1–M4) | Builds natively, fast |
| Windows or Intel Mac with **Docker Desktop** | Docker Desktop emulates ARM (QEMU) automatically. It works, but the build takes a few minutes longer |
| Linux with Docker Engine (no Desktop) | Install the emulator once: `docker run --privileged --rm tonistiigi/binfmt --install arm64` |

Check an image before pushing:

```bash
docker image inspect <repo-uri>:latest --format '{{.Os}}/{{.Architecture}}'    # must print linux/arm64
docker buildx ls                                                                # your builder should list linux/arm64
```

To build on Intel/AMD without emulation, you could move the server to an x86 instance instead: in `infra/lib/pms-stack.ts`, change `t4g.micro` to `t3.micro` and the AMI `cpuType` to `X86_64`; in `scripts/deploy.sh`, change `--platform` to `linux/amd64`. That costs a little more per month and replaces the server, so restore the database from a backup afterwards.

## Looking at the data (pgAdmin)

For people who only need to **look at** the data, with no AWS access:

- **Address:** https://dxd3zq7x6yigu.cloudfront.net/pgadmin
- **Login:** `viewer@sbpdcl.co.in`. The password is in **AWS console → Systems Manager → Parameter Store → `/sbpdcl/pgadmin-password` → Show decrypted value**
- In pgAdmin: **Servers → SBPDCL PMS (live data, read-only) → Databases → sbpdcl_pms → Schemas → public → Tables**. Right-click a table → **View/Edit Data → All Rows**, or use **Tools → Query Tool** for SQL.

pgAdmin connects with the database role `viewer`, which can read every table except login secrets and **cannot change anything**. pgAdmin locks an account after 10 wrong passwords. Run `scripts/pgadmin.sh` again (needs the Session Manager plugin) to recreate it, for example after changing either password in Parameter Store.

## Operating

All commands assume `AWS_CONFIG_FILE=.aws/config AWS_PROFILE=sbpdcl AWS_REGION=ap-southeast-2`.

| Task | How |
|---|---|
| API logs | `aws logs tail /sbpdcl/api --follow`, or CloudWatch → Log groups → `/sbpdcl/api` |
| Shell on the server | EC2 → Instances → the instance → **Connect → Session Manager**, then `sudo docker ps`, `sudo docker logs sbpdcl-api` |
| SQL from the server shell | `sudo docker exec -it sbpdcl-db psql -U sbpdcl -d sbpdcl_pms` |
| Pause to save credits | `aws ec2 stop-instances --instance-ids <id>`. The website stays up but the API is offline. `start-instances` resumes and the containers restart by themselves |
| Run the local API on the live data | `scripts/dev-aws-db.sh` (see [LOCAL.md](LOCAL.md#optional-work-against-the-aws-demo-database)) |

**Take a backup now:** in a server shell run `sudo /opt/sbpdcl/backup.sh`. It writes `backups/sbpdcl-<UTC date>.dump` to the documents bucket.

**Restore a backup:** in a server shell:
```bash
aws s3 cp s3://<documents-bucket>/backups/sbpdcl-YYYY-MM-DD.dump - | sudo docker exec -i sbpdcl-db pg_restore -U sbpdcl -d sbpdcl_pms --clean --if-exists
```

**Reload the demo data (wipes everything):** take a backup first, then in a server shell:
```bash
sudo docker exec -e NODE_ENV=development sbpdcl-api sh -c "node dist/db/migrate.js --reset && node dist/db/seed.js"
```

**Remove everything:** `cd infra && npx cdk destroy SbpdclPms`. The S3 buckets and the ECR repository are kept on purpose so data is never lost by accident; empty and delete them in the console if you really mean it.

## Moving to production

The application code stays the same. For SBPDCL's own account:

- **Account and region:** Mumbai (`ap-south-1`). Run the scripts with `SBPDCL_ACCOUNT=<account id> SBPDCL_REGION=ap-south-1 ./scripts/deploy.sh`.
- **Compute:** ECS Fargate behind an Application Load Balancer, so failed tasks restart and capacity can grow.
- **Database:** RDS PostgreSQL (Multi-AZ, automated backups) instead of the container.
- **Secrets:** Secrets Manager.
- **Domain:** a custom domain (e.g. `pms.sbpdcl.co.in`) with an ACM certificate.
- **Logins:** an SMS gateway (DLT-registered) for the login code, with `SHOW_DEV_OTP=false`, and the demo password changed.

Expect roughly US$50–70 a month for that setup.

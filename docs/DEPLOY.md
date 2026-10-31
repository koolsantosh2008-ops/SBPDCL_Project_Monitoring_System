# Deploying to AWS (demo — option A)

Account `521218410307` · region **Sydney `ap-southeast-2`**. The account is a free-plan
"project", which only allows its own region, so Mumbai is blocked there. Production should run in
**SBPDCL's own AWS account in Mumbai (`ap-south-1`)**, using the same CDK code.

## What runs

| Piece | Service |
|---|---|
| Web UI | S3 bucket (private) behind **CloudFront** (HTTPS) |
| API | Docker image in **ECR**, running on one **EC2 t4g.micro** (Graviton, 1 GB RAM + 2 GB swap), Elastic IP |
| Database | PostgreSQL 16 container on the same host, data on the encrypted EBS disk; `pg_dump` every night at 02:00 IST to S3 (kept 30 days) |
| Photos / videos | S3 **media** bucket (moves to cheaper storage after 90 days) |
| Bills, LOA copies, backups | S3 **documents** bucket (versioned) |
| Secrets | SSM Parameter Store: `/sbpdcl/jwt-secret`, `/sbpdcl/db-password`, `/sbpdcl/origin-secret` |
| Logs | CloudWatch Logs `/sbpdcl/api` (30 days) |

- The API host accepts HTTP **only from CloudFront**, using AWS's managed prefix list plus a secret header.
- No SSH port is open. Admin access goes through **SSM Session Manager**.
- Rough cost is **$12–18/month**, paid from the free-plan credits.

## Commands (from the repo root)

```bash
# 1. Sign in (opens the browser; stored only in ./.aws, not ~/.aws)
AWS_CONFIG_FILE=.aws/config aws login --profile sbpdcl --region ap-southeast-2

# 2. Deploy
./scripts/deploy.sh            # infrastructure + API + UI
./scripts/deploy.sh --app      # code change only: rebuild API image + UI (faster)
./scripts/deploy.sh --seed     # first time: also load the small demo data
```

The script refuses to run against any account other than `521218410307`.

## Operating

```bash
export AWS_CONFIG_FILE=.aws/config AWS_PROFILE=sbpdcl AWS_REGION=ap-southeast-2
ID=$(node -p "require('./infra/outputs.json').SbpdclPms.InstanceId")

aws logs tail /sbpdcl/api --follow                       # API logs
aws ssm start-session --target $ID                       # shell on the server (needs the Session Manager plugin)
aws ec2 stop-instances --instance-ids $ID                # pause to save credits (UI stays up; API is offline)
aws ec2 start-instances --instance-ids $ID               # resume (containers restart automatically)
```

**Restore a backup:** in a Session Manager shell, run
```bash
aws s3 cp s3://<documents-bucket>/backups/sbpdcl-YYYY-MM-DD.dump - | docker exec -i sbpdcl-db pg_restore -U sbpdcl -d sbpdcl_pms --clean
```

**Remove everything:**
```bash
cd infra && npx cdk destroy SbpdclPms
```
The S3 buckets and the ECR repository are kept on purpose, so that data is never lost by accident. Empty and delete them in the console if you really mean to remove them.

## Moving to production (option B, Mumbai)

The application code stays the same. Infrastructure changes:
- **Region:** Mumbai, in SBPDCL's own account.
- **Compute:** Fargate behind an Application Load Balancer.
- **Database:** RDS PostgreSQL (Multi-AZ), instead of the database container.
- **Secrets:** Secrets Manager.
- **Domain:** a custom domain (e.g. `pms.sbpdcl.co.in`) with an ACM certificate.
- **Logins:** an SMS gateway for the login OTP, and `SHOW_DEV_OTP` turned off.

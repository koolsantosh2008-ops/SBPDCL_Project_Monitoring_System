import { CfnOutput, Duration, Fn, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib'
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront'
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins'
import * as ec2 from 'aws-cdk-lib/aws-ec2'
import * as ecr from 'aws-cdk-lib/aws-ecr'
import * as iam from 'aws-cdk-lib/aws-iam'
import * as logs from 'aws-cdk-lib/aws-logs'
import * as s3 from 'aws-cdk-lib/aws-s3'
import * as ssm from 'aws-cdk-lib/aws-ssm'
import type { Construct } from 'constructs'

interface Props extends StackProps { cfPrefixList: string }

/**
 * Option A (fits the free-plan credits):
 *   CloudFront ─┬─ /*     → S3 web bucket (private, OAC)
 *               └─ /api/* → EC2 t4g.micro (Elastic IP, port 80 open to CloudFront only)
 *                             ├─ API container (image from ECR)
 *                             └─ PostgreSQL 16 container (data on EBS, nightly dump to S3)
 * Files: S3 "media" (photos/videos) and "documents" (bills, LOA, DB backups).
 * Secrets: SSM Parameter Store (/sbpdcl/*). Admin access: SSM Session Manager (no SSH).
 */
export class PmsStack extends Stack {
  constructor(scope: Construct, id: string, props: Props) {
    super(scope, id, props)
    const region = this.region

    // ---------- S3 ----------
    const common: s3.BucketProps = {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.RETAIN, // never delete data with the stack
    }
    const web = new s3.Bucket(this, 'Web', common)
    const media = new s3.Bucket(this, 'Media', {
      ...common,
      lifecycleRules: [{ transitions: [{ storageClass: s3.StorageClass.INFREQUENT_ACCESS, transitionAfter: Duration.days(90) }] }],
    })
    const documents = new s3.Bucket(this, 'Documents', {
      ...common,
      versioned: true, // a bill or LOA copy can't be silently overwritten
      lifecycleRules: [
        { prefix: 'backups/', expiration: Duration.days(30) },
        { noncurrentVersionExpiration: Duration.days(180) },
      ],
    })

    // ---------- ECR ----------
    const repo = new ecr.Repository(this, 'ApiRepo', {
      repositoryName: 'sbpdcl-api',
      imageScanOnPush: true,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [{ maxImageCount: 5 }],
    })

    // ---------- Network: one public subnet, no NAT gateway ----------
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [{ name: 'public', subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 }],
    })
    const sg = new ec2.SecurityGroup(this, 'ApiSg', { vpc, description: 'SBPDCL API: HTTP from CloudFront only', allowAllOutbound: true })
    // One rule for both: the CloudFront prefix list counts as ~55 of a security group's 60 rules.
    // Listening in this range: 80 (API) and 8080 (pgAdmin, scripts/pgadmin.sh).
    sg.addIngressRule(ec2.Peer.prefixList(props.cfPrefixList), ec2.Port.tcpRange(80, 8080), 'CloudFront origin-facing: API 80, pgAdmin 8080')

    // ---------- Host ----------
    const logGroup = new logs.LogGroup(this, 'ApiLogs', { logGroupName: '/sbpdcl/api', retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY })
    const role = new iam.Role(this, 'HostRole', {
      assumedBy: new iam.ServicePrincipal('ec2.amazonaws.com'),
      managedPolicies: [iam.ManagedPolicy.fromAwsManagedPolicyName('AmazonSSMManagedInstanceCore')],
    })
    repo.grantPull(role)
    media.grantReadWrite(role)
    documents.grantReadWrite(role)
    logGroup.grantWrite(role)
    role.addToPolicy(new iam.PolicyStatement({
      actions: ['ssm:GetParameter', 'ssm:GetParameters'],
      resources: [`arn:aws:ssm:${region}:${this.account}:parameter/sbpdcl/*`],
    }))

    const userData = ec2.UserData.forLinux()
    userData.addCommands(...hostSetup({ region, repoUri: repo.repositoryUri, media: media.bucketName, documents: documents.bucketName, logGroup: logGroup.logGroupName }))

    const host = new ec2.Instance(this, 'Host', {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType: new ec2.InstanceType('t4g.micro'),
      machineImage: ec2.MachineImage.latestAmazonLinux2023({ cpuType: ec2.AmazonLinuxCpuType.ARM_64 }),
      securityGroup: sg,
      role,
      userData,
      userDataCausesReplacement: false,
      blockDevices: [{ deviceName: '/dev/xvda', volume: ec2.BlockDeviceVolume.ebs(20, { volumeType: ec2.EbsDeviceVolumeType.GP3, encrypted: true }) }],
    })
    // IMDSv2 only; hop limit 2 so the API container can use the instance role for S3.
    const lt = new ec2.CfnLaunchTemplate(this, 'HostMetadata', {
      launchTemplateData: { metadataOptions: { httpTokens: 'required', httpPutResponseHopLimit: 2, httpEndpoint: 'enabled' } },
    })
    ;(host.node.defaultChild as ec2.CfnInstance).launchTemplate = { launchTemplateId: lt.ref, version: lt.attrLatestVersionNumber }

    const eip = new ec2.CfnEIP(this, 'HostIp', { domain: 'vpc', instanceId: host.instanceId })
    const originHost = Fn.join('', ['ec2-', Fn.join('-', Fn.split('.', eip.ref)), `.${region}.compute.amazonaws.com`])

    // ---------- CloudFront ----------
    const originSecret = ssm.StringParameter.valueForStringParameter(this, '/sbpdcl/origin-secret')
    const spa = new cloudfront.Function(this, 'SpaRewrite', {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      comment: 'Serve index.html for client-side routes',
      code: cloudfront.FunctionCode.fromInline(`function handler(event) {
  var r = event.request;
  if (r.uri.indexOf('.') === -1) { r.uri = '/index.html'; }
  return r;
}`),
    })
    const dist = new cloudfront.Distribution(this, 'Cdn', {
      comment: 'SBPDCL PMS',
      defaultRootObject: 'index.html',
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200, // includes India and Australia edges
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(web),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        compress: true,
        functionAssociations: [{ function: spa, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(originHost, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            httpPort: 80,
            readTimeout: Duration.seconds(60),
            customHeaders: { 'X-Origin-Verify': originSecret },
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
        // Read-only data browser for non-technical users; its own login (see scripts/pgadmin.sh).
        '/pgadmin*': {
          origin: new origins.HttpOrigin(originHost, {
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
            httpPort: 8080,
            readTimeout: Duration.seconds(60),
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER, // keep the site's Host so pgAdmin redirects stay on it
        },
      },
    })

    new CfnOutput(this, 'Url', { value: `https://${dist.distributionDomainName}` })
    new CfnOutput(this, 'DistributionId', { value: dist.distributionId })
    new CfnOutput(this, 'WebBucket', { value: web.bucketName })
    new CfnOutput(this, 'MediaBucket', { value: media.bucketName })
    new CfnOutput(this, 'DocumentsBucket', { value: documents.bucketName })
    new CfnOutput(this, 'RepoUri', { value: repo.repositoryUri })
    new CfnOutput(this, 'InstanceId', { value: host.instanceId })
    new CfnOutput(this, 'HostPublicIp', { value: eip.ref })
  }
}

/** First-boot setup: Docker, swap, and the scripts the deploy pipeline calls via SSM. */
function hostSetup(c: { region: string; repoUri: string; media: string; documents: string; logGroup: string }) {
  const deploy = `#!/bin/bash
# Usage: deploy.sh <image-tag>   — (re)start PostgreSQL if needed and the API container
set -euo pipefail
REGION=${c.region}; REPO=${c.repoUri}; TAG=\${1:-latest}
get() { aws ssm get-parameter --region $REGION --name "$1" --with-decryption --query Parameter.Value --output text; }
DBPW=$(get /sbpdcl/db-password); JWT=$(get /sbpdcl/jwt-secret); ORIGIN=$(get /sbpdcl/origin-secret)
aws ecr get-login-password --region $REGION | docker login --username AWS --password-stdin "\${REPO%%/*}"
docker network inspect sbpdcl >/dev/null 2>&1 || docker network create sbpdcl
if ! docker ps -a --format '{{.Names}}' | grep -qx sbpdcl-db; then
  mkdir -p /var/lib/sbpdcl/pg
  docker run -d --name sbpdcl-db --network sbpdcl --restart unless-stopped --memory 320m \\
    -e POSTGRES_DB=sbpdcl_pms -e POSTGRES_USER=sbpdcl -e POSTGRES_PASSWORD="$DBPW" \\
    -v /var/lib/sbpdcl/pg:/var/lib/postgresql/data public.ecr.aws/docker/library/postgres:16-alpine
fi
until docker exec sbpdcl-db pg_isready -U sbpdcl -d sbpdcl_pms >/dev/null 2>&1; do sleep 2; done
docker pull "$REPO:$TAG"
docker rm -f sbpdcl-api >/dev/null 2>&1 || true
docker run -d --name sbpdcl-api --network sbpdcl --restart unless-stopped --memory 420m -p 80:3000 \\
  --log-driver awslogs --log-opt awslogs-region=$REGION --log-opt awslogs-group=${c.logGroup} \\
  -e NODE_ENV=production -e DATABASE_URL="postgres://sbpdcl:$DBPW@sbpdcl-db:5432/sbpdcl_pms" \\
  -e JWT_SECRET="$JWT" -e ORIGIN_SECRET="$ORIGIN" -e SHOW_DEV_OTP=true \\
  -e STORAGE_DRIVER=s3 -e AWS_REGION=$REGION -e S3_MEDIA_BUCKET=${c.media} -e S3_DOCUMENTS_BUCKET=${c.documents} \\
  "$REPO:$TAG"
for i in $(seq 1 60); do curl -sf http://127.0.0.1/health >/dev/null && { echo "API healthy ($TAG)"; docker image prune -af >/dev/null; exit 0; }; sleep 2; done
echo "API did not become healthy"; docker logs --tail 50 sbpdcl-api; exit 1
`
  const backup = `#!/bin/bash
# Nightly PostgreSQL dump to the documents bucket (kept 30 days by lifecycle rule)
set -euo pipefail
docker exec sbpdcl-db pg_dump -U sbpdcl -Fc sbpdcl_pms | aws s3 cp - "s3://${c.documents}/backups/sbpdcl-$(date +%F).dump" --region ${c.region}
`
  return [
    'set -eux',
    'dnf install -y docker cronie',
    'systemctl enable --now docker crond',
    // 2 GB swap: the t4g.micro has 1 GB RAM
    'if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo "/swapfile none swap sw 0 0" >> /etc/fstab; fi',
    'mkdir -p /opt/sbpdcl',
    `cat > /opt/sbpdcl/deploy.sh <<'EOF'\n${deploy}EOF`,
    `cat > /opt/sbpdcl/backup.sh <<'EOF'\n${backup}EOF`,
    'chmod +x /opt/sbpdcl/*.sh',
    'echo "30 20 * * * root /opt/sbpdcl/backup.sh >> /var/log/sbpdcl-backup.log 2>&1" > /etc/cron.d/sbpdcl-backup', // 02:00 IST
  ]
}

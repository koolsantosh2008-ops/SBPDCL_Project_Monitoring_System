import { App } from 'aws-cdk-lib'
import { PmsStack } from '../lib/pms-stack.js'

const app = new App()
const cfPrefixList = app.node.tryGetContext('cfPrefixList')
if (!cfPrefixList) throw new Error('Pass -c cfPrefixList=<CloudFront origin-facing prefix list id> (scripts/deploy.sh does this)')

new PmsStack(app, 'SbpdclPms', {
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.CDK_DEFAULT_REGION ?? 'ap-southeast-2' },
  description: 'SBPDCL Project Monitoring System — demo (option A: single Graviton host)',
  cfPrefixList,
  tags: { project: 'sbpdcl-pms' },
})

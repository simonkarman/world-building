import { App, Tags } from 'aws-cdk-lib';
import { CertificateStack } from '../lib/certificate-stack.ts';
import { config, n } from '../lib/config.ts';
import { GithubStack } from '../lib/github-stack.ts';
import { WorldBuildingStack } from '../lib/world-building-stack.ts';

const app = new App();
Tags.of(app).add('project', config.prefix);

new CertificateStack(app, 'CertificateStack', {
  stackName: n('certificate'),
  env: { account: config.account, region: 'us-east-1' },
  description: 'world-building: TLS certificate for CloudFront',
});

// The deploy script passes the certificate's ARN after deploying world-building-certificate.
const certificateArn = app.node.tryGetContext('certificateArn') as string | undefined;
new WorldBuildingStack(app, 'WorldBuildingStack', {
  stackName: config.prefix,
  env: { account: config.account, region: config.region },
  description: 'world-building: web app, MCP server, API, data',
  terminationProtection: true,
  certificateArn: certificateArn ?? `arn:aws:acm:us-east-1:${config.account}:certificate/PASS-certificateArn-CONTEXT`,
});

// Deployed once by hand (scripts/first-setup.sh); lets GitHub Actions deploy the two stacks above.
new GithubStack(app, 'GithubStack', {
  stackName: n('github'),
  env: { account: config.account, region: config.region },
  description: 'world-building: GitHub Actions deploy role (OIDC)',
  terminationProtection: true,
});

import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import { Effect, PolicyDocument, PolicyStatement, Role, WebIdentityPrincipal } from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';
import { config, githubSubject, n } from './config.ts';

/**
 * Stack "world-building-github": lets the GitHub Actions workflow in simonkarman/world-building
 * deploy, using OIDC (no long-lived AWS keys in GitHub). scripts/first-setup.sh deploys it once.
 *
 * The account's GitHub OIDC provider is shared with other repos, so it is not part of this stack.
 * The role can only be assumed from the main branch. It deploys through the CDK bootstrap roles,
 * and can also do the few things the deploy script does outside CDK.
 */
export class GithubStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);
    const host = 'token.actions.githubusercontent.com', { account } = this, web = `arn:aws:s3:::${n(`web-${account}`)}`;
    const allow = (actions: string[], resources: string[]) => new PolicyStatement({ effect: Effect.ALLOW, actions, resources });
    const role = new Role(this, 'DeployRole', {
      roleName: n('github-deploy'),
      description: 'world-building: GitHub Actions deploys from simonkarman/world-building main',
      maxSessionDuration: Duration.hours(1),
      assumedBy: new WebIdentityPrincipal(`arn:aws:iam::${account}:oidc-provider/${host}`, {
        StringEquals: { [`${host}:aud`]: 'sts.amazonaws.com', [`${host}:sub`]: githubSubject },
      }),
      inlinePolicies: {
        [n('github-deploy-access')]: new PolicyDocument({
          statements: [
            allow(['sts:AssumeRole'], [`arn:aws:iam::${account}:role/cdk-hnb659fds-*`]),
            allow(['cloudformation:DescribeStacks'], [`arn:aws:cloudformation:*:${account}:stack/${config.prefix}/*`, `arn:aws:cloudformation:*:${account}:stack/${n('certificate')}/*`]),
            allow(['s3:ListBucket'], [web]),
            allow(['s3:PutObject', 's3:DeleteObject'], [`${web}/*`]),
            allow(['cloudfront:CreateInvalidation'], [`arn:aws:cloudfront::${account}:distribution/*`]),
          ],
        }),
      },
    });
    new CfnOutput(this, 'DeployRoleArn', { value: role.roleArn });
  }
}

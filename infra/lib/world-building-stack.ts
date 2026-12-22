import * as path from 'node:path';
import { CfnOutput, Duration, RemovalPolicy, Stack, Tags, type StackProps } from 'aws-cdk-lib';
import { CorsHttpMethod, HttpApi, HttpMethod, HttpStage } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { Certificate } from 'aws-cdk-lib/aws-certificatemanager';
import {
  AllowedMethods, CacheCookieBehavior, CacheHeaderBehavior, CachePolicy, CacheQueryStringBehavior, Distribution, HeadersFrameOption, HeadersReferrerPolicy,
  HttpVersion, OriginProtocolPolicy, OriginRequestPolicy, PriceClass, ResponseHeadersPolicy, S3OriginAccessControl, Signing, ViewerProtocolPolicy,
} from 'aws-cdk-lib/aws-cloudfront';
import { HttpOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { CfnUserPoolGroup, OAuthScope, UserPool, UserPoolClient } from 'aws-cdk-lib/aws-cognito';
import { AttributeType, Billing, TableV2 } from 'aws-cdk-lib/aws-dynamodb';
import { Rule, Schedule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { Effect, ManagedPolicy, PolicyDocument, PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { Architecture, Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { AaaaRecord, ARecord, HostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import { BlockPublicAccess, Bucket, BucketEncryption, HttpMethods, type BucketProps } from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import { config, n, recordName } from './config.ts';

export interface WorldBuildingStackProps extends StackProps { certificateArn: string }

const root = path.resolve(import.meta.dirname, '../..');

/**
 * Stack "world-building". Every AWS resource that has a name gets an explicit "world-building-*" name.
 *
 *   world-building.aws.karman.dev  ->  CloudFront
 *     /         -> S3 (the web app)
 *     /api/*    -> HTTP API -> world-building-api Lambda (Cognito JWT checked by API Gateway; roles per world in the Lambda)
 *     /mcp      -> HTTP API -> world-building-mcp Lambda (MCP key checked in the Lambda)
 *   both Lambdas -> DynamoDB world-building-data (records) and S3 world-building-content-<account> (texts and images)
 *   every night: world-building-backup Lambda -> s3://world-building-backups-<account>/world-building-data/<date>.json.gz
 */
export class WorldBuildingStack extends Stack {
  constructor(scope: Construct, id: string, props: WorldBuildingStackProps) {
    super(scope, id, props);
    const webUrl = `https://${config.domainName}`;

    // ---------- data ----------
    const index = n('lookup-index');
    const table = new TableV2(this, 'Table', {
      tableName: n('data'),
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      sortKey: { name: 'sk', type: AttributeType.STRING },
      billing: Billing.onDemand(),
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      timeToLiveAttribute: 'expiresAt', // removes deleted pages 48 hours after deletion
      globalSecondaryIndexes: [{ indexName: index, partitionKey: { name: 'gsi1pk', type: AttributeType.STRING }, sortKey: { name: 'sk', type: AttributeType.STRING } }],
    });
    const bucket = (id: string, name: string, more: Partial<BucketProps> = {}) => new Bucket(this, id, {
      bucketName: n(`${name}-${this.account}`),
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.RETAIN,
      ...more,
    });
    // Backups point to these files, so nothing here expires. Versioning is a safety net: a file that
    // is removed by mistake can still be brought back for a year, as long as the oldest backup.
    const content = bucket('ContentBucket', 'content', {
      versioned: true,
      lifecycleRules: [{ id: n('content-removed'), noncurrentVersionExpiration: Duration.days(365), expiredObjectDeleteMarker: true }],
      cors: [{ allowedOrigins: [webUrl], allowedMethods: [HttpMethods.GET, HttpMethods.PUT], allowedHeaders: ['content-type'], maxAge: 3600 }],
    });
    const backups = bucket('BackupBucket', 'backups', { lifecycleRules: [{ id: n('backups-expire'), expiration: Duration.days(365) }] });

    // ---------- login for the web app ----------
    const userPool = new UserPool(this, 'UserPool', {
      userPoolName: n('users'),
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      userInvitation: {
        emailSubject: 'You are invited to World building',
        emailBody: `<p>You can now sign in to World building at <a href="${webUrl}">${config.domainName}</a>.</p>`
          + '<p>Email: {username}<br>Temporary password: <b>{####}</b></p>'
          + '<p>On your first sign-in you choose your own password. The temporary password works for 7 days.</p>',
      },
      removalPolicy: RemovalPolicy.RETAIN,
    });
    userPool.addDomain('UserPoolDomain', { cognitoDomain: { domainPrefix: config.cognitoDomainPrefix } });
    const cognitoDomain = `https://${config.cognitoDomainPrefix}.auth.${this.region}.amazoncognito.com`;
    new CfnUserPoolGroup(this, 'AdminsGroup', { userPoolId: userPool.userPoolId, groupName: 'admins', description: 'Can edit every world, and manage people, MCP keys and backups' });
    const client = new UserPoolClient(this, 'WebClient', {
      userPool,
      userPoolClientName: n('web'),
      generateSecret: false,
      authFlows: {},
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
        callbackUrls: [`${webUrl}/`],
        logoutUrls: [`${webUrl}/`],
      },
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: Duration.days(30),
    });

    // ---------- functions ----------
    const allow = (actions: string[], resources: string[], conditions?: Record<string, unknown>) => new PolicyStatement({ effect: Effect.ALLOW, actions, resources, conditions });
    const fn = (name: string, entry: string, opts: { statements: PolicyStatement[]; environment?: Record<string, string>; timeout?: Duration; memorySize?: number }) => {
      const logGroup = new LogGroup(this, `${pascal(name)}Logs`, {
        logGroupName: n(`${name}-logs`), retention: RetentionDays.THREE_MONTHS, removalPolicy: RemovalPolicy.DESTROY,
      });
      const role = new Role(this, `${pascal(name)}Role`, {
        roleName: n(`${name}-role`),
        assumedBy: new ServicePrincipal('lambda.amazonaws.com'),
        managedPolicies: [ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole')],
        inlinePolicies: { [n(`${name}-access`)]: new PolicyDocument({ statements: opts.statements }) },
      });
      return new NodejsFunction(this, `${pascal(name)}Function`, {
        functionName: n(name),
        entry: path.join(root, entry),
        handler: 'handler',
        runtime: Runtime.NODEJS_22_X,
        architecture: Architecture.ARM_64,
        memorySize: opts.memorySize ?? 1024,
        timeout: opts.timeout ?? Duration.seconds(29),
        role,
        logGroup,
        projectRoot: root,
        depsLockFilePath: path.join(root, 'package-lock.json'),
        environment: { TABLE_NAME: table.tableName, INDEX_NAME: index, NODE_OPTIONS: '--enable-source-maps', ...opts.environment },
        // The AWS SDK comes along, so what runs is what package-lock.json says.
        bundling: { bundleAwsSDK: true, format: OutputFormat.ESM, target: 'node22', minify: true, sourceMap: true, mainFields: ['module', 'main'],
          banner: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
      });
    };
    const data = allow(['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:DeleteItem', 'dynamodb:Query', 'dynamodb:BatchWriteItem'], [table.tableArn, `${table.tableArn}/index/*`]);
    const files = [
      allow(['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], [content.arnForObjects('worlds/*')]),
      allow(['s3:ListBucket'], [content.bucketArn]), // so a file that is not there gives "not found" and not "forbidden"
    ];
    const scan = allow(['dynamodb:Scan'], [table.tableArn]);

    const mcpFn = fn('mcp', 'packages/backend/src/mcp/handler.ts', { statements: [data, ...files], environment: { CONTENT_BUCKET: content.bucketName } });
    const apiFn = fn('api', 'packages/backend/src/api/handler.ts', {
      environment: { USER_POOL_ID: userPool.userPoolId, CONTENT_BUCKET: content.bucketName, BACKUP_BUCKET: backups.bucketName },
      statements: [
        data, scan, ...files,
        allow(['cognito-idp:ListUsers', 'cognito-idp:ListUsersInGroup', 'cognito-idp:AdminCreateUser', 'cognito-idp:AdminDeleteUser',
          'cognito-idp:AdminAddUserToGroup', 'cognito-idp:AdminRemoveUserFromGroup', 'cognito-idp:AdminUserGlobalSignOut'], [userPool.userPoolArn]),
        allow(['s3:ListBucket'], [backups.bucketArn]),
        allow(['s3:GetObject', 's3:PutObject', 's3:DeleteObject'], [backups.arnForObjects('world-building-data/*')]),
      ],
    });
    const backupFn = fn('backup', 'packages/backend/src/backup/handler.ts', {
      timeout: Duration.minutes(2), memorySize: 512,
      environment: { BACKUP_BUCKET: backups.bucketName },
      statements: [scan, allow(['dynamodb:PutItem'], [table.tableArn], { 'ForAllValues:StringEquals': { 'dynamodb:LeadingKeys': ['BACKUPS'] } }), allow(['s3:PutObject'], [backups.arnForObjects('world-building-data/*')])],
    });
    new Rule(this, 'NightlyBackupRule', {
      ruleName: n('nightly-backup'),
      description: 'world-building: back up world-building-data to S3 every night at 02:00 UTC',
      schedule: Schedule.cron({ minute: '0', hour: '2' }),
      targets: [new LambdaFunction(backupFn, { retryAttempts: 2 })],
    });

    // ---------- HTTP API ----------
    const api = new HttpApi(this, 'HttpApi', {
      apiName: n('http-api'),
      createDefaultStage: false,
      corsPreflight: { allowOrigins: [webUrl], allowHeaders: ['authorization', 'content-type'], allowMethods: [CorsHttpMethod.ANY], maxAge: Duration.hours(1) },
    });
    new HttpStage(this, 'DefaultStage', { httpApi: api, stageName: '$default', autoDeploy: true, throttle: { rateLimit: 50, burstLimit: 100 } });
    const authorizer = new HttpJwtAuthorizer('WebAuthorizer', `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`, {
      authorizerName: n('web-authorizer'),
      jwtAudience: [client.userPoolClientId],
    });
    api.addRoutes({ path: '/api/{proxy+}', methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.PUT, HttpMethod.PATCH, HttpMethod.DELETE], integration: new HttpLambdaIntegration('ApiIntegration', apiFn), authorizer });
    api.addRoutes({ path: '/mcp', methods: [HttpMethod.POST, HttpMethod.GET, HttpMethod.DELETE], integration: new HttpLambdaIntegration('McpIntegration', mcpFn) });

    // ---------- web app ----------
    const web = bucket('WebBucket', 'web');
    const oac = new S3OriginAccessControl(this, 'WebOriginAccessControl', { originAccessControlName: n('web-oac'), signing: Signing.SIGV4_ALWAYS });
    const apiBehavior = {
      origin: new HttpOrigin(`${api.apiId}.execute-api.${this.region}.amazonaws.com`, { protocolPolicy: OriginProtocolPolicy.HTTPS_ONLY }),
      viewerProtocolPolicy: ViewerProtocolPolicy.HTTPS_ONLY,
      allowedMethods: AllowedMethods.ALLOW_ALL,
      cachePolicy: new CachePolicy(this, 'ApiCachePolicy', {
        cachePolicyName: n('api-no-cache'),
        comment: 'No caching; Authorization is in the key only so CloudFront forwards it',
        minTtl: Duration.seconds(0), defaultTtl: Duration.seconds(0), maxTtl: Duration.seconds(1),
        headerBehavior: CacheHeaderBehavior.allowList('Authorization'),
        queryStringBehavior: CacheQueryStringBehavior.all(),
        cookieBehavior: CacheCookieBehavior.none(),
      }),
      originRequestPolicy: OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    };
    // Pages are written by several people and by AI. Even if something slips through the clean-up of
    // their HTML, the browser only runs scripts from this site and only talks to these addresses.
    const contentOrigin = `https://${content.bucketRegionalDomainName}`;
    const headers = new ResponseHeadersPolicy(this, 'WebHeaders', {
      responseHeadersPolicyName: n('web-headers'),
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          override: true,
          contentSecurityPolicy: ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", "img-src 'self' https: data: blob:",
            `connect-src 'self' ${cognitoDomain} ${contentOrigin}`, "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; '),
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        referrerPolicy: { referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override: true },
        strictTransportSecurity: { accessControlMaxAge: Duration.days(365), override: true },
      },
    });
    const distribution = new Distribution(this, 'Distribution', {
      comment: n('web'),
      domainNames: [config.domainName],
      certificate: Certificate.fromCertificateArn(this, 'Certificate', props.certificateArn),
      defaultRootObject: 'index.html',
      priceClass: PriceClass.PRICE_CLASS_100,
      httpVersion: HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(web, { originAccessControl: oac }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: headers,
      },
      additionalBehaviors: { '/api/*': apiBehavior, '/mcp': apiBehavior },
    });
    Tags.of(distribution).add('Name', n('web'));

    const zone = HostedZone.fromHostedZoneAttributes(this, 'HostedZone', { hostedZoneId: config.hostedZoneId, zoneName: config.zoneName });
    const target = RecordTarget.fromAlias(new CloudFrontTarget(distribution));
    new ARecord(this, 'AliasRecord', { zone, recordName, target });
    new AaaaRecord(this, 'AliasRecordIpv6', { zone, recordName, target });

    // ---------- outputs (read by the scripts) ----------
    new CfnOutput(this, 'Url', { value: webUrl });
    new CfnOutput(this, 'McpUrl', { value: `${webUrl}/mcp` });
    new CfnOutput(this, 'WebBucketName', { value: web.bucketName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
    new CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: client.userPoolClientId });
    new CfnOutput(this, 'CognitoDomain', { value: cognitoDomain });
  }
}

const pascal = (s: string) => s.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join('');

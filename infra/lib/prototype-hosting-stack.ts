import { CfnOutput, RemovalPolicy, SecretValue, Stack, type StackProps } from "aws-cdk-lib";
import * as amplify from "aws-cdk-lib/aws-amplify";
import * as iam from "aws-cdk-lib/aws-iam";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import type { Construct } from "constructs";
import { buildSpec } from "./build-spec";
import type { PrototypePipelineStack } from "./pipeline-stack";
import type { PrototypeSettings } from "./settings";

/**
 * One prototype on Amplify Hosting, built from GitHub on every push.
 *
 *   GitHub ──push──► Amplify build (build-spec.ts, reads SSM) ──► Amplify compute (Next.js server)
 *                                                                   └─► https://<branch>.<appId>.amplifyapp.com
 *
 * Guide: docs/deploy-aws-amplify.md
 */
export class PrototypeHostingStack extends Stack {
  constructor(scope: Construct, id: string, settings: PrototypeSettings, pipeline: PrototypePipelineStack, props: StackProps) {
    super(scope, id, props);
    const { name, repository, branch, concoreApiBaseUrl, shop, pullRequestPreview, names } = settings;

    // --- The role Amplify assumes for builds and for the server's logs ------------------------
    const serviceRole = new iam.Role(this, "ServiceRole", {
      assumedBy: new iam.ServicePrincipal("amplify.amazonaws.com"),
      description: `Amplify builds and server logs for prototype ${name}`,
    });
    serviceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
        resources: [`arn:${this.partition}:logs:${this.region}:${this.account}:log-group:/aws/amplify/*`],
      })
    );
    serviceRole.addToPolicy(new iam.PolicyStatement({ actions: ["logs:DescribeLogGroups"], resources: ["*"] }));
    // The build reads this prototype's parameters and nothing else.
    serviceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter", "ssm:GetParameters"],
        resources: [`arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${names.parameterPrefix}/*`],
      })
    );
    // SecureStrings use the AWS-managed SSM key; decrypt only through SSM.
    serviceRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ["kms:Decrypt"],
        resources: [`arn:${this.partition}:kms:${this.region}:${this.account}:key/*`],
        conditions: { StringEquals: { "kms:ViaService": `ssm.${this.region}.amazonaws.com` } },
      })
    );

    // --- The role the running Next.js server uses (compute role) ---------------------------------
    // It can use the document pipeline's table and queue, nothing else.
    const computeRole = new iam.Role(this, "ComputeRole", {
      assumedBy: new iam.ServicePrincipal("amplify.amazonaws.com"),
      description: `Server runtime of prototype ${name}: document pipeline access`,
    });
    pipeline.table.grantReadWriteData(computeRole);
    pipeline.jobs.grantSendMessages(computeRole);
    pipeline.pdfJobs.grantSendMessages(computeRole);

    // --- A password in front of the app and its previews ----------------------------------------
    const basicAuth = new secretsmanager.Secret(this, "BasicAuth", {
      description: `Basic auth for prototype ${name}`,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({ username: "concular" }),
        generateStringKey: "password",
        excludePunctuation: true,
        passwordLength: 24,
      },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // --- The Amplify app --------------------------------------------------------------------------
    const app = new amplify.CfnApp(this, "App", {
      name: `prototype-${name}`,
      description: `Prototype ${name} (prototype-starter, Next.js SSR)`,
      // WEB_COMPUTE runs a Node.js server for Next.js; WEB would only serve static files.
      platform: "WEB_COMPUTE",
      repository,
      // Classic GitHub token with scopes `repo` + `admin:repo_hook` (see the guide). Resolved by
      // CloudFormation at deploy time, so it is never in cdk.out/ or the template.
      accessToken: SecretValue.secretsManager(names.githubTokenSecret).unsafeUnwrap(),
      iamServiceRole: serviceRole.roleArn,
      computeRoleArn: computeRole.roleArn,
      buildSpec: buildSpec({
        apiKeyParameter: names.apiKeyParameter,
        organisationIdParameter: names.organisationIdParameter,
      }),
      // Build-time only; the build spec copies them into .env.production.
      environmentVariables: [
        { name: "CONCORE_API_BASE_URL", value: concoreApiBaseUrl },
        { name: "CONCORE_SHOP", value: shop },
        { name: "PIPELINE_TABLE", value: pipeline.table.tableName },
        { name: "PIPELINE_QUEUE_URL", value: pipeline.jobs.queueUrl },
        { name: "PIPELINE_PDF_QUEUE_URL", value: pipeline.pdfJobs.queueUrl },
        { name: "PIPELINE_BUCKET", value: pipeline.results.bucketName },
      ],
      basicAuthConfig: {
        enableBasicAuth: true,
        username: basicAuth.secretValueFromJson("username").unsafeUnwrap(),
        password: basicAuth.secretValueFromJson("password").unsafeUnwrap(),
      },
    });

    const branchResource = new amplify.CfnBranch(this, "Branch", {
      appId: app.attrAppId,
      branchName: branch,
      framework: "Next.js - SSR",
      stage: "DEVELOPMENT",
      enableAutoBuild: true,
      // Pull requests against this branch get their own URL (private repos only).
      enablePullRequestPreview: pullRequestPreview,
    });

    // --- Custom domain: <subdomain>.<domain>, certificate and DNS records handled by Amplify ---------
    // The domain's Route 53 zone is in this account, so Amplify writes the records itself.
    // Only the one subdomain is touched; other apps on the same domain are not affected.
    if (settings.customDomain) {
      const { domain, subdomain } = settings.customDomain;
      const customDomain = new amplify.CfnDomain(this, "Domain", {
        appId: app.attrAppId,
        domainName: domain,
        enableAutoSubDomain: false,
        subDomainSettings: [{ prefix: subdomain, branchName: branch }],
      });
      customDomain.addDependency(branchResource);
      new CfnOutput(this, "CustomDomainUrl", { value: `https://${subdomain}.${domain}` });
    }

    // Amplify turns "/" in a branch name into "-" in the URL.
    new CfnOutput(this, "AppUrl", { value: `https://${branch.replace(/\//g, "-")}.${app.attrDefaultDomain}` });
    new CfnOutput(this, "AmplifyAppId", { value: app.attrAppId });
    new CfnOutput(this, "BranchName", { value: branch });
    new CfnOutput(this, "BasicAuthSecretArn", { value: basicAuth.secretArn });
  }
}

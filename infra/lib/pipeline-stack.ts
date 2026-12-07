import * as path from "node:path";
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import * as logs from "aws-cdk-lib/aws-logs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3n from "aws-cdk-lib/aws-s3-notifications";
import * as sqs from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";
import type { PrototypeSettings } from "./settings";

/**
 * The document pipeline's own resources (docs/architecture.md): the table for runs, jobs and
 * drafts, the queue of extract jobs, the bucket for extract results, and the two functions.
 *
 * Separate from the hosting stack so it can exist before the app is hosted: `npm run dev` on a
 * developer's machine uses these resources with the developer's own AWS login.
 *
 * Everything is removed with the stack, including the data. This is a prototype.
 */
export class PrototypePipelineStack extends Stack {
  /** What the hosted app needs: its environment and the permissions to use them. */
  readonly table: dynamodb.Table;
  readonly jobs: sqs.Queue;
  readonly results: s3.Bucket;

  constructor(scope: Construct, id: string, settings: PrototypeSettings, props: StackProps) {
    super(scope, id, props);
    const { name, names } = settings;
    // The functions live in the app's repository root and share code with it (src/pipeline).
    const root = path.join(__dirname, "..", "..");
    const lambdas = path.join(root, "lambdas");

    const table = new dynamodb.Table(this, "Table", {
      tableName: `prototype-${name}-pipeline`,
      partitionKey: { name: "pk", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "sk", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const results = new s3.Bucket(this, "Results", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Result files are an audit trail of what an extractor returned, not the data of record.
      lifecycleRules: [{ expiration: Duration.days(180) }],
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const deadLetters = new sqs.Queue(this, "ExtractJobsDeadLetters", { retentionPeriod: Duration.days(14), enforceSSL: true });
    const extractorTimeout = Duration.minutes(5);
    const jobs = new sqs.Queue(this, "ExtractJobs", {
      // AWS asks for at least six times the function timeout.
      visibilityTimeout: Duration.seconds(extractorTimeout.toSeconds() * 6),
      deadLetterQueue: { queue: deadLetters, maxReceiveCount: 3 },
      enforceSSL: true,
    });

    const common = {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      projectRoot: root,
      depsLockFilePath: path.join(root, "package-lock.json"),
      bundling: { minify: false, sourceMap: true },
    };
    const logGroup = (id: string) =>
      new logs.LogGroup(this, id, { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY });

    const extractor = new NodejsFunction(this, "Extractor", {
      ...common,
      description: "Reference extractor: one document in, one result file out (contracts/extract).",
      entry: path.join(lambdas, "extractor.ts"),
      logGroup: logGroup("ExtractorLogs"),
      timeout: extractorTimeout,
      memorySize: 1024,
      environment: {
        NODE_OPTIONS: "--enable-source-maps",
        // Parameters that do not exist mean "no key": the model extractors stay off.
        ANTHROPIC_API_KEY_PARAMETER: `${names.parameterPrefix}/anthropic-api-key`,
        GEMINI_API_KEY_PARAMETER: `${names.parameterPrefix}/gemini-api-key`,
        EXTRACT_MODEL_PROVIDER: "claude",
      },
    });
    extractor.addEventSource(new SqsEventSource(jobs, { batchSize: 1 }));
    // The extractor may only write result files. It cannot read the table or other results.
    results.grantPut(extractor, "results/*");
    extractor.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameter"],
        resources: ["anthropic-api-key", "gemini-api-key"].map(
          (key) => `arn:${this.partition}:ssm:${this.region}:${this.account}:parameter${names.parameterPrefix}/${key}`,
        ),
      }),
    );
    extractor.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["kms:Decrypt"],
        resources: [`arn:${this.partition}:kms:${this.region}:${this.account}:key/*`],
        conditions: { StringEquals: { "kms:ViaService": `ssm.${this.region}.amazonaws.com` } },
      }),
    );

    const ingest = new NodejsFunction(this, "Ingest", {
      ...common,
      description: "Takes an extract result: validates it, records the outcome, builds the drafts.",
      entry: path.join(lambdas, "ingest.ts"),
      logGroup: logGroup("IngestLogs"),
      timeout: Duration.minutes(2),
      memorySize: 512,
      environment: { NODE_OPTIONS: "--enable-source-maps", PIPELINE_TABLE: table.tableName },
    });
    table.grantReadWriteData(ingest);
    results.grantRead(ingest, "results/*");
    results.addEventNotification(s3.EventType.OBJECT_CREATED, new s3n.LambdaDestination(ingest), { prefix: "results/", suffix: ".json" });

    this.table = table;
    this.jobs = jobs;
    this.results = results;

    // What the app needs in its environment (.env.local on a developer's machine).
    new CfnOutput(this, "PipelineTable", { value: table.tableName });
    new CfnOutput(this, "PipelineQueueUrl", { value: jobs.queueUrl });
    new CfnOutput(this, "PipelineBucket", { value: results.bucketName });
    new CfnOutput(this, "DeadLetterQueueUrl", { value: deadLetters.queueUrl });
  }
}

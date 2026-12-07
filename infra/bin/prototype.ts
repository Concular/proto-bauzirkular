#!/usr/bin/env node
import "source-map-support/register";
import { App, Tags } from "aws-cdk-lib";
import { PrototypePipelineStack } from "../lib/pipeline-stack";
import { PrototypeHostingStack } from "../lib/prototype-hosting-stack";
import { readSettings } from "../lib/settings";

const app = new App();
const settings = readSettings(app);

// The document pipeline's table, queue, bucket and functions. Deployable on its own:
// `cdk deploy Prototype-<name>-pipeline`.
const pipeline = new PrototypePipelineStack(app, `Prototype-${settings.name}-pipeline`, settings, {
  env: settings.env,
  description: `Prototype ${settings.name}: document pipeline (table, queue, results bucket, functions). Safe to destroy.`,
});

// The hosted app. Its server may use the pipeline's table and queue.
new PrototypeHostingStack(app, `Prototype-${settings.name}`, settings, pipeline, {
  env: settings.env,
  description: `Prototype ${settings.name} on Amplify Hosting (prototype-starter). Safe to destroy.`,
});

// Tags make a prototype's resources easy to find and to sweep.
Tags.of(app).add("project", "prototype");
Tags.of(app).add("prototype", settings.name);

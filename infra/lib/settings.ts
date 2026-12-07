import type { App } from "aws-cdk-lib";

/** Region used when the settings name none. */
const DEFAULT_REGION = "eu-central-1";

/** Concore staging. Prototypes on this stack never talk to production. */
const CONCORE_STAGING = "https://concore.staging.concular.com";

export interface PrototypeSettings {
  /**
   * Where the prototype may go. Pinning the account means a deploy with other credentials fails
   * instead of creating resources there. It comes from the settings, never from the code.
   */
  env: { account: string; region: string };
  /** Lowercase slug, e.g. `acme-reuse`. Stack `Prototype-<name>`, AWS names under `prototypes/<name>`. */
  name: string;
  /** GitHub repository URL, e.g. `https://github.com/Concular/proto-acme-reuse`. */
  repository: string;
  /** Branch Amplify builds and deploys on every push. */
  branch: string;
  concoreApiBaseUrl: string;
  /** Concore shop code sent as X-Shop. Marketplace screens need one (`422 shop_required`). */
  shop: string;
  pullRequestPreview: boolean;
  /** Optional custom domain: `<subdomain>.<domain>`. The domain's Route 53 zone must be in this account. */
  customDomain?: { domain: string; subdomain: string };
  names: {
    githubTokenSecret: string;
    parameterPrefix: string;
    apiKeyParameter: string;
    organisationIdParameter: string;
  };
}

/**
 * Reads the settings from CDK context: `-c name=... -c repo=...` on the command line, or the
 * same keys in infra/cdk.context.json (see the guide). That file is not committed; copy
 * infra/cdk.context.example.json.
 */
export function readSettings(app: App): PrototypeSettings {
  const context = (key: string): unknown => app.node.tryGetContext(key);
  const problems: string[] = [];

  const account = context("account");
  if (typeof account !== "string" || !/^\d{12}$/.test(account)) {
    problems.push('account: the 12-digit id of the AWS account to deploy to, as a string (e.g. -c account=123456789012)');
  }
  const region = context("region") ?? DEFAULT_REGION;
  if (typeof region !== "string" || !/^[a-z]{2}(-[a-z]+)+-\d$/.test(region)) problems.push("region: an AWS region (e.g. eu-central-1)");
  const name = context("name");
  if (typeof name !== "string" || !/^[a-z0-9-]{2,30}$/.test(name)) {
    problems.push('name: lowercase letters, digits and dashes, 2-30 characters (e.g. -c name=acme-reuse)');
  }
  const repository = context("repo");
  if (typeof repository !== "string" || !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(?<!\.git)$/.test(repository)) {
    problems.push('repo: a GitHub URL without ".git" or a trailing slash (e.g. -c repo=https://github.com/Concular/proto-acme-reuse)');
  }
  const branch = context("branch") ?? "main";
  if (typeof branch !== "string" || branch.length === 0) problems.push("branch: a branch name");
  const shop = context("shop") ?? "public";
  if (typeof shop !== "string" || !/^[\w-]+$/.test(shop)) problems.push("shop: a Concore shop code (e.g. public)");
  // Off by default: Amplify offers previews for a public repository only to apps without a service
  // role, and this app has one.
  const preview = context("pullRequestPreview") ?? false;
  const domain = context("domain");
  const subdomain = context("subdomain");
  if (domain !== undefined || subdomain !== undefined) {
    if (typeof domain !== "string" || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) problems.push('domain: a domain whose zone is in this account (e.g. dev.example.com)');
    if (typeof subdomain !== "string" || !/^[a-z0-9-]{1,63}$/.test(subdomain)) problems.push("subdomain: one DNS label (e.g. acme-reuse)");
  }

  if (problems.length > 0) {
    throw new Error(`Prototype settings are missing or invalid:\n  - ${problems.join("\n  - ")}\nSee docs/deploy-aws-amplify.md.`);
  }

  const slug = name as string;
  const parameterPrefix = `/prototypes/${slug}`;
  return {
    env: { account: account as string, region: region as string },
    name: slug,
    repository: repository as string,
    branch: branch as string,
    concoreApiBaseUrl: CONCORE_STAGING,
    shop: shop as string,
    pullRequestPreview: preview === true || preview === "true",
    customDomain: typeof domain === "string" && typeof subdomain === "string" ? { domain, subdomain } : undefined,
    names: {
      githubTokenSecret: `prototypes/${slug}/github-token`,
      parameterPrefix,
      apiKeyParameter: `${parameterPrefix}/concore-api-key`,
      organisationIdParameter: `${parameterPrefix}/concore-organisation-id`,
    },
  };
}

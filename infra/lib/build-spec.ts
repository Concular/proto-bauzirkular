/**
 * The amplify.yml Amplify runs for every build. It lives here, not in the app, so the app stays a
 * plain Next.js project.
 *
 * Every command is written as a JSON string, which YAML reads as a double-quoted scalar. A
 * plain YAML list item containing ": " (e.g. `echo "note: x"`) would otherwise be parsed as a map
 * and Amplify fails the build before it starts ("commands ... are malformed").
 */

export interface BuildSpecProps {
  /** SSM parameter names the build reads with the service role. */
  apiKeyParameter: string;
  organisationIdParameter: string;
}

/** Amplify environment variables that carry the document pipeline's resources into .env.production. */
const PIPELINE_ENV = ["PIPELINE_TABLE", "PIPELINE_QUEUE_URL", "PIPELINE_PDF_QUEUE_URL", "PIPELINE_BUCKET"];

const yamlList = (commands: string[], indent: string) =>
  commands.map((command) => `${indent}- ${JSON.stringify(command)}`).join("\n");

export function buildSpec(props: BuildSpecProps): string {
  const preBuild = [
    // Installs and selects the Node version in .nvmrc.
    "nvm install",
    "npm ci",
  ];

  const build = [
    "nvm use",
    // Amplify environment variables exist only during the build; the Next.js server loads
    // .env.production at start. So the build writes the settings there.
    'echo "CONCORE_API_BASE_URL=$CONCORE_API_BASE_URL" >> .env.production',
    'echo "CONCORE_AUTH=api_key" >> .env.production',
    'if [ -n "$CONCORE_SHOP" ]; then echo "CONCORE_SHOP=$CONCORE_SHOP" >> .env.production; fi',
    // Read with the service role. A failed read fails the assignment and so the build:
    // no silently empty key.
    ...PIPELINE_ENV.map((variable) => `echo "${variable}=$${variable}" >> .env.production`),
    `ORG=$(aws ssm get-parameter --name "${props.organisationIdParameter}" --query Parameter.Value --output text) && echo "CONCORE_ORGANISATION_ID=$ORG" >> .env.production`,
    `KEY=$(aws ssm get-parameter --name "${props.apiKeyParameter}" --with-decryption --query Parameter.Value --output text) && echo "CONCORE_API_KEY=$KEY" >> .env.production`,
    "npm run build",
  ];

  return `version: 1
frontend:
  phases:
    preBuild:
      commands:
${yamlList(preBuild, "        ")}
    build:
      commands:
${yamlList(build, "        ")}
  artifacts:
    baseDirectory: .next
    files:
      - '**/*'
  cache:
    paths:
      - .next/cache/**/*
      - node_modules/**/*
`;
}

---
name: deploy-amplify
description: Deploy this prototype to AWS Amplify Hosting in the Concular dev account (CDK app in infra/), start its first build, check it, or tear it down. Use when the user asks to deploy, host, publish or put the prototype on AWS/Amplify, wants a shareable or preview URL, or wants to remove a deployed prototype.
---

# Deploy the prototype to Amplify

The source of truth is `docs/deploy-aws-amplify.md`. Read it first and follow its steps in order;
this skill says what you do and where you stop for the user.

## Rules

- **Dev account only**: the `account` in `infra/cdk.context.json`. Check `aws sts get-caller-identity`
  before anything else; if it's another account, stop and ask for the right profile. Never `cdk bootstrap`.
- **Never see or print a secret.** The user creates the GitHub token and types the Concore key
  themselves (guide §4: give them the commands, preferably in their terminal tab). When you need a
  secret in a request, pipe it from AWS into the request without echoing it.
- **Show `npm --prefix infra run diff` before every deploy**, and say what it changes (IAM especially).
- Don't change `src/` to make hosting work: that's an app change for its own review. Don't upgrade
  Next.js past 15.x.
- Git Bash: `export MSYS_NO_PATHCONV=1` in every command that names `/prototypes/…` or `/aws/amplify/…`.
- `cdk destroy` and deleting parameters/secrets/log groups only on the user's explicit yes.

## Steps

1. **Preflight** (guide §1–2): AWS account, Amplify GitHub App installed (`all` repos), `npm --prefix infra ci`.
   Read guide §0 with the user if the prototype saves its own data (SQLite doesn't persist on Amplify).
2. **Settings** (§3): ask only for what you can't find: `name`, repo URL (`git remote get-url origin`,
   converted to `https://github.com/<owner>/<repo>`), the AWS account id, branch. Write
   `infra/cdk.context.json` from `infra/cdk.context.example.json` (gitignored; never commit it).
   Public repo: keep `pullRequestPreview` false.
3. **Secrets** (§4): hand the user the token (scopes `repo` + `admin:repo_hook`) and key commands;
   wait. Then list shops (§4.3), let the user pick the `code`, set `shop`. Verify with §4.4.
4. **Deploy** (§5): diff → deploy. A GitHub 404 means token scope or repo URL; delete the
   `ROLLBACK_COMPLETE` stack before retrying.
5. **First build** (§6): `start-job`, poll `list-jobs` every ~15 s until `SUCCEED`/`FAILED`. On
   failure fetch the failed step's `logUrl` (`aws amplify get-job`) and read it, filtering out lines
   containing `KEY=`.
6. **Check** (§7): request the pages with the basic-auth password (from Secrets Manager, written to
   a curl config file in the scratchpad, deleted afterwards), and read `aws logs filter-log-events`
   for `[concore]` lines. Aim for 200 on every list. Report the URL and how to get the password.
7. **Tear down** (§10) only when asked; list what remains and offer the cleanup commands.

When something new goes wrong, add it to the guide's troubleshooting table (§9).

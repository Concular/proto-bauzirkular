# Plan: infrastructure starter pack — prototype-starter on AWS Amplify

Status: **draft for review** · 2026-11-24 · phase 0 spike done (§8)

Goal: every prototype made from this template can be put on AWS with a few commands — Amplify
Hosting builds it from GitHub on every push, pull requests get preview URLs, secrets stay in AWS,
a password sits in front — all defined in CDK inside this repo, the way `concular_cdk` defines
Concular's own infrastructure. A guidebook and a Claude skill walk a prototype author through it.

## 1. What we build on

| Source | What we take |
|---|---|
| `../concular_cdk` | Layout and conventions: `bin/` entry point, `cdk/environment.ts` with **pinned accounts** per environment (wrong credentials fail instead of deploying elsewhere), env selected by a required variable with no default, `docs/` (architecture, making changes), deploy workflows per branch, `.claude/skills/aws-safe-changes`. Same versions: `aws-cdk-lib 2.275.0`, `aws-cdk 2.1147.0`, TypeScript 5.9, `ts-node`. |
| `../cdk-workshop-amplify-prototype` | A working, step-by-step proven Amplify setup for *this exact app*: `PrototypeHosting` construct (`WEB_COMPUTE` app, `CfnBranch` with `Next.js - SSR`, service role with logs-only + one SSM parameter, build spec kept out of the app, `.env.production` written at build, API key read from SSM at build time, PR previews, basic auth from a generated Secrets Manager secret, tagging, teardown checklist). We lift this almost as-is. |
| This repo | `output: 'standalone'`, Node from `.nvmrc`, `npm run check`, config read only in `src/server/concore/config.ts` / `src/server/auth/config.ts` / `src/server/db/config.ts`, SQLite + Litestream container path (`docs/deploy-linux-litestream.md`). |

## 2. Three things that don't fit Amplify as-is (decide before building)

### 2.1 SQLite does not survive on Amplify ⚠️ (decision needed)

Amplify SSR compute is Lambda-based: many short-lived instances, no persistent disk, no VPC
attachment. `better-sqlite3` would *open* a file in `/tmp` and appear to work, but every instance
gets its own empty database and loses it on recycle — silent data loss. Litestream needs a
long-running process, so it doesn't help either.

Options:

| | Option | Effort | Notes |
|---|---|---|---|
| A | **No own data on Amplify (phase 1).** New `DATABASE_DRIVER=none` → `getDb()` throws a typed error, actions return `storage_unavailable`, the notes UI shows its existing failure state. | S | Ships hosting now. Prototypes that need own data use the Linux/Litestream path. |
| B | **Aurora Serverless v2 Postgres + Data API** (min 0 ACU = scales to zero). Drizzle `aws-data-api/pg` driver over HTTPS + IAM, so no VPC needed from Amplify; the Amplify **compute role** gets `rds-data:ExecuteStatement` + the DB secret. | L | AWS-native. Cost: second Drizzle schema dialect (`pgTable`), second migration folder, async API. Data API cold start after scale-to-zero (~15 s first request). |
| C | **Switch the starter to Postgres everywhere**: PGlite (`drizzle-orm/pglite`, a file in `./data`) locally, Aurora Data API on AWS. | L | One schema, but drops the SQLite + Litestream path this branch just built. |
| D | DynamoDB | L | Rewrites every query; poor fit for Drizzle and the "SQL view models" pattern. |

**Recommendation:** A now (it unblocks everything else and is honest about the limit), B as
phase 3 behind `DATABASE_DRIVER=aurora`, with `db/client.ts` exposing one async `Db` interface
so queries don't care which driver runs. Decide B vs C after a prototype actually needs shared data
on Amplify.

### 2.2 Next.js version — resolved: pinned to 15.5

AWS documents Next.js 12–15 for Amplify Hosting ([Amplify support for Next.js](https://docs.aws.amazon.com/amplify/latest/userguide/ssr-amplify-support.html)).
The repo is now on **Next.js 15.5.29** (branch `spike/amplify-next15`): `src/proxy.ts` →
`src/middleware.ts`, ESLint through `FlatCompat`, two Next-16-only lint disables removed,
`AGENTS.md` explains the pin. The spike (§8) confirmed it builds and serves on Amplify.

### 2.3 Runtime env vars and per-branch URLs

- Amplify env vars exist only during the build. Proven fix from the workshop: the build spec writes
  `.env.production`, secrets fetched from SSM with `--with-decryption` by the service role.
  Trade-off: the secret is inside the deployed bundle. Fine for staging keys in the dev account;
  phase 3 option is runtime reads via the compute role.
- Auth0 mode needs `APP_BASE_URL`, which differs per branch and per PR preview. The build spec
  derives it: `https://${AWS_BRANCH}.${AWS_APP_ID}.amplifyapp.com` (or the custom domain), and the
  guide tells the user to add `https://*.<appId>.amplifyapp.com/auth/callback` to the Auth0 app.

## 3. Target layout in this repo

```
infra/                                   own package.json: CDK deps never enter the Next.js app
  package.json  tsconfig.json  cdk.json
  bin/prototype.ts                       entry: reads config + PROTOTYPE_ENV, pins account, tags
  cdk/environment.ts                     ENVIRONMENTS (the dev account / eu-central-1 only for now),
                                         getEnvName() — required, no default (as in concular_cdk)
  cdk/config.ts                          loads + zod-validates infra/prototype.config.json
  cdk/prototype-stack.ts                 Stack `Prototype-<name>`; wires the constructs below
  cdk/constructs/amplify-hosting.ts      from workshop: app, branches, service role, build spec
  cdk/constructs/build-spec.ts           amplify.yml as code (nvm, npm ci, .env.production, build)
  cdk/constructs/secrets.ts              SSM SecureStrings refs + grants; basic-auth secret
  cdk/constructs/compute-role.ts         SSR compute role (empty now; Aurora/S3 grants later)
  cdk/constructs/custom-domain.ts        optional CfnDomain (e.g. <name>.prototypes.concular.com)
  prototype.config.example.json          name, repo URL, branches, concoreEnv, auth mode, basicAuth, domain
  scripts/put-secrets.mjs                prompts (hidden input) → SSM /prototypes/<name>/*; never prints
  scripts/doctor.mjs                     preflight: AWS identity = pinned account, Amplify GitHub App,
                                         token secret present, SSM params present, Node version
docs/deploy-aws-amplify.md               the guidebook (§4)
docs/infra-architecture.md               diagram + what each resource is for + cost
.claude/skills/deploy-amplify/SKILL.md   the skill (§4)
.claude/skills/aws-safe-changes/         copied/adapted from concular_cdk (diff before deploy, no prod)
.github/workflows/infra.yml              PR: infra typecheck + cdk synth; push to main: cdk deploy
```

Root `package.json` gets thin wrappers: `infra:install`, `infra:doctor`, `infra:secrets`,
`infra:diff`, `infra:deploy`, `infra:destroy` (all `npm --prefix infra run …`). Root `tsconfig.json`
and `eslint.config.mjs` exclude `infra/**`; `check:boundary` ignores it.

### Configuration model

One file per prototype, committed (no secrets in it):

```jsonc
// infra/prototype.config.json
{
  "name": "proto-acme-reuse",                 // stack Prototype-<name>, SSM /prototypes/<name>/…
  "repository": "https://github.com/Concular/proto-acme-reuse",
  "branches": [{ "name": "main", "stage": "DEVELOPMENT", "pullRequestPreview": true }],
  "concore": { "environment": "staging", "auth": "api_key", "platform": "extern" },
  "basicAuth": true,
  "domain": null                              // or "acme-reuse.prototypes.concular.com"
}
```

Secrets live only in AWS:

| Where | Name | Set by |
|---|---|---|
| Secrets Manager | `prototypes/<name>/github-token` | user, once (classic PAT, `admin:repo_hook`, 7-day expiry) |
| SSM SecureString | `/prototypes/<name>/concore-api-key` | `infra:secrets` (api_key mode) |
| SSM String | `/prototypes/<name>/concore-organisation-id` | `infra:secrets` |
| SSM SecureString | `/prototypes/<name>/auth0-client-secret`, `/auth0-secret` | `infra:secrets` (auth0 mode) |
| Secrets Manager | basic-auth secret | generated by the stack |

Production Concore and prod/staging AWS accounts are **refused** by config validation for now —
prototypes go to the dev account against Concore staging. Widening that is a separate decision.

## 4. Guidebook and skill

**`docs/deploy-aws-amplify.md`** — same voice and shape as the workshop README and
`deploy-linux-litestream.md`, but for one real prototype instead of a classroom:

0. When to use Amplify vs the Linux/Litestream path (decision table; own data → §2.1).
1. One-time org setup (owner only): Amplify GitHub App for eu-central-1 on the org, classic tokens
   allowed, dev account bootstrapped (don't re-bootstrap), optional `prototypes.concular.com` zone.
2. Prerequisites: AWS SSO profile for dev, `aws sts get-caller-identity`, Node, `gh`.
3. Configure: `cp infra/prototype.config.example.json infra/prototype.config.json`, fill it.
4. Secrets: GitHub token (scopes `repo` + `admin:repo_hook`) → Secrets Manager (PowerShell + bash one-liners with hidden input);
   `npm run infra:secrets`.
5. `npm run infra:doctor` → `infra:diff` → `infra:deploy`; first build with `aws amplify start-job`.
6. Verify: open `AppUrl`, basic-auth password from the secret, products list loads.
7. Daily use: push = deploy, PR = preview URL, logs (`aws logs tail /aws/amplify/<appId>`,
   `MSYS_NO_PATHCONV=1` note for Git Bash).
8. Auth0 mode: callback/logout wildcards, `APP_BASE_URL` derivation.
9. Custom domain (optional).
10. Rotate a secret (update SSM → start a build; it's baked at build time).
11. Troubleshooting: "settings missing" page, build can't read SSM, GitHub 404 (token scope), `shop_required`, malformed build spec, bundle too big.
12. Tear down + leftover sweep (log group, token secret, tags query).

**`.claude/skills/deploy-amplify/SKILL.md`** — trigger: "deploy / host / put this prototype on
AWS / Amplify", "preview URL", "tear down". The skill *drives* the guidebook rather than duplicating
it: run `infra:doctor`, read its output, fill `prototype.config.json` by asking the user only what's
missing (name, repo, auth mode), run `cdk diff` and show it, and stop for the user at every step it
must not do itself — creating the GitHub token, typing secrets (it runs `infra:secrets` in the
user's terminal tab), `cdk deploy` approval of IAM changes, and `destroy`. Hard rules inside it:
dev account only, never print secret values, never `cdk bootstrap`, never edit `src/` to make
infra work (that's an app change and needs its own review).

Also: update `CLAUDE.md` (commands table + "Where things are"), `README.md` (Deploy section listing
both paths), and `npm run init` gets an optional last question "Set up AWS hosting now?" that
points to the skill.

## 5. Phases

| Phase | Deliverable | Done when |
|---|---|---|
| **0. Spike** ✅ | Next 15.5 on Amplify with a throwaway stack. | Done 2026-11-24, results in §8. |
| **0b. Repeatable minimum** ✅ | `infra/` (context settings, api_key mode, quoted build spec), `docs/deploy-aws-amplify.md`, skill `deploy-amplify`. | Done 2026-11-24. Phases 1–3 below extend it (doctor/secrets scripts, CI, storage guard, Auth0). |
| **1. Infra package** | `infra/` with config, pinned env, `PrototypeStack` (hosting, secrets, basic auth, outputs), root npm wrappers, lint/tsconfig exclusions, `infra.yml` workflow (synth on PR). | `npm run infra:deploy` from a clean template copy gives a working password-protected URL with PR previews; `cdk destroy` leaves only the documented leftovers. |
| **2. Storage guard** | `DATABASE_DRIVER=sqlite\|none` (read only in `db/config.ts`), build spec sets `none`; failure → `storage_unavailable`; note in guide. | Notes UI on Amplify shows the failure state instead of losing data. `npm run check` green. |
| **3. Guidebook + skill** | `docs/deploy-aws-amplify.md`, `docs/infra-architecture.md`, `.claude/skills/deploy-amplify`, `aws-safe-changes`, CLAUDE.md/README updates, `infra:doctor`, `infra:secrets`. | A colleague who hasn't seen this goes from template to URL using only the guide (or only the skill) — run it once as a dry run. |
| **4. Auth0 + domain** | `APP_BASE_URL` per branch, Auth0 secrets, optional `CfnDomain`. | Sign-in works on `main` and on a PR preview. |
| **5. Shared data (optional)** | `DATABASE_DRIVER=aurora`: Aurora Serverless v2 (0–1 ACU, Data API) in the stack, compute role grants, async `Db` interface, pg schema + migrations. | Notes persist across instances; cost per idle prototype ≈ storage only. |

## 6. CI/CD

- App deploys: Amplify's own GitHub webhook (no Actions needed) — as in the workshop.
- Infra: `.github/workflows/infra.yml` — on PRs touching `infra/**`: `npm ci`, typecheck, `cdk synth`.
  On push to `main`: `cdk deploy`. Credentials: concular_cdk uses `DEV_AWS_ACCESS_KEY_ID` /
  `DEV_AWS_SECRET_ACCESS_KEY` repo secrets; **recommend GitHub OIDC** (one role in the dev account
  scoped to `Prototype-*` stacks) instead of long-lived keys in every prototype repo. If OIDC is a
  no for now, leave deploys manual and keep only the synth check.

## 7. Cost (dev account, per prototype, idle-ish)

Amplify build minutes (~4 min/push) + SSR requests/GB-s + data transfer: low single-digit € per
month for a demo with light traffic. Secrets Manager: ~$0.40/secret/month (2). SSM standard
params: free. Phase 5 Aurora at 0 ACU: storage only (~$0.10/GB-month), but each wake-up bills ACUs.

## 8. Phase 0 spike — results (2026-11-24)

Setup: branch `spike/amplify-next15` (Next 15.5.29) built by a throwaway stack
`PrototypeSpike-next15` in the dev account (derived from the workshop's
`PrototypeHosting`), basic auth on, Concore staging key + organisation from SSM
`/prototype-spike/*`.

| Question | Result |
|---|---|
| Next 15.5 builds on Amplify | ✅ Node 22.17.0 from `.nvmrc`, `next build` ~1 min, whole job ~3 min. |
| `output: 'standalone'` | ✅ Accepted by Amplify's `Next.js - SSR` framework; server bundle 82 MB (limit 220 MB). |
| Server rendering + Concore | ✅ Products, search, demands, listings, purchase requests, passports all 200 from Concore staging; `[concore]` log lines reach CloudWatch `/aws/amplify/<appId>`. First request after a deploy ~3 s (cold start), then 0.3–0.6 s. |
| `middleware.ts` runs | ✅ With Auth0 settings, `/demands?status=open` → `307 /auth/login?returnTo=%2Fdemands%3Fstatus%3Dopen`. Auth0's route handler runs in the middleware (it attempted OIDC discovery; 500 only because the tenant was a dummy). |
| Basic auth | ✅ 401 without, 200 with the generated secret. |
| SQLite | ⚠️ `better-sqlite3` loads and logs `[db] SQLite ready at /tmp/app/data/app.db` — i.e. it *silently works on ephemeral, per-instance storage*. Confirms §2.1: phase 2's `DATABASE_DRIVER=none` guard is required, not optional. |

Findings that change the plan:

1. **GitHub token needs `repo` as well as `admin:repo_hook`.** With `admin:repo_hook` alone,
   creating the Amplify app fails with GitHub `404 Not Found` for a private repo (GitHub:
   `X-Accepted-OAuth-Scopes: repo`). The workshop README has the same gap. Guidebook: ask for both.
   A token's scopes can be edited without changing its value.
2. **`CONCORE_SHOP` is required for the Marketplace screens** on staging (`422 shop_required`
   without it, `404 shop_not_found` for a wrong code). `.env.example` documented a dead
   `CONCORE_PLATFORM`; fixed. The infra config gets `concore.shop`, and `infra:doctor` lists the
   organisation's shops (`GET /api/v2/marketplace/shops`) so the user picks a valid code.
3. **Build-spec YAML:** a command containing `: ` (e.g. `echo "x: y"`) is parsed as a map and the
   build fails before it starts ("commands … are malformed"). Generate the build spec from code and
   validate it with `js-yaml` in a unit test / `cdk synth` step.
4. **No `openssl` assumptions in the build image** — the dummy `AUTH0_SECRET` from `openssl rand`
   came out empty. Use `node -e` for anything generated at build time (and real secrets come from
   SSM anyway).
5. **Amplify needs one manual `start-job` after creating a branch** (no build on connect); the
   guide/skill must do it. Git Bash needs `MSYS_NO_PATHCONV=1` for every `/aws/...` or `/param` name.
6. Branch names with `/` become `-` in the URL (`spike/amplify-next15` →
   `https://spike-amplify-next15.<appId>.amplifyapp.com`); `APP_BASE_URL` must use the same rule.

Spike stack source: scratchpad `amplify-spike/bin/app.ts` (to be folded into `infra/` in phase 1).

## 9. Open questions for you

1. Storage on Amplify: OK with **A now, B later** (§2.1)?
2. Scope: dev account + Concore staging only, or should the pack also allow a "customer demo"
   environment in the staging account?
3. GitHub OIDC role in the dev account — can we create it, or keep infra deploys manual?
4. Custom domain under `prototypes.concular.com` — wanted, and who owns that zone?
5. Should `cdk-workshop-amplify-prototype` later import the construct from here (one source of
   truth) or stay a frozen teaching copy?

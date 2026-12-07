# Deploying a prototype to AWS Amplify

Puts a prototype made from this template on **Amplify Hosting** in the Concular **dev** account:
every push to its branch builds and deploys it, pull requests get preview URLs, the Concore key stays
in AWS, and a password sits in front. The infrastructure is a small CDK app in [`infra/`](../infra)
(same conventions as `concular_cdk`: pinned account, everything in code, `cdk diff` before
`cdk deploy`).

```
 you ──git push──► GitHub: Concular/<repo> ──(Amplify GitHub App)──┐
                                                                    ▼
   SSM /prototypes/<name>/* ◄──GetParameter── Amplify build (infra/lib/build-spec.ts)
                                                 │ writes .env.production, next build
                                                 ▼
 browser ──password──► https://<branch>.<appId>.amplifyapp.com ──► Next.js server ──X-API-Key──► Concore staging
                                                                      └──► CloudWatch /aws/amplify/<appId>
```

Every step below was run end to end on 2026-11-24 (spike: `docs/plans/aws-amplify-infra.md` §8).
Commands are PowerShell; bash variants where they differ. Takes about 30 minutes the first time.

---

## 0. Is Amplify right for this prototype?

| Need | Amplify (this guide) | Linux server ([deploy-linux-litestream.md](deploy-linux-litestream.md)) |
|---|---|---|
| Show Concore data to a customer, PR previews, no server to look after | ✅ | possible |
| The prototype's **own data** (SQLite: e.g. product notes) must persist | ❌ see below | ✅ |
| Users sign in with Auth0 (`CONCORE_AUTH=auth0`) | not yet in `infra/` | ✅ |

> **Own data does not persist on Amplify.** The server runs on short-lived instances; SQLite
> opens fine at `/tmp/app/data/app.db` but every instance has its own empty file and loses it when
> recycled. Writes appear to work and then vanish. Don't demo a feature that saves to SQLite on
> Amplify.

Also: the app must stay on **Next.js 15.x** (`AGENTS.md`). Amplify documents Next.js 12–15.

## 1. One-time setup for the organisation (check, don't redo)

An org owner did these once; just confirm them.

1. **Amplify GitHub App for eu-central-1** is installed on the Concular GitHub org with access to all
   repositories:
   ```powershell
   gh api orgs/Concular/installations --jq '.installations[] | select(.app_slug==\"aws-amplify-eu-central-1\") | .repository_selection'
   ```
   Expect `all`. If missing: Amplify console (eu-central-1) → start connecting any repo → follow
   GitHub's install prompt → cancel.
2. **Classic personal access tokens are allowed** in the org (org settings → Personal access tokens).
3. **The dev account is CDK-bootstrapped** (`CDKToolkit` stack exists). **Never run `cdk bootstrap`.**

## 2. Your machine

- Node 22.17+ and `gh` (logged in).
- AWS CLI v2 with a profile for the dev account (its id is `account` in `infra/cdk.context.json`):
  ```powershell
  $env:AWS_PROFILE = "<your-dev-profile>"
  ```
  ```powershell
  aws sts get-caller-identity --query Account --output text
  ```
  Must print that account id. `infra/` refuses to deploy anywhere else.
- **Git Bash only:** run `export MSYS_NO_PATHCONV=1` first. Otherwise Git Bash rewrites
  `/prototypes/...` and `/aws/amplify/...` into Windows paths and SSM says the parameter is invalid.
- Install the CDK app's dependencies once:
  ```powershell
  npm --prefix infra ci
  ```

## 3. The prototype's repository and settings

1. The prototype lives in its own **private** repo, e.g. `Concular/proto-<name>` (GitHub → this
   template → **Use this template**). The token in step 4 must be able to see it. PR previews
   need a private repo: for a public one leave `pullRequestPreview` off, because Amplify offers
   previews there only to apps without a service role.
2. Pick a **name**: lowercase letters, digits, dashes (`acme-reuse`). It becomes the stack
   `Prototype-<name>`, the Amplify app `prototype-<name>`, and the AWS names `prototypes/<name>/…`.
3. Pick the **branch** Amplify deploys (default `main`). A `/` in it becomes `-` in the URL.
4. Write the settings into `infra/cdk.context.json` (copy `infra/cdk.context.example.json`). It
   holds no secrets, but it names the account and the domain, so it is gitignored: keep it with
   the team, not in the repository.
   ```json
   {
     "account": "123456789012",
     "region": "eu-central-1",
     "name": "acme-reuse",
     "repo": "https://github.com/your-org/proto-acme-reuse",
     "branch": "main",
     "shop": "public",
     "pullRequestPreview": false
   }
   ```
   `repo` is the URL **without** `.git` and without a trailing slash. `shop` is set in step 4.3.
   Every key can also be passed on the command line (`-c name=acme-reuse`).

## 4. Secrets (only in AWS)

The input is hidden and nothing is printed. Replace `<name>` everywhere.

### 4.1 GitHub token

GitHub → Settings → Developer settings → **Personal access tokens (classic)** → Generate:
scopes **`repo` and `admin:repo_hook`**, expiry 7 days.

> `admin:repo_hook` alone is **not enough** (the older workshop says so): creating the app then
> fails with GitHub `404 Not Found` for the private repo. You can tick `repo` on an existing token
> later without changing its value.

```powershell
$t = Read-Host "GitHub token" -AsSecureString; aws secretsmanager create-secret --name prototypes/<name>/github-token --secret-string ([Net.NetworkCredential]::new('', $t).Password) --region eu-central-1; Remove-Variable t
```

bash: `read -rsp "GitHub token: " t && aws secretsmanager create-secret --name prototypes/<name>/github-token --secret-string "$t" --region eu-central-1; unset t`

Amplify uses the token once, when the app is created, to connect its GitHub App. Revoke it
afterwards if you like; builds keep working.

### 4.2 Concore staging key and organisation

Use an **organisation-bound V2 key on Concore staging**, ideally one made for this prototype so it
can be revoked alone.

```powershell
$k = Read-Host "Concore staging API key" -AsSecureString; aws ssm put-parameter --name /prototypes/<name>/concore-api-key --type SecureString --value ([Net.NetworkCredential]::new('', $k).Password) --region eu-central-1; Remove-Variable k
```

```powershell
aws ssm put-parameter --name /prototypes/<name>/concore-organisation-id --type String --value <organisation-id> --region eu-central-1
```

### 4.3 Shop code

Concore's Marketplace endpoints (products, demands, listings, purchase requests) need a shop
(`X-Shop`): without one they answer `422 shop_required`, with a wrong one `404 shop_not_found`.
List the organisation's shops with the key you just stored:

```powershell
$h = @{ 'X-API-Key' = (aws ssm get-parameter --name /prototypes/<name>/concore-api-key --with-decryption --query Parameter.Value --output text --region eu-central-1); 'X-Organisation' = (aws ssm get-parameter --name /prototypes/<name>/concore-organisation-id --query Parameter.Value --output text --region eu-central-1) }; Invoke-RestMethod https://concore.staging.concular.com/api/v2/marketplace/shops -Headers $h | Select-Object code, name; Remove-Variable h
```

Put the `code` into `"shop"` in `infra/cdk.context.json` (and `CONCORE_SHOP` in your `.env.local`).

### 4.4 Check

```powershell
aws secretsmanager describe-secret --secret-id prototypes/<name>/github-token --region eu-central-1 --query Name --output text
```

```powershell
aws ssm get-parameters --names /prototypes/<name>/concore-api-key /prototypes/<name>/concore-organisation-id --region eu-central-1 --query "InvalidParameters"
```

The second must print `[]`.

## 5. Deploy the infrastructure

```powershell
npm --prefix infra run diff
```

Read it: one Amplify app + branch, one IAM role (logs, this prototype's SSM parameters, SSM decrypt),
one Secrets Manager secret (the password). Then:

```powershell
npm --prefix infra run deploy
```

CDK asks to confirm the IAM changes. Note the outputs **`AppUrl`**, **`AmplifyAppId`**,
**`BasicAuthSecretArn`**.

If it fails with *"There was an issue setting up your repository … 404"*: the token lacks `repo`,
or `repo` in the settings is wrong (step 4.1, 3.4). The stack is left in `ROLLBACK_COMPLETE`; delete it
before retrying:

```powershell
aws cloudformation delete-stack --stack-name Prototype-<name> --region eu-central-1
```

## 6. The first build (manual, once)

Creating the app does **not** build anything. Start the first build, then pushes take over:

```powershell
aws amplify start-job --app-id <AmplifyAppId> --branch-name <branch> --job-type RELEASE --region eu-central-1
```

```powershell
aws amplify list-jobs --app-id <AmplifyAppId> --branch-name <branch> --region eu-central-1 --query "jobSummaries[0].status"
```

About 3 minutes: `PENDING` → `RUNNING` → `SUCCEED`. The log is in the Amplify console (app
`prototype-<name>` → branch → deployment).

## 7. Check it works

1. Password: user `concular`, password from
   ```powershell
   aws secretsmanager get-secret-value --secret-id <BasicAuthSecretArn> --query SecretString --output text --region eu-central-1
   ```
2. Open `AppUrl`. The first request after a deploy takes ~3 s (cold start), then well under a second.
   Products, Demands, Listings, Purchase requests, Material passports should show data.
3. Server log, one `[concore] GET … → <status>` line per API call:
   ```powershell
   aws logs tail /aws/amplify/<AmplifyAppId> --follow --format short --region eu-central-1
   ```
   `200` everywhere is the goal. `422 shop_required` / `404 shop_not_found` → step 4.3.
   `401`/`403` → key or organisation (4.2).

## 8. Daily use

- **Deploy:** push to the branch. Amplify builds by itself.
- **Previews** (private repos, `pullRequestPreview: true`): open a PR against the branch → Amplify comments `https://pr-<n>.<appId>.amplifyapp.com`
  when built; same password. Closing the PR removes it.
- **Change a secret:** update the SSM parameter (step 4.2 with `--overwrite`), then start a build
  (step 6). Settings are baked in at build time; the running app doesn't see changes until it's rebuilt.
- **Change settings** (`shop`, `branch`, …): edit `infra/cdk.context.json`, `npm --prefix infra run deploy`,
  then start a build.

## 9. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Deploy: *"issue setting up your repository … 404"* | Token without `repo` scope, or wrong `repo` URL | Step 4.1 / 3.4; delete the rolled-back stack, redeploy |
| Build fails at once: *"commands provided in the buildspec are malformed"* | A build command parsed as a YAML map (contains `: `) | Edit only through `infra/lib/build-spec.ts`; it quotes every command |
| Build: `ParameterNotFound` / `AccessDenied` on `ssm get-parameter` | Parameter missing or under a different `name` | Step 4.4; names must be `/prototypes/<name>/…` |
| App shows **"The Concular API is not connected"** | `.env.production` incomplete | Check the build log's commands ran; rebuild |
| Pages show an error, log says `shop_required` / `shop_not_found` | No or wrong shop | Step 4.3 |
| Saved notes disappear | SQLite is per-instance on Amplify | Expected (step 0) |
| `aws ssm …` says `C:/Program Files/Git/prototypes/...` is invalid | Git Bash path rewriting | `export MSYS_NO_PATHCONV=1`, or PowerShell |
| Something generated in the build is empty | The build image has no `openssl` | Use `node -e` for anything generated at build time |
| Build fails after a Next.js upgrade | Amplify supports Next.js ≤ 15 | Stay on 15.x (`AGENTS.md`) |

## 10. Tear down

```powershell
npm --prefix infra run destroy
```

Deletes the Amplify app (all URLs stop working), the role and the password secret. Then remove what
the stack doesn't own:

```powershell
aws logs delete-log-group --log-group-name /aws/amplify/<AmplifyAppId> --region eu-central-1
```

```powershell
aws ssm delete-parameters --names /prototypes/<name>/concore-api-key /prototypes/<name>/concore-organisation-id --region eu-central-1
```

```powershell
aws secretsmanager delete-secret --secret-id prototypes/<name>/github-token --force-delete-without-recovery --region eu-central-1
```

Revoke the GitHub token and the Concore key. Check nothing is left:

```powershell
aws resourcegroupstaggingapi get-resources --tag-filters Key=prototype,Values=<name> --region eu-central-1 --query "ResourceTagMappingList[].ResourceARN"
```

Leave the shared CDK bootstrap bucket (`cdk-hnb659fds-assets-…`) alone.

## 11. What's in `infra/`

```
infra/bin/prototype.ts                 entry: reads settings, pins the account, tags everything
infra/lib/settings.ts                  validates the context (account, name, repo, branch, shop) → AWS names
infra/lib/prototype-hosting-stack.ts   service role, password secret, Amplify app + branch, outputs
infra/lib/build-spec.ts                amplify.yml: nvm, npm ci, .env.production from SSM, next build
infra/cdk.context.example.json         template for cdk.context.json: this deployment's settings (gitignored)
```

Ask Claude to "deploy this prototype to Amplify" and it follows this guide (skill `deploy-amplify`).

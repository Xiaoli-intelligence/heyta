# SuperSync Server

A custom, high-performance synchronization server for Super Productivity.

> **Note:** This server implements a custom operation-based synchronization protocol (Event Sourcing), **not** WebDAV. It is designed specifically for the Super Productivity client's efficient sync requirements.

> **Related Documentation:**
>
> - [Authentication Architecture](./docs/authentication.md) - Auth design decisions and security features
> - [Sync Architecture Field Guide](https://github.com/super-productivity/super-productivity/blob/aa9690ca28aa6751971dd0e47d9b39c5b72922cb/docs/sync-and-op-log/sync-architecture.html) - Whole-system maintainer overview
> - [Server Architecture](./docs/architecture.md) - Server-only contracts and trust boundaries
> - [Backup & Disaster Recovery](./docs/backup-and-recovery.md) - Backup setup and recovery procedures
> - [Production Capacity](./docs/production-capacity.md) - Measured I/O limits of the hosted deployment and what they mean when you write a query

## Architecture

The server uses an **append-on-write retained operation log** backed by **PostgreSQL** (via Prisma):

1.  **Operations**: Clients upload atomic operations (Create, Update, Delete, Move).
2.  **Sequence Numbers**: The server assigns a strictly increasing per-user `server_seq` within the current sync dataset.
3.  **Synchronization**: Clients request "all operations since sequence `X`".
4.  **Full-state boundaries**: Clients can fast-forward from causal full-state operations; an optional plaintext cache supports server-side replay and restore.

### Key Design Principles

| Principle                      | Description                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| **Scoped server authority**    | Server owns per-user order and accepted upload results, not app-state semantics                    |
| **Two-part conflict handling** | Server detects upload conflicts; clients resolve rejections and download-side concurrency          |
| **E2E encryption support**     | Optional payload encryption leaves routing and causal metadata plaintext                           |
| **Idempotent uploads**         | Durable operation-ID uniqueness is the backstop; request IDs add a five-minute process-local cache |

## Quick Start

### Docker (Recommended)

The override adds exactly one service and does not touch the default graph. It waits for
Postgres to be healthy, runs `scripts/migrate-deploy.sh` from the image, and only then lets the
app start (`service_completed_successfully`). ⚠️ It migrates on **first** boot: a one-shot
container whose config hash did not change is not re-run by a later `up -d`, so upgrades still
need `deploy.sh` (or `--force-recreate supersync-migrate`). A migration entry that quietly only
works once, documented as if it worked always, would be worse than none — it would make the
operator believe the schema is current.
The easiest way to run the server is using the provided Docker Compose configuration.
Deploy hosts need Docker with the Compose plugin, `curl`, `git`, and `jq`.
The image revision check requires Docker Compose support for
`docker compose config --format json`.

> **🔴 No images are published for heyta, and the upstream ones are not substitutes.**
> `ghcr.io/super-productivity/supersync` ships only `latest` and `master-<sha>`, both built
> from Super Productivity's own server — whose entity list, migrations and encryption
> enforcement have diverged from this repository. Pointing `SUPERSYNC_IMAGE` at it starts
> fine, passes `/health`, and runs **someone else's schema**. The compose default is
> therefore the locally built `supersync:local` (see `docker-compose.yml`); build it with
> `./scripts/deploy.sh --build`, or push your own build to a registry you control and set
> `SUPERSYNC_IMAGE` to it (passing the same `VCS_REF` — see the revision check below).

```bash
# 1. Enter the server directory **of this repository**.
#
#    🔴 这里是 `server/`，不是上游的 `packages/super-sync-server/`。
#    本 README 是从上游 SuperSync fork 来的，下面这些命令**全部相对本目录**
#    （`env.example`、`scripts/deploy.sh` 都在这里）。照抄上游路径会 cd 到一个
#    在这个 checkout 里不存在的目录 —— 而那时你只是"进不去"，看不出是文档过期。
cd server

# 2. Copy environment example
cp env.example .env

# 3. Configure .env
#    Refuses to start without these three: JWT_SECRET (>= 32 chars),
#    PASSWORD_PEPPER, POSTGRES_PASSWORD.
#    🔴 Two more have defaults that are WRONG for you and fail silently:
#    DOMAIN and PUBLIC_URL (default http://localhost:1900) — leave them at the
#    default and every verification / password-reset email points at localhost.
nano .env

# 4. Deploy the stack and run database migrations
#    🔴 `--build` is not optional today: heyta publishes no image, and the default
#    image name is `supersync:local`. Without `--build`, deploy.sh tries to PULL it
#    and you get `pull access denied for supersync … may require 'docker login'`
#    (there is no registry to log in to).
./scripts/deploy.sh --build
```

**`./scripts/deploy.sh` is the supported entry point, and the reason is the migrations.**
It applies them **while the previous app container is still serving**, and only swaps the
container if that succeeded — so a bad migration leaves you running the old build instead of
leaving you with a new build against a schema it does not know.

Plain `docker compose up -d` does **not** do that, on purpose: `RUN_MIGRATIONS_ON_STARTUP`
defaults to `false` here (see the Configuration table below) because startup migrations make
replicas fight over Prisma's migration lock, and because adding a migrate step to the default
service graph would collide with the migrator `deploy.sh` already owns. The honest consequence
is that bare `up -d` on a fresh volume **starts an app against an unmigrated schema**.

If you want compose alone to be enough — first boot, no `deploy.sh` — opt into the one-shot
migrator, which is the same shape as the Helm chart's `migrate-db` init container:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml \
  -f docker-compose.migrate-once.yml up -d --build
```

The override adds exactly one service and does not touch the default graph. It waits for
Postgres to be healthy, runs `scripts/migrate-deploy.sh` from the image, and only then lets the
app start (`service_completed_successfully`). ⚠️ It migrates on **first** boot: a one-shot
container whose config hash did not change is not re-run by a later `up -d`, so upgrades still
need `deploy.sh` (or `--force-recreate supersync-migrate`). A migration entry that quietly only
works once, documented as if it worked always, would be worse than none — it would make the
operator believe the schema is current.

🔴 **Do not drop `docker-compose.build.yml` unless you already have the image.** No heyta images
are published, and the default `image:` value is `${SUPERSYNC_IMAGE:-supersync:local}` — without
the build override compose has neither a build definition nor a local tag, so it tries to
**pull** and you get `pull access denied for supersync, repository does not exist or may require
'docker login'`. That hint is the misleading part: there is no registry to log in to. The build
override is also where `APK_MIRROR`, `NPM_REGISTRY` and `NODE_IMAGE` live, so it is the file that
makes the **build** work on a machine that cannot reach Alpine's CDN, npm's registry, or Docker Hub.

That was not the whole story, and the paragraph above used to claim it was (audit §8.36): `up -d`
pulls two more images at **run** time, and a build-time knob cannot reach them. They are knobbed
too, but they live in `docker-compose.yml`, not in this override:

```bash
POSTGRES_IMAGE=your-mirror/library/postgres:16-alpine
CADDY_IMAGE=your-mirror/library/caddy:2.11-alpine
```

Unset, each renders byte-identical to the tag it replaced (verified with
`docker compose config`, not by eyeballing the YAML). `check:image-build-args` rule **R6** now walks
every `server/docker-compose*.yml` and fails on any `image:` that is not `${NAME:-default}`, because
"the build was covered" is exactly the claim that was sitting here un-checked.

`NODE_IMAGE` fails differently from the other two, which is why it is called out: the Alpine and npm
knobs affect layers that only run **after** the build has started, while the base image is pulled
**before** the first instruction executes. On a host that cannot reach `docker.io` the build dies at
`load metadata for docker.io/library/node:24-alpine` with `failed to fetch anonymous token … i/o
timeout` — no layer-level clue, because no layer was ever reached. Set it to a base you can actually
pull (`NODE_IMAGE=your-mirror/library/node:24-alpine`). The default is byte-identical to today's
behavior, and no regional mirror is hardcoded in this repo for the same reason as `APK_MIRROR`.
⚠️ `server/Dockerfile` has three stages and `ARG` does not cross `FROM`, so all three declare it;
they must stay on the same base or the `web` and `production` stages end up built on different images.


**That is the whole setup — there is no separate frontend to build or host.** The image
contains the web client, built from the same commit as the server it ships with, and the
server serves it at `/app/` (default; `WEB_APP_PATH` moves it, `WEB_APP_DIR=` turns it
off). The app container publishes `127.0.0.1:1900` only, so on the deploy host it is
`http://127.0.0.1:1900/app/`, and for other people it is `https://<your-domain>/app/`
through the bundled Caddy service — which reverse-proxies everything to 1900, so it needs
no per-path configuration for the UI. The startup log line
`[web-app] 共享 UI 挂在 /app/（来自 ...）` is what "this container really has a UI"
looks like; no such line means the directory was absent, which is a legitimate API-only
deployment rather than an error.

`CORS_ORIGINS` does **not** need an entry for the bundled client: it is same-origin with
the API by construction. That variable is for clients served from *another* origin.

`./scripts/deploy.sh --build` builds the image locally instead of pulling it.
That compiles the whole monorepo **on the deploy host**, beside the running
stack: expect several minutes and a peak above 1.5 GB of RAM on top of the
~2.5 GB the containers already reserve, plus a BuildKit cache that grows by
~1.4 GB per build and is never pruned for you. 🔴 **`--build` is the only path that
works today** — heyta publishes no image, so "prefer the pull" is not available here
(the pull now fails loudly with a message naming `--build`, rather than Docker's
misleading "may require 'docker login'"). On a small VPS, build elsewhere and set
`SUPERSYNC_IMAGE` to a tag in **your own** registry (passing the same `VCS_REF`, see
below). `--build` also refuses to run if the image inputs have uncommitted or
untracked changes; the error names the offending files.

`docker compose up` is not a deployment substitute: container startup migrations
are disabled by default so app restarts cannot race the deploy migrator.
`./scripts/deploy.sh` runs `prisma migrate deploy` once before replacing the app
container, then brings the stack up and verifies the health endpoint.

Leave `DATABASE_URL` unset when using the bundled Postgres service. The default
connection uses `postgres:5432`; existing installs that already set
`DATABASE_URL` with `db:5432` keep working because the Compose service exposes
`db` as a network alias.

> **Upgrade note:** because `RUN_MIGRATIONS_ON_STARTUP` defaults to `false`,
> `docker compose pull && docker compose up -d` can leave the app running
> against unapplied migrations. Use `./scripts/deploy.sh` for production
> updates, or `./scripts/deploy.sh --build` for local image builds.

`deploy.sh` verifies that the pulled/built `supersync` image has an
`org.opencontainers.image.revision` label matching the latest commit that
affects the SuperSync image inputs. This prevents host deploy scripts from
running migrations against a stale image, without requiring a new image for
unrelated repo commits. If you publish custom images, pass the same source
revision as `VCS_REF` during the Docker build or set
`SUPERSYNC_SKIP_IMAGE_REVISION_CHECK=true` only for a deliberate manual
override.

Some migrations use `CREATE INDEX CONCURRENTLY`, which can block on long-running
transactions on a busy database. Run deploys off-hours when applying schema
changes, and raise `MIGRATION_TIMEOUT` (seconds, default `900`) if a large
table requires more time. Exit code `124` from `deploy.sh` means the migration
timed out — re-run after the blocking transaction clears. A lock-bounded
reloption migration (one that sets its own short `lock_timeout`, such as the
`operations_entity_ids_gin` one) instead fails fast rather than queueing
traffic, and is retried natively a bounded number of times. If every
attempt times out it is left rolled back — clear the blocking transaction and
re-run the deploy.

If a deploy was interrupted after Prisma recorded a migration as failed, later
deploys can stop with `P3009`. Prisma can also stop migrations with `P3018`
when they contain `CREATE/DROP INDEX CONCURRENTLY` statements, which cannot run
in one transaction block. `scripts/migrate-deploy.sh` handles the safe
drop-then-create concurrent-index case generically: it resolves the failed row
when needed, applies the migration SQL outside Prisma migrate, marks the
migration applied, and retries `migrate deploy`. It also retries any
lock-bounded reloption migration natively — recognized by its shape, never by
name; all other failed migration shapes stop for manual review.

An application rollback does not require changing this index setting. If
measured insert latency regresses after this rollout, restore PostgreSQL's
default in a separately approved database change:

```bash
printf '%s\n' \
  'BEGIN;' \
  "SET LOCAL lock_timeout = '1s';" \
  'ALTER INDEX "operations_entity_ids_gin" RESET (fastupdate);' \
  'COMMIT;' | npx prisma db execute --schema prisma/schema.prisma --stdin
```

> **Existing databases created before the `0_init` baseline:** the migration
> chain now begins with a `0_init` baseline that creates the base tables, so a
> brand-new database can be initialized from migrations alone. A database whose
> schema predates this baseline must tell Prisma which migrations its schema
> already reflects **before the next deploy**, or `migrate deploy` tries to
> recreate existing objects and fails (`relation "users" already exists`, or
> `P3005 The database schema is not empty`). This also applies to the unattended
> deploy paths (the Helm `migrate-db` initContainer and the Docker
> `RUN_MIGRATIONS_ON_STARTUP=true` startup), which fail loudly until baselined.
>
> - **Database with prior Prisma migration history** (the pre-`0_init`
>   migrations are recorded in `_prisma_migrations`): mark only the baseline as
>   applied.
>
>   ```bash
>   npx prisma migrate resolve --applied 0_init
>   ```
>
> - **Database created with `prisma db push`** (no migration history): its
>   logical schema already matches the latest `schema.prisma`, but `db push`
>   cannot represent storage reloptions — neither the
>   `operations_entity_ids_gin` fastupdate setting nor the `operations`
>   autovacuum factors. Apply that database-only state and drain the old pending
>   list before baselining the whole chain, or the loop below marks those two
>   reloption migrations applied on a database that never received them. (This
>   closes the reloption gap only — the partial indexes in `20260512000000`,
>   `20260514000000` and `20260514000002` are equally unrepresentable in
>   `db push` and remain a known gap, tracked with `schema.prisma`'s partial
>   index notes.) Each explicit transaction keeps `SET LOCAL` scoped to its
>   statement; if a lock timeout fires, retry off-hours. The autovacuum `ALTER`
>   takes only `SHARE UPDATE EXCLUSIVE` so it never blocks app traffic, but SUE
>   does conflict with itself, so it is bounded too rather than left to wait
>   behind a running `VACUUM` with no feedback.
>
>   ```bash
>   (
>     set -e
>     printf '%s\n' \
>       'BEGIN;' \
>       "SET LOCAL lock_timeout = '1s';" \
>       'ALTER INDEX "operations_entity_ids_gin" SET (fastupdate = off);' \
>       'COMMIT;' | npx prisma db execute --schema prisma/schema.prisma --stdin
>     printf '%s\n' \
>       'BEGIN;' \
>       "SET LOCAL lock_timeout = '5s';" \
>       'ALTER TABLE "operations" SET (autovacuum_vacuum_insert_scale_factor = 0.02);' \
>       'COMMIT;' | npx prisma db execute --schema prisma/schema.prisma --stdin
>     printf '%s\n' \
>       'BEGIN;' \
>       "SET LOCAL statement_timeout = '300s';" \
>       "SELECT gin_clean_pending_list('operations_entity_ids_gin');" \
>       'COMMIT;' | npx prisma db execute --schema prisma/schema.prisma --stdin
>     for m in prisma/migrations/*/; do
>       npx prisma migrate resolve --applied "$(basename "$m")"
>     done
>   )
>   ```
>
> Fresh databases need none of this — `migrate deploy` applies `0_init` and the
> rest of the chain automatically.

For local `prisma migrate dev` shadow databases, apply migrations containing
`CREATE INDEX CONCURRENTLY` through `prisma db execute` outside the transaction
and then mark the migration applied, mirroring the production deploy workaround.

If `DATABASE_URL` points to an external PostgreSQL server, set
`POSTGRES_SERVICE=` to the empty value. `deploy.sh` then starts only the
app/proxy services with compose dependencies disabled so the bundled Postgres
container is not required. Prisma migrations still run against the configured
`DATABASE_URL`.

**PostgreSQL 16 or newer is the supported version**, and it is what CI and
production run (the bundled compose image is `postgres:16-alpine`). PostgreSQL
14 and 15 still work and still receive every migration — `migrate-deploy.sh`
warns and continues — they are simply not covered by the test suite.

**PostgreSQL 14 on a Linux host is the hard floor**, and it is enforced by the
connection rather than documented: the migration pipeline sets
`client_connection_check_interval` on its connections so an abandoned
`CREATE INDEX CONCURRENTLY` cancels itself instead of holding the table lock. An
older or non-Linux server rejects that startup option with a FATAL
`unrecognized configuration parameter` error on every migration connection, so
nothing is ever applied. That also covers the chain's own PG13 requirement —
migration `20260828000003` sets `autovacuum_vacuum_insert_scale_factor`, and on
an older server the resulting `22023` would match no recovery gate in the
script, leaving the migration failed and every later deploy dying on `P3009`.

### Payload byte backfill

Backfilling is optional for startup: the incremental storage counter keeps
working without it. But while a user still has legacy rows with
`payload_bytes = 0`, exact quota reconciles for that user are deferred (the
server refuses to overwrite the exact counter with an approximate sum), so run
the backfill if you want reconciliation to work for legacy accounts.

Run the backfill to completion:

```bash
npm run migrate-payload-bytes
```

In a source checkout before `npm run build`, use:

```bash
npm run migrate-payload-bytes:dev
```

### Manual Setup (Development)

```bash
# Install dependencies
npm install

# Generate Prisma Client
npx prisma generate

# Set up .env
cp env.example .env
# Edit .env: point DATABASE_URL at your PostgreSQL instance, and set JWT_SECRET
# and POSTGRES_PASSWORD — both ship empty and the server refuses to start without them

# Push schema to DB
npx prisma db push

# Start the server
npm run dev

# Or build and run
npm run build
npm start
```

## Configuration

All configuration is done via environment variables.

| Variable                                | Default                              | Description                                                                                                                                    |
| :-------------------------------------- | :----------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                  | `1900`                               | Server port                                                                                                                                    |
| `HOST`                                  | `0.0.0.0`                            | Server bind address. Use `::` for IPv6-only deployments.                                                                                       |
| `DATABASE_URL`                          | -                                    | PostgreSQL connection string (e.g. `postgresql://user:pass@localhost:5432/db`)                                                                 |
| `JWT_SECRET`                            | -                                    | **Required.** Secret for signing JWTs (min 32 chars)                                                                                           |
| `PUBLIC_URL`                            | `http://localhost:1900`              | 🔴 **Has a default, and that default is wrong for any real deployment.** It is the base for every email link (verify / reset). Leave it and the server starts fine while the emails point at localhost — the failure is silent, not a crash. Under `NODE_ENV=production` a *public* host must be https (that one does throw); loopback / private IPs over http are deliberately allowed. |                                                                |
| `CORS_ORIGINS`                          | `https://app.super-productivity.com` | Allowed CORS origins. `*` allows any origin — never do this in production, CORS runs with `credentials: true`.                                 |
| `SMTP_HOST`                             | -                                    | SMTP Server for emails                                                                                                                         |
| `WEBAUTHN_RP_ID`                        | `localhost`                          | **Required for passkeys.** Your domain, without protocol or port. Passkeys bind to this — changing it invalidates every registered credential. |
| `WEBAUTHN_ORIGIN`                       | `http://localhost:1900`              | **Required for passkeys.** Where users reach the auth UI, with protocol.                                                                       |
| `WEBAUTHN_RP_NAME`                      | value of `WEBAUTHN_RP_ID`            | Name shown in your users' OS passkey prompt.                                                                                                   |
| `ALLOWED_EMAILS`                        | - (anyone may register)              | Comma-separated exact addresses and/or `*@domain` rules.                                                                                       |
| `WEB_APP_DIR`                           | `/app/web-dist` (in the image)       | Where the built web client lives on disk. The switch is "does this directory exist", not a boolean: empty value = serve no UI, a non-empty path **without `index.html` is not an error** — it logs one line and serves API only (that is a legitimate deployment, e.g. someone hosting the UI elsewhere), and a path starting with a reserved segment (`/api`, `/health`, `/live`, `/ws`) **is** refused at startup rather than silently relocated. |
| `WEB_APP_PATH`                          | `/app/`                              | URL prefix the client is served under. It must match how the UI was **built** (`HEYTA_WEB_BASE` at build time) — mismatched pairs load HTML where CSS is expected. ⚠️ Nothing checks this pair **at runtime**: the build-time gate (`check:web-artifact`) only runs in our pipeline, so setting `WEB_APP_PATH=/ui/` against an image baked for `/app/` starts cleanly and serves a blank page. Change both or neither. |
| `SUPERSYNC_DEFAULT_STORAGE_QUOTA_BYTES` | `104857600` (100 MB)                 | Quota for accounts created from now on. Existing accounts keep the value stored on their row.                                                  |

### Legal pages

**The image ships no Terms of Service, and serves no privacy policy until you identify
yourself as the data controller.** This is deliberate: our own documents name German law,
a Leipzig venue and our contact address, and publishing them under your domain would be a
false legal statement made in your name.

Set **all five** of these to publish `/privacy.html` and show the registration consent
notice. Set none and the legal pages are simply not served. A partial set is a startup
error, not a silent fallback.

| Variable                  | Description                                  |
| :------------------------ | :------------------------------------------- |
| `PRIVACY_CONTACT_NAME`    | Controller name (person or company)          |
| `PRIVACY_ADDRESS_STREET`  | Street address                               |
| `PRIVACY_ADDRESS_CITY`    | Postcode and city                            |
| `PRIVACY_ADDRESS_COUNTRY` | Country                                      |
| `PRIVACY_CONTACT_EMAIL`   | Contact address for data-protection requests |

`PRIVACY_DATA_REGION` is separate from the five: set it to `EU` (or `EEA`) to show the
"Data hosted in EU" badge on the landing page. Any other value shows no badge, because an
EU flag above "hosted in the US" is the kind of false claim these pages exist to avoid.

Two optional sections are omitted from the policy entirely when unset:
`PRIVACY_HOSTING_PROVIDER` (your hosting provider, if a third party processes data on your
behalf) and `PRIVACY_SUPERVISORY_AUTHORITY` (the authority competent for you — without it
the policy points users to the authority for their own residence).

To publish your own Terms of Service, put the HTML at `<DATA_DIR>/legal/terms.html`; it is
copied to `/terms.html` at startup and linked from the consent notice. With the bundled
compose file that means bind-mounting it — see the commented example in
`docker-compose.yml`. Deployments driven by `scripts/deploy.sh` can instead set
`SUPERSYNC_INSTALL_REPO_TERMS=true` in `.env` to sync `legal/terms.html` from the git
checkout into the data volume on every deploy — do that only if the file in your checkout
is genuinely yours. The shipped template is a starting point, not legal advice: review
every section against how you actually operate before publishing it.

## API Endpoints

### Authentication

Production account creation and login use passkeys or emailed magic links; there
is no production password-based `/api/register` or `/api/login` endpoint.

| Endpoint group             | Purpose                                                           |
| -------------------------- | ----------------------------------------------------------------- |
| `/api/register/passkey/*`  | Start and verify passkey registration                             |
| `/api/register/magic-link` | Register an email-only account                                    |
| `/api/verify-email`        | Activate an account and, for passkey signup, its bound credential |
| `/api/login/passkey/*`     | Start and verify passkey authentication                           |
| `/api/login/magic-link*`   | Request and consume a one-time login link                         |
| `/api/recover/passkey*`    | Replace a passkey after email-token recovery                      |
| `/api/replace-token`       | Revoke all earlier JWTs and return a replacement                  |

See [Authentication Architecture](./docs/authentication.md) for lifecycle and
security boundaries. Executable routes and schemas live in
[`src/api.ts`](./src/api.ts), with token behavior in
[`src/auth.ts`](./src/auth.ts) and WebAuthn behavior in
[`src/passkey.ts`](./src/passkey.ts).

### Synchronization

All HTTP sync endpoints require bearer authentication:
`Authorization: Bearer <jwt-token>`. The WebSocket endpoint uses the same
full-access, 365-day JWT from the `token` query parameter; it is not a narrower
WebSocket-only credential.

#### 1. Upload Operations

Send new changes to the server.

```http
POST /api/sync/ops
```

#### 2. Download Operations

Get changes from other devices.

```http
GET /api/sync/ops?sinceSeq=123
```

#### 3. Sync Status (diagnostic)

Check sync status and storage info. Not used by the production client — intended for operator/debugging use.

```http
GET /api/sync/status
```

## Clients and version coupling

heyta is local-first with end-to-end encryption: the server stores ciphertext and op-logs,
so what a client must agree on with a server is the **wire contract**
(`packages/shared-schema`) and the entity list, not a REST surface.

There are two cases, and they are deliberately different:

- **The web client shipped in this image.** It is built from the same commit as the server
  and served at `/app/`, so there is no matrix to consult — the coupling is resolved by
  construction. `deploy.sh`'s `org.opencontainers.image.revision` check is what keeps a
  "same tag, different content" image from sneaking past it.
- **Any other client** (the mobile shells, the desktop shells, `apps/node-host`, or a UI
  you host separately): the only supported combination is **a client built from the same
  source revision as the server image it talks to**. Point a separately-hosted UI at your
  API and you own keeping the two in step, including `CORS_ORIGINS`.

Why there is no "N-1 works" or "same major only" promise yet — stated plainly because a
policy that cannot be enforced is decoration:

- Nothing has been released, so there is no older version to be compatible with.
- The server sees a client's version (`appVersion` on the download request is parsed and
  recorded per device in `server/src/sync/checkpoint-gate.ts` / `sync.routes.ts`), and **every
  heyta client sends it**: the one place that builds the download query
  (`packages/sync-client/src/client.ts`) sets `sinceSeq`, `limit`, `excludeClient` and
  `appVersion`, and every host goes through it — `createSyncClient()` in
  `packages/app-host/src/sync-wiring.ts` supplies the value, so no shell has to remember to.
  The client version source of truth is the repository root `package.json` — currently `0.3.1`
  (`scripts/gen-app-version.mjs` generates the constant that wiring passes; `check:app-version`
  pins the two together, and `version-coupling.spec.ts` re-checks the value against the
  server's own parser, because a version the server cannot parse is recorded as silence).
  What a reported version still cannot do is express compatibility: it lives in heyta's `0.x`
  space, which the gate reads as "old", so a "supported versions" table would remain
  unreadable by the software it describes.

The trigger to revisit this: the first time images are published (see
`docs/research/self-host-distribution-audit.md` §7 G-40⑤/⑥). Reporting `appVersion` is
**one** prerequisite, not the pair the sentence used to claim — the full chain is:

1. a **version source** for client builds (G-40⑤) whose space matches the gate's constant.
   The source now exists (root `package.json`, see above); the *space* does not.
   `MIN_CHECKPOINT_SAFE_APP_VERSION` is `18.21.2`, a *Super Productivity* release number, and
   heyta versions are `0.x` — so a heyta-space value always compares as "old" and reporting
   it changes nothing except the wording an operator reads.
2. a client that **creates** a causal full-state boundary. The sweep authorizes deletion from
   the newest causal full-state op (`storage-quota.service.ts:417`). The **server side of this is
   fully implemented** (`sync/sync.routes.snapshot-handler.ts` parses `snapshotOpType` and writes
   the boundary). What is missing is not "the code" on the client either — it is
   **a product path that runs it**. Creating a boundary is an explicit
   maintenance API in `packages/op-log` (`createSyncCheckpoint()`, see ADR-0046 / ADR-0047:
   no automatic timer, and it refuses unless history is fully materialized, the upload/apply
   queues are drained and every entity type is representable), and its only callers are tests.
   Nothing a user runs reaches it: `packages/sync-client`, `packages/app-host` and every
   `apps/*/src` contain no full-state construction and no call into that maintenance API —
   the upload path only ever *recognizes* such an op (batching, payload encryption) when
   another client sends one. Practical consequence today: for accounts that only ever
   use heyta clients nothing is pruned, so history grows — a storage cost, not a data-loss
   risk. An upstream *Super Productivity* client pointed at this server **does** create
   boundaries, which is precisely why the version check can't be loosened to fit heyta's
   numbers: a `0.x` value would have to be compared against a cut meaningfully expressed in
   `18.x` space.
   ⚠️ **这半句在 2026-10-04 之前写的是"heyta 代码里这些 op 类型只是枚举成员、客户端根本没有这条路"** ——
   那是当时的读数，`packages/op-log` 之后落进了显式维护 API，所以缺的一半从"代码不存在"变成了"没人调用"。
   上面那段现在由 `server/tests/version-coupling.spec.ts` 机器核对（五条腿，每条自带阳性对照与注入臂），
   而不是靠这段散文自证。
3. something that **acts** on the gate. Right now its only consumer is the daily
   `Cleanup [checkpoint-gate]` log line (`sync/cleanup.ts`); no automatic cadence exists.

⚠️ Which is also why (2) can't be skipped: sending a version without a client-side
full-state path would push `safeAccounts` toward "all safe" while the property the gate
protects is still absent — the log would read safer than the software is. All three land
together, or a "supported versions" table stays what it is today: unreadable by the
software it describes.

## Maintenance

### Scripts

The server includes scripts for administrative tasks. These use the configured database.

```bash
# Delete a user account
npm run delete-user -- user@example.com

# Clear sync data (preserves account)
npm run clear-data -- user@example.com

# Clear ALL sync data (dangerous)
npm run clear-data -- --all
```

## API Details

The stable endpoint purposes and server invariants are documented in
[Server Architecture](./docs/architecture.md). Request and response shapes are
owned by the executable routes: sync wire shapes live in
[`packages/shared-schema/src/supersync-http-contract.ts`](../packages/shared-schema/src/supersync-http-contract.ts),
while authentication schemas live beside the routes in
[`src/api.ts`](./src/api.ts).

## Security Features

| Feature                          | Implementation                                                 |
| -------------------------------- | -------------------------------------------------------------- |
| **Authentication**               | Passkey or magic-link login issuing JWT bearer tokens          |
| **Enumeration Resistance**       | Neutral email-flow responses and dummy passkey options         |
| **Input Validation**             | Operation ID, entity ID, schema version validated              |
| **Rate Limiting**                | Route-specific authentication and per-user sync limits         |
| **Vector Clock Sanitization**    | Shared-schema limits; prune only after conflict detection      |
| **Entity Type Allowlist**        | Prevents injection of invalid entity types                     |
| **Request Deduplication**        | Five-minute process cache plus durable operation-ID uniqueness |
| **Whole-Account JWT Revocation** | Token versioning with a 30-second process-local auth cache     |

## Multi-Instance Deployment Considerations

The bundled Helm chart deliberately caps SuperSync at one replica. A custom
multi-instance deployment must address the following process-local state before
it can provide the same guarantees.

### Authentication Cache and Revocation

**Issue**: Successful JWT verification caches the account's verification and
token-version state for 30 seconds in each process. A token-version write
invalidates only the process performing that write.

**Impact**: After token replacement, passkey recovery, or account deletion, a
different replica can accept a previously cached JWT for at most the remaining
cache TTL. Token replacement and passkey recovery also force-close the
account's WebSocket connections, but only those held by the instance handling
the request — on other replicas a revoked device's socket keeps receiving op
notifications (metadata only, no op data) until its next reconnect attempt
fails.

**Solution for multi-instance**: Use shared invalidation or centralized
verification. Consistent per-account routing can reduce exposure, but is not a
general replacement for shared invalidation.

### Passkey Challenge Storage

**Issue**: WebAuthn challenges are stored in an in-memory Map, which doesn't work across instances.

**Symptom**: Passkey registration/login fails if the challenge generation request hits instance A but verification hits instance B.

**Solution for multi-instance**:

- Implement shared challenge storage
- Or use sticky sessions for the complete WebAuthn ceremony

**Current status**: A warning is logged at startup in production if in-memory storage is used.

### Snapshot Generation Locks

**Issue**: Concurrent snapshot generation prevention uses an in-memory Map.

**Symptom**: Same user may trigger duplicate snapshot computations across different instances.

**Impact**: Performance only (no data corruption) - snapshots are deterministic.

**Solution for multi-instance**:

- Implement Redis distributed lock (optional, only for performance)

### Request and Quota Coordination

**Issue**: Request-result deduplication, in-flight storage reconciles, and forced
storage-reconcile markers are process-local.

**Impact**: A retry routed to another instance can be recomputed, although
durable operation-ID uniqueness still prevents the same operation from being
inserted twice. A forced storage-counter reconcile signal does not survive a
process restart or move to another instance, so later exact reconciliation must
self-heal any drift.

### Single-Instance Deployment

For single-instance deployments, the cross-instance portions of these
limitations do not apply. Process restarts still clear in-memory coordination.

## Security Notes

- **Set JWT_SECRET** to a secure random value in production (min 32 characters).
- **If you deployed before env.example stopped shipping a placeholder, check your
  `.env` now.** Earlier versions shipped
  `JWT_SECRET=your-secure-jwt-secret-minimum-32-characters`, which is 32+ chars and
  so passed validation. If your `.env` still contains it, your token signing key is
  public: anyone can mint a token for any user. Replace it
  (`openssl rand -base64 32`) and restart. Rotating invalidates every issued token,
  so all users must log in again.
- **Treat email verification, login, and recovery links as credentials.** Their
  tokens are currently stored in plaintext. Expiry prevents use but is not a
  general automatic-deletion boundary: records are cleared when their flow
  consumes or explicitly rejects them, or when a later request overwrites them;
  an expired verification token can remain stored. See
  [Authentication Architecture](./docs/authentication.md#email-tokens-are-bearer-secrets).
- **Use HTTPS and WSS in production.** Every reverse-proxy logging setup must
  omit sensitive query values and token-bearing `Referer` headers from both
  access logs and request failure/error logs.
  Login and recovery pages must also emit `Referrer-Policy: no-referrer` so
  same-origin subrequests do not copy their credential-bearing URL. The
  [bundled Caddy configuration](./Caddyfile) replaces the complete logged query
  suffix, drops `Referer` from both Caddy log paths, and provides the response
  policy. The application error logger likewise replaces its complete query
  suffix. Custom setups must provide equivalent protection. See
  [Authentication Architecture](./docs/authentication.md) for why this is a
  full-access, 365-day credential.
- **Restrict CORS origins** in production.
- **Database backups** are recommended for production deployments.

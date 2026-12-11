# Staging 与 Production 数据库隔离

Staging 与 Production 是同一台宿主机上的两套独立 compose 栈。项目名、容器名、命名卷、网络名、宿主机映射端口、数据库名六类标识全部不重叠；`HEYTA_ENV` 与数据库名交叉命中时，服务在绑定端口或执行迁移之前拒绝启动。

## 拓扑

| 维度 | Production | Staging |
| --- | --- | --- |
| Compose 文件 | `server/docker-compose.yml` | `server/docker-compose.staging.yml` |
| Compose project | 默认取目录名 `server`（可用 `COMPOSE_PROJECT_NAME` 覆盖） | `heyta-staging` |
| 应用容器 | `supersync-server` | `heyta-staging-server` |
| Postgres 容器 | `supersync-postgres` | `heyta-staging-postgres` |
| 应用数据卷 | `supersync-data` | `heyta-staging-data` |
| Postgres 数据卷 | `postgres-data` | `heyta-staging-postgres-data` |
| 网络 | `super-sync-server_internal` | `heyta-staging-internal` |
| 宿主机端口 | `127.0.0.1:1900`；Caddy 发布 `80/443` | `127.0.0.1:1910`；不发布 `80/443` |
| 数据库名 | `supersync` | `heyta_staging` |
| `HEYTA_ENV` | `production` | `staging` |
| 对外入口 | `https://heyta.waytofuture.cn` | `https://staging.heyta.waytofuture.cn` |

Staging 容器内固定监听 `1900`，宿主机只绑回环 `1910`；TLS 与域名由宿主机边缘反代提供，示例见 `server/deploy/caddy/03-heyta-staging.caddy.example`。

独立验收栈使用 `server/docker-compose.test.yml`：project `heyta-test`、容器 `heyta-test-server` / `heyta-test-postgres`、网络 `heyta-test-internal`、端口 `127.0.0.1:1920`、数据库 `heyta_test`，Postgres 数据目录在 tmpfs 上。

## 环境模板

```sh
cd server

# Production
cp .env.production.example .env

# Staging
cp .env.staging.example .env.staging
```

两套模板的必填项各自独立，尤其是：

| 变量 | Production | Staging |
| --- | --- | --- |
| `HEYTA_ENV` | `production` | `staging` |
| `POSTGRES_DB` | `supersync` | `heyta_staging` |
| `POSTGRES_PASSWORD` | 生产独立口令 | 与生产不同的口令 |
| `JWT_SECRET` / `PASSWORD_PEPPER` | 生产独立值 | 与生产不同的值 |
| `SUPERSYNC_IMAGE` | `supersync:local` | `supersync:staging` |
| `PUBLIC_URL` / `CORS_ORIGINS` | 生产域名 | `staging.heyta.waytofuture.cn` |
| `SUPERSYNC_HOST_PORT` | `1900` | `1910` |

数据库名规则：

- `HEYTA_ENV=production`：数据库名不得包含 `staging` 或 `test`，且 `TEST_MODE` 不得为 `true`。
- `HEYTA_ENV=staging`：数据库名必须包含 `staging`，且不得是 `supersync` 或包含 `prod`。
- `HEYTA_ENV=test`：默认拒绝 `supersync` / 含 `prod` 的库；本地显式设置 `ALLOW_LOCAL_TEST_DB=1` 才放行。

## 启动 Staging

```sh
cd server
cp .env.staging.example .env.staging
# 填写 .env.staging 中的必填项

docker compose --env-file .env.staging -f docker-compose.staging.yml up -d
docker compose --env-file .env.staging -f docker-compose.staging.yml ps
docker compose --env-file .env.staging -f docker-compose.staging.yml logs -f supersync
```

停止或重建时始终带同一组 `--env-file` / `-f` 参数：

```sh
docker compose --env-file .env.staging -f docker-compose.staging.yml down
docker compose --env-file .env.staging -f docker-compose.staging.yml up -d --force-recreate
```

`down -v` 会删除 Staging 的命名卷与数据库数据，仅在明确丢弃 Staging 数据时使用。

Production 使用受支持的部署入口：

```sh
cd server
./scripts/deploy.sh --yes-production --confirm-db supersync
```

## 迁移

迁移入口是镜像内的 `sh scripts/migrate-deploy.sh`。脚本在动手之前读取 `HEYTA_ENV` 与 `DATABASE_URL`（或 `HEYTA_DB_NAME`），校验环境与数据库名不交叉污染：

- Production：数据库名必须存在且不包含 `staging` / `test`。
- Staging：数据库名必须包含 `staging`，且不得是 `supersync` / 包含 `prod`。

Staging compose 默认 `RUN_MIGRATIONS_ON_STARTUP=true`，容器启动时自动执行迁移。需要单独执行时：

```sh
cd server
docker compose --env-file .env.staging -f docker-compose.staging.yml \
  run --rm supersync sh scripts/migrate-deploy.sh
```

`migrate-deploy.sh` 不接收破坏性确认参数；它只做环境与库名校验。

## 危险脚本参数

`clear-data`、`delete-user` 与 `deploy.sh` 在执行写入或替换容器之前调用 `assertDestructiveDbAllowed` / `heyta_env_assert_destructive_allowed`。

| 目标 | 必需参数 |
| --- | --- |
| `HEYTA_ENV=production` | `--yes-production --confirm-db <dbName>` |
| `HEYTA_ENV=staging` | `--confirm-db <dbName>` |
| `development` / `test` 指向 staging 形状的库 | `--confirm-db <dbName>` |
| `development` / `test` 指向 production 形状的库 | 按 production 规则：`--yes-production --confirm-db <dbName>` |

`--confirm-db` 的值必须与解析出的数据库名逐字一致。示例：

```sh
# Production（库名 supersync）
pnpm clear-data -- --all --yes-production --confirm-db supersync
pnpm delete-user -- user@example.com --yes-production --confirm-db supersync

# Staging（库名 heyta_staging）
pnpm clear-data -- --all --confirm-db heyta_staging
pnpm delete-user -- user@example.com --confirm-db heyta_staging
```

## 隔离检查

```sh
node scripts/check-db-env-isolation.mjs --self-test
node scripts/check-db-env-isolation.mjs
```

检查项：三份 compose 的 `container_name`、命名卷（Docker 实际卷名）、网络名、宿主机映射端口、默认数据库名两两不相交，并确认危险脚本保留了环境护栏调用。

#!/bin/sh
# 危险脚本与迁移/部署脚本共用的环境护栏（POSIX sh）。
#
# 与 scripts/lib/env-safety.ts 保持同一套规则：
#   · 打印仅含 host:port/dbName 的摘要（不含用户名与密码）；
#   · production 拒绝 staging/test 库；staging 拒绝 supersync/prod 库；
#   · 破坏性动作在 production 需要 --yes-production + --confirm-db <dbName>，
#     在 staging 需要 --confirm-db <dbName>。
#
# 用法（source 后调用）：
#   . "$(dirname "$0")/lib/env-safety.sh"
#   heyta_env_safety_summary
#   heyta_env_assert_safe_target
#   heyta_env_assert_destructive_allowed "clear-data --all" "$@"

heyta_env_resolve() {
  if [ -n "${HEYTA_ENV:-}" ]; then
    case "$HEYTA_ENV" in
      development|test|staging|production) printf '%s\n' "$HEYTA_ENV" ;;
      *)
        echo "ERROR: Invalid HEYTA_ENV=\"$HEYTA_ENV\". Expected development, test, staging or production." >&2
        return 1
        ;;
    esac
    return 0
  fi
  if [ "${NODE_ENV:-}" = "test" ]; then
    printf '%s\n' "test"
    return 0
  fi
  if [ "${NODE_ENV:-}" = "production" ]; then
    printf '%s\n' "production"
    return 0
  fi
  printf '%s\n' "development"
}

# 输出 "host|port|dbName"；空 DATABASE_URL 输出 "||"，或使用 HEYTA_DB_NAME
# （供 compose 默认数据库名在 host 脚本里参与护栏判断）。
heyta_env_db_parts() {
  if [ -z "${DATABASE_URL:-}" ]; then
    if [ -n "${HEYTA_DB_NAME:-}" ]; then
      printf '%s' "||${HEYTA_DB_NAME}"
    else
      printf '%s' "||"
    fi
    return 0
  fi
  node -e '
try {
  const u = new URL(process.env.DATABASE_URL);
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") process.exit(1);
  const db = decodeURIComponent(u.pathname.replace(/^\/+/, ""));
  if (!db) process.exit(1);
  const port = u.port === "" ? 5432 : Number(u.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) process.exit(1);
  process.stdout.write(u.hostname + "|" + port + "|" + db);
} catch {
  process.exit(1);
}
' 2>/dev/null || {
    echo "ERROR: DATABASE_URL is not a valid PostgreSQL connection URL." >&2
    return 1
  }
}

heyta_env_safety_summary() {
  heyta_env_name="$(heyta_env_resolve)" || return 1
  heyta_env_identity="$(heyta_env_db_parts)" || return 1
  heyta_env_host="$(printf '%s' "$heyta_env_identity" | cut -d'|' -f1)"
  heyta_env_port="$(printf '%s' "$heyta_env_identity" | cut -d'|' -f2)"
  heyta_env_db="$(printf '%s' "$heyta_env_identity" | cut -d'|' -f3)"
  [ -n "$heyta_env_host" ] || heyta_env_host="(unset)"
  [ -n "$heyta_env_db" ] || heyta_env_db="(unset)"
  printf 'HEYTA_ENV=%s DB=%s:%s/%s\n' \
    "$heyta_env_name" "$heyta_env_host" "$heyta_env_port" "$heyta_env_db"
}

# 非破坏性动作（迁移、部署）只校验环境与库名不交叉污染。
heyta_env_assert_safe_target() {
  heyta_env_safety_summary || return 1
  heyta_env_name="$(heyta_env_resolve)" || return 1
  heyta_env_identity="$(heyta_env_db_parts)" || return 1
  heyta_env_db="$(printf '%s' "$heyta_env_identity" | cut -d'|' -f3)"
  heyta_env_lower="$(printf '%s' "$heyta_env_db" | tr '[:upper:]' '[:lower:]')"

  case "$heyta_env_name" in
    production)
      if [ -z "$heyta_env_db" ]; then
        echo "ERROR: production requires DATABASE_URL with an explicit database name." >&2
        return 1
      fi
      case "$heyta_env_lower" in
        *staging*|*test*)
          echo "ERROR: production is pointed at a staging/test database \"$heyta_env_db\"." >&2
          return 1
          ;;
      esac
      ;;
    staging)
      case "$heyta_env_lower" in
        ""|supersync|*prod*)
          echo "ERROR: staging must use a dedicated staging database (got \"$heyta_env_db\")." >&2
          return 1
          ;;
        *staging*) ;;
        *)
          echo "ERROR: staging database name must contain \"staging\" (got \"$heyta_env_db\")." >&2
          return 1
          ;;
      esac
      ;;
  esac
  return 0
}

# 破坏性动作：在环境判据之外，追加人工确认参数。
heyta_env_assert_destructive_allowed() {
  heyta_env_action="${1:-destructive action}"
  [ "$#" -gt 0 ] && shift

  heyta_env_yes_prod=false
  heyta_env_confirm=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --yes-production) heyta_env_yes_prod=true ;;
      --confirm-db)
        if [ "$#" -lt 2 ]; then
          echo "ERROR: --confirm-db requires a database name." >&2
          return 1
        fi
        heyta_env_confirm="$2"
        shift
        ;;
      --confirm-db=*) heyta_env_confirm="${1#--confirm-db=}" ;;
    esac
    shift
  done

  heyta_env_safety_summary || return 1
  heyta_env_name="$(heyta_env_resolve)" || return 1
  heyta_env_identity="$(heyta_env_db_parts)" || return 1
  heyta_env_db="$(printf '%s' "$heyta_env_identity" | cut -d'|' -f3)"
  heyta_env_lower="$(printf '%s' "$heyta_env_db" | tr '[:upper:]' '[:lower:]')"

  if [ -z "$heyta_env_db" ]; then
    echo "ERROR: Refusing $heyta_env_action: DATABASE_URL does not name a database." >&2
    return 1
  fi

  # 库名形状优先于 HEYTA_ENV：生产库落进 development/test 进程时同样要人工确认。
  case "$heyta_env_lower" in
    supersync|*prod*) heyta_env_effective="production" ;;
    *staging*) heyta_env_effective="staging" ;;
    *) heyta_env_effective="$heyta_env_name" ;;
  esac

  if [ "$heyta_env_effective" = "production" ]; then
    case "$heyta_env_lower" in
      *staging*|*test*)
        echo "ERROR: Refusing $heyta_env_action: database \"$heyta_env_db\" looks like a staging/test database." >&2
        return 1
        ;;
    esac
    if [ "$heyta_env_yes_prod" != "true" ]; then
      echo "ERROR: Refusing $heyta_env_action: production destructive actions require --yes-production." >&2
      return 1
    fi
    if [ "$heyta_env_confirm" != "$heyta_env_db" ]; then
      echo "ERROR: Refusing $heyta_env_action: production destructive actions require --confirm-db $heyta_env_db." >&2
      return 1
    fi
  elif [ "$heyta_env_effective" = "staging" ]; then
    if [ "$heyta_env_effective" != "$heyta_env_name" ] && [ "$heyta_env_name" = "production" ]; then
      echo "ERROR: Refusing $heyta_env_action: production is pointed at staging database \"$heyta_env_db\"." >&2
      return 1
    fi
    if [ "$heyta_env_confirm" != "$heyta_env_db" ]; then
      echo "ERROR: Refusing $heyta_env_action: staging destructive actions require --confirm-db $heyta_env_db." >&2
      return 1
    fi
  fi
  return 0
}

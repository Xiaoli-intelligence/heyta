-- 运营遥测、端/服务端异常监控、反馈分诊字段扩展与持久化管理审计日志（ADR-0095）
ALTER TABLE "feedbacks"
    ADD COLUMN "detail" TEXT,
    ADD COLUMN "app_version" TEXT,
    ADD COLUMN "platform" TEXT,
    ADD COLUMN "reply_note" TEXT,
    ADD COLUMN "updated_at" BIGINT NOT NULL DEFAULT 0;

CREATE TABLE "telemetry_events" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER,
    "session_id" TEXT,
    "event_name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'product',
    "platform" TEXT NOT NULL DEFAULT 'web',
    "app_version" TEXT,
    "route" TEXT,
    "props_json" JSONB,
    "client_occurred_at" BIGINT NOT NULL DEFAULT 0,
    "received_at" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "telemetry_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "telemetry_events_event_name_received_at_idx" ON "telemetry_events"("event_name", "received_at");
CREATE INDEX "telemetry_events_user_id_received_at_idx" ON "telemetry_events"("user_id", "received_at");
CREATE INDEX "telemetry_events_received_at_idx" ON "telemetry_events"("received_at");

CREATE TABLE "client_anomaly_events" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER,
    "kind" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'web',
    "app_version" TEXT,
    "route" TEXT,
    "selector" TEXT,
    "blocking_selector" TEXT,
    "message" TEXT NOT NULL,
    "error_code" TEXT,
    "meta_json" JSONB,
    "occurred_at" BIGINT NOT NULL DEFAULT 0,
    "received_at" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "client_anomaly_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "client_anomaly_events_kind_received_at_idx" ON "client_anomaly_events"("kind", "received_at");
CREATE INDEX "client_anomaly_events_route_kind_idx" ON "client_anomaly_events"("route", "kind");
CREATE INDEX "client_anomaly_events_received_at_idx" ON "client_anomaly_events"("received_at");

CREATE TABLE "server_anomaly_events" (
    "id" SERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "status_code" INTEGER NOT NULL DEFAULT 500,
    "error_code" TEXT,
    "message" TEXT NOT NULL,
    "user_id" INTEGER,
    "occurred_at" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "server_anomaly_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "server_anomaly_events_kind_occurred_at_idx" ON "server_anomaly_events"("kind", "occurred_at");
CREATE INDEX "server_anomaly_events_occurred_at_idx" ON "server_anomaly_events"("occurred_at");

CREATE TABLE "admin_audit_logs" (
    "id" SERIAL NOT NULL,
    "actor_user_id" INTEGER NOT NULL,
    "target_user_id" INTEGER,
    "action" TEXT NOT NULL,
    "resource" TEXT NOT NULL,
    "resource_id" TEXT,
    "reason" TEXT,
    "diff_json" JSONB,
    "created_at" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admin_audit_logs_action_created_at_idx" ON "admin_audit_logs"("action", "created_at");
CREATE INDEX "admin_audit_logs_actor_user_id_created_at_idx" ON "admin_audit_logs"("actor_user_id", "created_at");
CREATE INDEX "admin_audit_logs_created_at_idx" ON "admin_audit_logs"("created_at");

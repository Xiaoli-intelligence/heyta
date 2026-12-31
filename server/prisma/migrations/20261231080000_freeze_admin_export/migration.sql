SET LOCAL lock_timeout = '1s';
ALTER TABLE "export_tasks" ADD COLUMN "snapshot_csv" TEXT;

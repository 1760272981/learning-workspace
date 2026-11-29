-- Learning Workspace 项目事件增量迁移草稿（2026-11-26）
-- 未执行：本文件尚未在任何站点应用，也不代表已部署或已上线。
-- 适用范围：仅适用于 function_backend 使用 app schema、且已成功应用 block2 八表迁移的站点。
-- 执行前必须先备份目标站点数据库，并确认当前 schema、既有八表与迁移状态；未确认前不要执行。
-- function_backend 使用平台固定私有策略，create_database_migration 参数使用 accessPolicies: []。
-- 受限 DDL 子集：app schema、uuid/text/integer/timestamptz/jsonb、PRIMARY KEY/UNIQUE/NOT NULL。
-- 本文件只新增 app.lw_events；不含 FK、CHECK、默认值、索引、DML 或权限语句。

CREATE TABLE app.lw_events (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  project_id text NOT NULL,
  task_id text NOT NULL,
  run_id text NOT NULL,
  content_hash text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL,
  acceptance jsonb,
  UNIQUE (owner_id, project_id, task_id, run_id)
);

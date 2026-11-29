# 项目事件云验收说明（待用户本人执行）

> 状态：本说明对应 `review/qoder-workspace@73e5e3b` 的本地变更，仅新增迁移草稿与验收步骤。未执行迁移、未部署、未操作任何线上数据，也不表示功能已经上线或验收通过。
>
> 适用范围：已应用 `docs/block2-migration.sql` 八表、使用 `function_backend` 与 `app` schema 的站点。目标站点必须能够部署包含 `functions/database.ts` 和 `functions/routes.mjs` 的准确构建。

## 一、验收目标

在受控测试站点验证项目事件的完整云端闭环：

1. `app.lw_events` 与 `functions/database.ts` 的 `EventRow` 完全一致；
2. MCP 能向云端提交一条合成项目事件并取得 `event_id`；
3. `read_project_updates` 能按 `event_id` 及 `project + task_id + run_id` 读回同一事件；
4. 网页能按同一 `event_id` 展示对应内容；
5. 用户本人在网页记录验收，并留存可追溯证据。

## 二、四种证据不能互相替代

| 证据类型 | 可以证明 | 不能证明 |
|---|---|---|
| 脚本 stdio | 本地进程、MCP 工具注册与参数/返回链路可按当前配置运行 | 不能证明公网站点、云函数构建或云数据库已经更新 |
| 模拟云测试 | 客户端请求构造、模拟响应与错误语义符合预期 | 不能证明真实平台鉴权、部署、schema 或持久化成功 |
| Qoder 连接器 | 宿主连接器能够发现并调用 MCP 工具 | 不能单独证明请求到达公网云函数或写入真实 `app.lw_events` |
| 公网真实提交 | 在受控公开测试站点上，从真实 MCP 请求到云数据库读回、网页展示的端到端结果 | 不能替代其他证据来诊断本地、模拟或连接器层问题；必须单独保留 |

只有“公网真实提交”完成第 7 步的 MCP 读回与网页核对后，才能作为云端闭环验收依据。其余三种证据可以辅助定位，但不能互相替代，也不能据此声称已上线。

## 三、用户本人后续执行步骤

### 1. 记录当前公开站信息

- 记录当前公开站 URL。
- 记录该站当前部署提交、构建版本或平台部署标识。
- 如果平台没有暴露提交或构建版本，明确写“待确认”，不要猜测。
- 将以上信息作为验收前基线保存，便于区分迁移前与迁移后状态。

### 2. 备份并审查增量迁移

- 先备份目标站点数据库，并记录备份时间与备份位置。
- 审查 `docs/project-updates-migration.sql`，确认只新增 `app.lw_events`，没有外键、检查约束、默认值、索引、DML 或权限语句。
- 确认目标站点使用 `function_backend`，数据库 schema 为 `app`。
- 确认 `docs/block2-migration.sql` 的八表已经成功应用，且没有未解决的部分迁移状态。
- 确认创建迁移时 `accessPolicies` 传入 `[]`，由平台固定私有策略处理访问控制。
- 若任一前置条件不满足，停止执行并记录原因。

### 3. 在受控测试站点应用迁移并刷新 schema

- 只在受控测试站点应用 `docs/project-updates-migration.sql`，不要直接操作公开正式站。
- 应用后刷新或重新读取数据库 schema。
- 核对 `app.lw_events` 的列、类型、可空性和唯一约束，核对表见第四节。
- 记录迁移操作回执、请求 ID（如有）、应用时间和 schema 核对结果。

### 4. 部署准确构建并设置 `APP_ORIGIN`

- 部署一个明确包含 `functions/database.ts` 与 `functions/routes.mjs` 的准确构建；不要只部署前端或只改数据库。
- 记录部署提交、构建版本和平台部署回执。
- 将 `APP_ORIGIN` 设置为受控测试站点的准确 Origin（协议、主机和端口与公开访问 URL 一致），不要带入路径或末尾斜杠。
- 部署后确认公开站点健康检查可用，并记录请求 ID（如有）。

### 5. 用受控测试账号创建个人令牌

- 使用受控测试账号登录并创建个人令牌。
- 只记录令牌标签、创建时间和必要的回执，不记录、不截图、不归档令牌明文。
- 确认该账号仅用于本次验收，不与其他用户共享。

### 6. 通过 MCP 提交一条合成项目事件

- 将 MCP 配置指向受控测试站点的 API 地址，并使用第 5 步的个人令牌。
- 调用 `submit_project_update` 提交一条明确标记为验收用途的合成项目事件。
- 记录提交请求时间、请求 ID（如有）、MCP 返回状态以及返回的 `event_id`。
- 同时记录该事件的 `project`、`task_id`、`run_id`、`content_hash` 和关键内容，供后续读回核对。
- 如果返回 `pending` 或结果未知，不要自动重发；先按原身份执行第 7 步的对账读取。

### 7. 读回并在网页按同一 `event_id` 核对

分别执行以下读取，并保存结果：

1. 调用 `read_project_updates`，使用 `event_id` 精确读回；
2. 调用 `read_project_updates`，使用同一 `project + task_id + run_id` 组合读回；
3. 打开受控测试站点网页，按同一 `event_id` 找到对应项目事件；
4. 核对网页展示的事件 ID、项目、任务、轮次、内容和时间与 MCP 读回结果一致；
5. 保存 MCP 读回输出和网页截图，截图需包含同一 `event_id`。

### 8. 用户本人在网页记录验收

- 由用户本人在受控测试站点网页记录验收结果，不由代理代记。
- 验收记录至少包含：`event_id`、验收时间、验收结论、异常说明（如有）。
- 如果网页尚无验收记录入口，明确记录“网页验收入口待确认”，不要以 MCP 读回替代网页验收。

### 9. 清理测试数据与令牌

- 在截图和证据留存完成后，吊销第 5 步创建的个人令牌。
- 按受控测试站点的数据管理方式清理本次合成事件和关联测试数据。
- 记录清理结果；如果平台无法删除或删除失败，明确记录残留位置与原因。

### 10. 留存完整证据

至少归档以下材料：

- 当前公开站 URL、迁移前部署提交或构建版本；拿不到时写“待确认”；
- 数据库备份记录与增量迁移审查结论；
- 迁移应用回执、schema 刷新结果和请求 ID（如有）；
- 包含 `functions/database.ts`、`functions/routes.mjs` 的部署提交、构建版本和部署回执；
- `APP_ORIGIN` 设置值；
- 合成事件提交请求、MCP 返回、`event_id` 和请求 ID（如有）；
- 按 `event_id` 与按 `project + task_id + run_id` 的两次 MCP 读回结果；
- 网页按同一 `event_id` 展示内容的截图；
- 用户本人在网页记录的验收结果；
- 测试令牌吊销和测试数据清理结果。

## 四、`EventRow` 与 SQL 列核对表

核对基线：`functions/database.ts` 中的 `EventRow`（当前文件第 144—155 行）。

| `EventRow` 字段 | SQL 列 | SQL 类型 | 可空性 | 约束 |
|---|---|---|---|---|
| `id` | `id` | `uuid` | 否 | `PRIMARY KEY` |
| `owner_id` | `owner_id` | `uuid` | 否 | `NOT NULL` |
| `project_id` | `project_id` | `text` | 否 | `NOT NULL` |
| `task_id` | `task_id` | `text` | 否 | `NOT NULL` |
| `run_id` | `run_id` | `text` | 否 | `NOT NULL` |
| `content_hash` | `content_hash` | `text` | 否 | `NOT NULL` |
| `payload` | `payload` | `jsonb` | 否 | `NOT NULL` |
| `created_at` | `created_at` | `timestamptz` | 否 | `NOT NULL` |
| `received_at` | `received_at` | `timestamptz` | 否 | `NOT NULL` |
| `acceptance` | `acceptance` | `jsonb` | 是 | 可空，无默认值 |

组合唯一约束：`UNIQUE (owner_id, project_id, task_id, run_id)`。

## 五、验收结论填写模板

| 项目 | 填写内容 |
|---|---|
| 受控测试站点 URL | 待填写 |
| 迁移前部署提交/构建版本 | 待填写；拿不到写“待确认” |
| 迁移后部署提交/构建版本 | 待填写 |
| `APP_ORIGIN` | 待填写 |
| 迁移请求 ID/回执 | 待填写；无则写“无” |
| 合成事件 `event_id` | 待填写 |
| `project / task_id / run_id` | 待填写 |
| MCP 按 `event_id` 读回 | 待填写 |
| MCP 按三元组读回 | 待填写 |
| 网页同 ID 核对 | 待填写 |
| 用户网页验收结论 | 待用户本人填写 |
| 清理结果 | 待填写 |
| 证据归档位置 | 待填写 |

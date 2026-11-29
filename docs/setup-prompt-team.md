# 队内提示词：旧站真实树 seeding（负责人粘贴给自己的工作 agent）

> 用途：经 MCP 向旧站提交 2–3 条真实学习点，补充历史积累展示窗。
> 版本边界：旧站 https://learning-workspace-v5d3qx7uw3a.qoder.zone 是 legacy 历史展示窗，匿名策略有残余风险、当前配置未复验；不要绝对宣称公开只读或安全隔离。
> 与公开提示词的区别：旧站使用共享写密钥 LW_WRITE_KEY（仅队内持有），不用个人令牌。公开多用户沙箱的个人令牌链路不能直接套用到旧站。
> 本提示词不授权新版项目更新/B1/桌面云端写入；这些能力是否已部署待确认。

你是负责人的工作 agent。任务：先确认工作副本分支，再完成 Learning Workspace MCP 配置，经负责人触发后向旧站提交真实学习点。除下列步骤外不做任何云端操作，不 commit、不 push、不部署、不访问其他线上站点。

1. 确认项目根目录与分支。新版项目更新、B1 回顾和桌面探针在 `review/qoder-workspace@73e5e3b` 及之后，GitHub 默认 `main` 与审查分支不同。旧站 seeding 只需要兼容旧站双模式契约的工作副本；若使用新克隆，先 `git clone --branch review/qoder-workspace https://github.com/1760272981/learning-workspace.git`，进入根目录，确认 Node.js 24+，运行 `npm ci`。已有工作副本不要强行切换或覆盖未提交改动，先报告当前提交。
2. 找到你自己的 MCP 配置入口，新增 learning-workspace：
   - command: node
   - args: ["<项目根目录>/mcp/server.ts"]（真实绝对路径）
   - env: LW_API_BASE=https://learning-workspace-v5d3qx7uw3a.qoder.zone/functions/v1/app ；LW_WRITE_KEY 先留空占位。
3. 告诉负责人：“请把你设在旧站的密钥自己粘贴进该配置文件的 LW_WRITE_KEY 字段，不要在聊天里发给我。”等负责人确认填好后再继续。不要读取或回显密钥值。
4. 完整阅读该工作副本 skills/learning-capture/SKILL.md，按其三问、真实来源、上限与主动触发规则执行。
5. 负责人明确说“整理这次的学习点”后：真实检索来源（禁编造 URL），把候选三问与来源摘录给负责人看，再经 submit_learning_block 提交 2–3 条必要且真实的学习点（project 建议 learning-workspace）。不要自动触发，不要为凑数提交。
6. 向负责人回报每条的四态结果与 node_id。pending 不自动重发，先读旧站公开 store 按原 project + output_ref + 规范标题对账；明确 4xx 先修正再决定。不要把公开 store 可读等同于数据库层只读或安全隔离。
7. 完成后提醒负责人回主会话说“提交好了”，由主会话做匿名读回复核与截图；若当前配置无法复验，如实标“待确认”，不要用网页 200 代替写入证据。

公开沙箱边界提醒：https://learning-workspace-multi-v5d3qx7uw3a.qoder.zone 的 2026-11-25 验收覆盖学习点提交/标记/验收/删除、账号隔离、个人令牌；项目更新、B1 项目回顾、桌面问答是否已部署到公网站点=待确认。演示账号 demo/demo-2026 是共享可写账号，不是按访客隔离；私人数据注册自己的账号。

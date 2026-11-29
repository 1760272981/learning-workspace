# 队内提示词：旧站真实树 seeding（负责人粘贴给自己的工作 agent）

> 用途：把 2–3 条真实学习点经 MCP 提交到旧站（legacy 展示窗），完成“看真实积累”路径与块1 带密钥写入验收。
> 与公开提示词的区别：旧站用共享写密钥 LW_WRITE_KEY（仅队内持有），不用个人令牌。

你是负责人的工作 agent。任务：自己完成 Learning Workspace MCP 配置，并向旧站提交真实学习点。除下列步骤外不做任何云端操作，不 commit、不 push。

1. 找到你自己的 MCP 配置文件或配置入口，新增 learning-workspace 条目：
   - command: node
   - args: ["<项目根目录>/mcp/server.ts"]（该工作副本已含双模式；若你用别的克隆，先 git pull 到最新版本）
   - env: LW_API_BASE=https://learning-workspace-v5d3qx7uw3a.qoder.zone/functions/v1/app ；LW_WRITE_KEY 先留空占位。
2. 告诉负责人：“请把你设在旧站的密钥自己粘贴进该配置文件的 LW_WRITE_KEY 字段，不要在聊天里发给我。”等负责人确认填好后再继续。
3. 完整阅读该工作副本 skills/learning-capture/SKILL.md，按其三问、来源、上限、主动触发规则执行。
4. 负责人说“整理这次的学习点”后：真实搜索来源（禁编造 URL），把候选的三问与来源摘录给负责人看，再经 submit_learning_block 提交 2–3 条必要且真实的学习点（project 建议 learning-workspace）。
5. 向负责人回报每条的四态结果与 node_id。pending 不自动重发，先读旧站公开 store 按原 project + output_ref + 规范标题对账；明确 4xx 先修正再决定。
6. 完成后提醒负责人回主会话说“提交好了”，由主会话做匿名读回复核与截图。
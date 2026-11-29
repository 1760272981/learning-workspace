# Learning Workspace

给“用 AI 做项目的大学生”的独立学习层：把每次 AI 产出用「判断、证据、验收动作」拆成必要的知识，长成一棵可标记、可回顾、可验收的知识树。

## 先分清四个入口

| 入口 | 能看什么 | 版本与证据边界 |
|---|---|---|
| [公开多用户沙箱](https://learning-workspace-multi-v5d3qx7uw3a.qoder.zone) | 免登录入口页；注册或登录后的学习树 | 2026-11-25 已真实验收学习点提交/标记/验收/删除、账号隔离、个人令牌。项目更新、B1 项目回顾、桌面问答是否已部署到该站点：**待确认**，不要把下述审查分支能力当成公开站已上线。 |
| [公开 GitHub 仓库](https://github.com/1760272981/learning-workspace) | 源码与安装说明 | 默认分支 `main` 与审查分支 `review/qoder-workspace` **不同**。`main` 是基础学习树/沙箱链路；新版项目回顾、B1 页面和桌面探针在 `review/qoder-workspace@73e5e3b` 及之后。仓库实际分支内容以克隆到的提交为准，本文不据此虚构任何部署版本。 |
| [旧站](https://learning-workspace-v5d3qx7uw3a.qoder.zone) | 历史真实积累展示窗 | 历史上采用 legacy 匿名策略，有残余风险，当前配置未复验；**不要绝对宣称公开只读或安全隔离**，也不要把它的历史积累当作新版功能验收。 |
| 本地审查分支 + Qoder Desktop | 项目更新页、B1 果子问答、桌面联调探针 | 在 `review/qoder-workspace@73e5e3b` 及之后的本地环境复现；不是公开网站能力。桌面首次自动创建、实际模型、授权次数、公网部署均需独立证据，详见下文。 |

公开沙箱演示账号 `demo` / `demo-2026` 是**共享可写账号**，不是按访客隔离。请不要删除或覆盖别人的演示内容；涉及私人数据请注册自己的账号。入口页链接与演示凭据统一维护在 `src/content/links.ts`。

## 评委推荐路径：公开沙箱学习树闭环

1. 打开[公开多用户沙箱](https://learning-workspace-multi-v5d3qx7uw3a.qoder.zone)，看免登录入口页。
2. 用演示账号 `demo` / `demo-2026` 登录，或注册自己的账号。
3. 点「记录一条知识」，填写标题、三问和至少一条真实来源，提交入树。
4. 刷新确认仍在；点开叶子看三问与来源，标记「我理解了 / 暂时跳过」，保存一条真实验收。
5. 删除自己刚建的测试点。若绑定自己的 agent，在「我的令牌」创建个人令牌，由本人粘贴进 agent 配置；不要在聊天或仓库里传播令牌。

这条路径对应 2026-11-25 的 25 项真实请求验收，**不能替新版项目更新、B1 回顾或桌面问答背书**。网页返回 200 也不等于新版功能已部署或通过。

## 本地快速开始（普通安装）

需要 **Node.js 24 或更高版本**。先检出要复现的分支：

```bash
git clone --branch review/qoder-workspace https://github.com/1760272981/learning-workspace.git
cd learning-workspace
npm ci
npm run local
```

已有克隆不要直接沿用旧的 `main`：先 `git fetch`，再 `git switch review/qoder-workspace`。浏览器打开 <http://127.0.0.1:8787>。Windows 也可用仓库根目录的 `双击启动.bat`，Mac/Linux 可用 `双击启动.command`；Mac 若提示无法执行，先运行 `chmod +x 双击启动.command`。

- 默认使用 `local-data/lw-local-db.json`，**默认空库，不自动灌入演示数据**；首次看到空树是正常起点。
- 页面显示“本地模式 · 无需登录”；普通本地模式不需要账号、密码或令牌。
- 数据文件、锁目录和构建产物不会进 Git；停止服务不会丢数据，请自行备份 JSON 文件。
- 网页端口由 `LOCAL_PORT` 控制，默认 `8787`。`LW_NO_OPEN=1` 可禁止自动打开浏览器。
- MCP 是 **stdio，没有端口**。网页与 MCP 必须设置相同的 `LW_LOCAL_DATA_FILE` **绝对路径**，才能共用同一份 JSON 数据；它们共用的不是端口。

## 可选审查体验：独立演示库复现 B1

仅适用于包含本轮配套脚本的 `review/qoder-workspace` 后续提交。**公开 `73e5e3b` 还没有 `demo:b1` / `check:local`。** 只有当前检出的 `package.json` 中包含这两个脚本时才能执行。**必须使用独立演示库，绝不碰默认 `local-data/lw-local-db.json`。** 演示脚本会拒绝默认真实库。

以下为 Windows PowerShell 可复制命令（先运行上面的 `npm ci`）：

```powershell
# 终端 A：设置演示库并启动网页
$env:LW_LOCAL_DATA_FILE = Join-Path (Get-Location) 'local-data\lw-b1-demo.json'
npm run local
```

保持终端 A 运行。另开终端，进入同一仓库根目录，使用**完全相同的绝对路径**：

```powershell
# 终端 B：准备 B1 演示数据
$env:LW_LOCAL_DATA_FILE = Join-Path (Get-Location) 'local-data\lw-b1-demo.json'
npm run demo:b1 -- "$env:LW_LOCAL_DATA_FILE"

# 终端 C：启动探针，供 check:local 核对第三份进程视图
$env:LW_LOCAL_DATA_FILE = Join-Path (Get-Location) 'local-data\lw-b1-demo.json'
node plugins/workspace-host-probe/server.mjs
```

再回到终端 B 运行 `npm run check:local`。三者会按绝对 `data_file` 对账；端口仍是网页 `8787`、探针 `8791`，MCP stdio 无端口。

macOS/Linux 对应写法：

```bash
# 终端 A
export LW_LOCAL_DATA_FILE="$PWD/local-data/lw-b1-demo.json"
npm run local

# 终端 B（先 cd 到同一仓库根目录）
export LW_LOCAL_DATA_FILE="$PWD/local-data/lw-b1-demo.json"
npm run demo:b1 -- "$LW_LOCAL_DATA_FILE"

# 终端 C：启动探针，供 check:local 核对第三份进程视图
export LW_LOCAL_DATA_FILE="$PWD/local-data/lw-b1-demo.json"
node plugins/workspace-host-probe/server.mjs
```

再回到终端 B 运行 `npm run check:local`。三者会按绝对 `data_file` 对账；端口仍是网页 `8787`、探针 `8791`，MCP stdio 无端口。

然后在网页进入「项目更新」，按事件 ID **`c71fc2a8-70bb-8a74-b447-7d4429121f72`** 找到果子，核对标题 **「一条成功回执，只证明它实际走过的那条路」**。这里验证的是本地 B1 记录与页面读回，不证明公网站点已部署，也不证明 Qoder 桌面已通过。

B1 来源可核对 `evidence/project-update-b1-fix.json` 与 [交接记录中的 2026-11-26 B1 提交/读回段落](docs/handover.md#7-比赛硬信息)。该证据明确：当时为脚本直连 MCP stdio，不是 Qoder 连接器实连，云端路径仍未验证。

## 可选审查体验：Qoder 桌面联调

`review/qoder-workspace@73e5e3b` 已有从真实 B1 果子进入 iframe 的问答路线；桌面探针用于连通性测试，不替代公开沙箱。普通浏览器网页、桌面探针和 MCP 通过相同的 `LW_LOCAL_DATA_FILE` 共用 JSON 数据，**不是共用同一个端口**。

1. 检出审查分支并运行 `npm ci`（Node.js 24+）。普通浏览器用 `npm run local` 打开 `http://127.0.0.1:8787`；若做 B1 体验，沿用上面的独立演示库环境。
2. 另开终端运行 `node plugins/workspace-host-probe/server.mjs`，保持进程运行。探针 MCP 默认地址为 **`http://127.0.0.1:8791/mcp`**，由 `WORKSPACE_PROBE_PORT` 控制；它使用 Streamable HTTP，不是 stdio MCP。启动终端不要设置账号凭证，并确保 `LW_LOCAL_DATA_FILE` 指向同一演示库。
3. 自定义端口时：`LOCAL_PORT` 改网页端口，`WORKSPACE_PROBE_PORT` 改探针端口，插件 MCP 配置中的 `url` 必须同步改为 `http://127.0.0.1:<探针端口>/mcp`；若 iframe 使用独立静态预览，还要同步 `LW_WORKSPACE_WEB_ORIGIN`。不要误把网页端口填成 MCP stdio 配置。
4. 若未安装插件，从审查分支当前提交打包：`git archive --format=zip --output=../workspace-host-probe.zip HEAD:plugins/workspace-host-probe`。在 Qoder 中本地导入 ZIP 并启用，从左侧「更多 → Learning Workspace 桌面联调」打开，不要依赖旧聊天卡片。
5. 看到「宿主已连接」后，进入页面指定的 B1 果子再提问；合成探针的首问/追问只验证宿主连通性，**合成两轮通过不等于 B1 真机通过**。记录会话 ID、实际回答、授权提示和写回位置；不要以发送确认、服务端日志或模型自报代替写回证据。

### 桌面证据边界与失败处理

- 已有历史专用会话的六问六答、超时后重开仍续聊的证据；它**不代表新版首次自动创建专用会话已通过**。
- 首次自动创建是否成功、实际执行模型、授权次数、B1 真机问答结果及任何公网部署：**待确认**。没有运行证据时实际模型写“未知”。
- 失败后先点页面「核对桌面状态」，区分：**未确认创建**、**已保存未确认投递**、**等待写回**。
- 只能按页面明确确认的状态恢复；结果无法确认时保持 pending，**绝不自动重发**。不要上传本地库、会话日志或探针凭据。

## 配置 MCP 与 Skill

完整安装提示词只有一份：**[public/setup-prompt.txt](public/setup-prompt.txt)**。沙箱入口页会读取并展示同一文件。让 agent 先完整阅读该文件，再按它配置和验证，不要另抄一份。

普通本地 MCP 使用 stdio，无端口。配置结构示例中的路径必须换成本机真实绝对路径：

```json
{
  "mcpServers": {
    "learning-workspace": {
      "command": "node",
      "args": ["/绝对路径/learning-workspace/mcp/server.ts"]
    }
  }
}
```

本地模式**不要设置** `LW_API_BASE`、`LW_USER_TOKEN`、`LW_WRITE_KEY`。自定义数据路径时，网页与 MCP 必须设置相同的 `LW_LOCAL_DATA_FILE`。Skill 位于 `skills/learning-capture/SKILL.md`，让 agent 完整阅读后再用；只有用户主动说“整理学习点”时才提交。

云端写入双模式（二选一，都配时个人令牌优先）：公开多用户沙箱用 `LW_API_BASE` + `LW_USER_TOKEN`（Bearer 个人令牌）；旧站 legacy 机制用 `LW_API_BASE` + `LW_WRITE_KEY`（共享写密钥头）。个人令牌或旧站密钥是否适用于新版项目更新工具，须以对应部署版本的验收为准；目前新版云端部署**待确认**。密钥与令牌真值只放在使用者自己的 agent 环境变量里，不进仓库与聊天。

环境变量占位见 `.env.example`。Node 不会自动读取 `.env`，需要由启动 MCP/本地服务的工具把变量传入进程。

## 验证是否真的接通

普通本地学习树：网页添加一条真实学习点并刷新；让 agent 经 MCP 提交另一条并刷新确认；标记理解、保存验收、删除测试点；重启 `npm run local` 后确认未删除的数据仍在。

超时、5xx 或响应无法确认时结果是 **pending**，不要自动重发；先读取并按原 `project + output_ref + 规范标题` 对账。明确 4xx 才是 **failed**。重复键、服务器 `received_at` 盖章和上限由程序统一处理。桌面失败另按上一节的状态恢复流程处理。

## 边界与已知限制

- 普通本地壳是纯本地、单用户；没有云同步、多本地账号、邮箱验证、找回密码或 OAuth。公开多用户沙箱是另一条已部署路径。
- 数据在一个 JSON 文件中，请自行备份；文件写入采用临时文件加原子替换。
- 每个产出版本最多 2 条，每个项目每天最多 3 条新推荐；单次请求上限 32KB。
- 本地服务只监听 `127.0.0.1`，写请求只接受 localhost / 127.0.0.1 同端口 Origin；认证路由在本地不存在。
- 本机没有 Deno，因此未做 Deno 类型检查；`npm run build` 不等于平台函数入口检查。
- 文件锁用于避免两个进程同时写坏 JSON；进程被强制杀死可能留下锁目录，需要确认没有写入进程后手动清理。
- 教学 Agent 按 2026-11-25 决策挪赛后；不得把现有知识树、项目回顾或桌面问答写成完整教学 Agent 已交付。

## 目录地图

- `shared/model.ts`：提交校验、上限和幂等规则的单一来源。
- `functions/`：业务 handler 与数据库接口；`functions/model.ts` 只能由同步脚本生成。
- `scripts/db-core.mjs`：内存库与文件库共用的查询核心。
- `scripts/file-db.mjs`：JSON 文件持久化与原子写。
- `scripts/local-server.mjs`：本地网页、静态资源和业务路由。
- `mcp/`：stdio MCP；本地直调同一 handler，云端使用个人 Bearer 令牌或旧站 legacy 写密钥。
- `plugins/workspace-host-probe/`：桌面宿主探针（HTTP MCP）与 B1 iframe 路线。
- `public/repo-wiki-b1.html`：B1 证据回顾页。
- `src/`：React 树界面、项目更新、登录/本地模式与未登录入口页。
- `public/setup-prompt.txt`：唯一安装提示词来源。
- `skills/`：学习点、项目收尾与桌面解释规则。
- `docs/`：任务书、交接、实施报告、验收记录和云端清单。

## 开发与测试

```bash
npm run sync:functions-model
npm run build
npm run test:mcp
npm run eval:12
npm run test:functions
npm run test:cloud
```

审查分支的本机检查使用 `npm run check:local`；项目更新与 B1 脚本以当前 `review/qoder-workspace` 的 `package.json` 为准。自动化测试使用临时文件库，不碰真实本地数据，也不连接云端。历史测试通过不等于桌面或公网部署通过；日期、版本与未验证项见 [验收总表](docs/acceptance-summary.md)。

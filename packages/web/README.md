# Antumi Web 客户端

把 Antumi 的**真实渲染层**（`packages/desktop/src/renderer`）作为浏览器应用运行，配一个同机网关。
目标是浏览器可用、并可打包成飞牛 fpk（静态 + 端口 + `/health`）。

## 组成

| 文件 | 作用 |
|---|---|
| `gateway.mjs` | Node 网关：静态托管 `dist/`、把 `/rpc` 的 WebSocket **透明反代**到 `127.0.0.1:<core 端口>` 并注入 core token、`/health`。监听 `0.0.0.0`。 |
| `src/shim.ts` | `window.antumi` 浏览器垫片：`getCoreEndpoint` 用 token（`?token=` 或 localStorage）；其余 Electron 能力（对话框/更新/壁纸/角标）为 no-op。 |
| `src/protocol-shim.ts` | Web 构建的 `@antumi/protocol`：除 `coreUrl` 外全部复用真实包；`coreUrl` 改指同源 `/rpc`。 |
| `src/entry.tsx` | 先装垫片；没有 token 时给一个极简输入框；有 token 后动态加载真实 `main.tsx`。 |
| `../desktop/web.vite.config.ts` | 以 `packages/web` 为根、复用真实渲染层与 React 插件的 Vite 构建配置。 |

## 构建

```bash
cd packages/web
node ../desktop/node_modules/vite/bin/vite.js build --config ../desktop/web.vite.config.ts
# 或 pnpm --filter @antumi/web build
# 产物：packages/web/dist/（已 gitignore）
```

## 运行

前提：Antumi core 在跑（daemon + core）；网关会读 `<ANTUMI_HOME>/core.json` 的端口与 token。

```bash
ANTUMI_HOME=~/.antumi WEB_PORT=4780 node packages/web/gateway.mjs
# 浏览器打开 http://<主机>:4780/?token=<core.json 的 token>
# 或打开 http://<主机>:4780/ 后粘贴 token
```

- 浏览器只与网关通信；core 仍只绑 `127.0.0.1` 且 token 不下发到前端（由网关在反代时注入）。
- 网关每次升级连接都重读 core.json，core 重启换端口/token 后自动跟随。

## 已知差异（相对 Electron）

浏览器里没有 Electron 主进程能力：文件选择/保存对话框、内置浏览器面板、原生终端、自动更新、壁纸、角标、语音安装等会经 `window.antumi` 垫片降级为 no-op；聊天、会话、智能体、任务、设置、内置下载等走 core RPC 的功能可用。

## fpk 准备

网关已监听 `0.0.0.0` 并提供 `/health`、托管静态前端，符合飞牛 Web 应用的运行模型：只需在 `cmd/main` 里启动 `node gateway.mjs`（前置起 daemon+core），即可作为 fpk 服务。

## 验收（本轮）

用 `out/backend` 起 headless daemon+core，网关托管 `dist`，浏览器打开真实界面：
Overview / Routines / Agents / Tasks / Chats / Settings 全部渲染；**Settings → External agents → 可下载安装** 显示 11 个 Agent 与私有目录路径。

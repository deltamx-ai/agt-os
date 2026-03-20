# Agt-OS: 桌面级全能 Agent 操作系统设计方案

## 1. 项目愿景
Agt-OS 旨在打造一个高颜值、可扩展、具备深度逻辑控制力的桌面 Agent 平台。它不仅是一个聊天窗口，而是一个可以随着插件注入不断进化能力的 AI 操作系统。

---

## 2. 核心架构 (Core Architecture)

### 2.1 技术栈 (Tech Stack)
- **壳体**: Electron + electron-vite (提供原生系统能力)
- **逻辑引擎**: LangGraph.js (状态机控制流，支持复杂循环任务)
- **UI 框架**: React + CSS Variables (原子化主题系统)
- **数据持久化**: SQLite + Drizzle ORM (本地存储配置与历史)

### 2.2 目录逻辑
- **`src/main/`**: 负责数据库 I/O、插件目录监控 (`fs.watch`)、安全沙箱管理、LangGraph 运行、Provider 管理。
- **`src/renderer/`**: 负责流式渲染、主题实时切换、设置管理。
- **`src/preload/`**: 桥接主进程与渲染进程，暴露受控的系统 API。
- **`src/shared/`**: 存放 Drizzle Schema 等跨进程共享代码。

---

## 3. 深度功能设计

### 3.1 动态插件系统 (Hot-swappable Plugins)
- **自动发现**: 主进程实时监听 `{userData}/plugins` 目录。
- **无感重载**: 采用异步 `import()` 技术，新插件放入即生效，无需重启应用。
- **开放接口**: 插件通过定义 `manifest.ts` 自动向 Agent 注册工具（Tools）。

### 3.2 视觉与主题系统 (Theming)
- **原子化设计**: 全局样式基于 CSS 变量驱动。
- **Theme 46 集成**: 预置开源 Theme 46 视觉规范，支持一键切换色彩矩阵（如活力橙、经典灰）与字体人格。
- **动态加载**: 支持数据库持久化保存用户的主题配置。

### 3.3 PI (Plan-Implement) 闭环逻辑
- **Search**: 模糊搜索代码路径，确定影响范围。
- **Read**: 深度读取文件内容，提供推理上下文。
- **Edit**: 基于正则或 Diff 块精准改写文件。
- **Error → Rollback**: 当工具执行失败时，回滚到上一步状态。
- **maxIterations**: 设定最大循环次数（默认 10），防止死循环。
- **AbortController**: 用户可随时通过 UI 取消正在运行的 Agent。

### 3.4 多 Provider 路由
- 支持 Anthropic, OpenAI, Google Gemini 等多个供应商。
- **动态切换**: UI 层可实时切换模型，后端动态初始化实例。
- **API Key 安全存储**: 使用 Electron safeStorage 加密存储，不经过 IPC 传递给渲染进程。

---

## 4. 数据库设计 (Database Schema)

| 表名 | 说明 | 核心字段 |
| :--- | :--- | :--- |
| `sessions` | 对话会话管理 | id, title, createdAt |
| `messages` | 聊天记录与工具调用 | id, sessionId, role, content, toolCalls |
| `themes` | 视觉预设配置 | id, name, tokens(JSON), isDark |
| `trace_logs` | Agent 思考轨迹审计 | id, sessionId, step, toolName, content, status, errorMessage, tokenUsage(JSON), latency |
| `providers` | 供应商配置（**不含 apiKey**） | id, name, providerType, baseUrl, model, isActive |
| `tool_permissions`| 插件权限控制 | id, toolName, allowedPath, requiresApproval |

> **注**: API Key 使用 Electron `safeStorage.encryptString()` 加密后存储于 `{userData}/provider-keys.json`，不存入数据库。Linux 无 keyring 时 fallback 明文并显示警告。

---

## 5. 交互流程 (Data Flow)

### 5.1 基本流程
1. **用户输入** → **React UI** → **IPC (`agent:send`)** → **Main Process**。
2. **Main** 启动 **LangGraph**，根据 active provider 初始化模型。
3. **LangGraph** 节点循环：`agent` → (有 tool_call?) → `tools` → `agent` (循环) → `END`。
4. **Renderer** 通过 `electron.on` 监听实时更新。

### 5.2 流式 IPC 细节
- **Token 推送**: `mainWindow.webContents.send('agent:token', text)` — 逐 token 推送给渲染进程。
- **工具事件**: `agent:tool-start` / `agent:tool-end` — 通知 UI 工具调用进度。
- **完成/错误**: `agent:done` / `agent:error` — 通知最终状态。
- **取消**: 渲染进程发送 `agent:abort` → 主进程调用 `AbortController.abort()` 终止 LangGraph 流。

### 5.3 递归限制
- `recursionLimit: 10` 防止 Agent 工具调用死循环。

---

## 6. 安全设计

### 6.1 API Key 保护
- API Key 使用 Electron `safeStorage` 加密后存本地文件，不存 SQLite。
- Key 永远不通过 IPC 传给 renderer 进程。
- Linux 无 keyring 环境 fallback 明文存储 + 控制台警告。

### 6.2 插件沙箱（规划中）
- 插件执行环境隔离，限制文件系统访问范围。
- `tool_permissions` 表控制每个工具的可访问路径和审批要求。

### 6.3 渲染进程隔离
- `contextIsolation: true` + `nodeIntegration: false`。
- 通过 preload 脚本暴露最小化 IPC API。

---

## 7. 开发 Roadmap
- [x] 初始化 Electron + React 标准底座。
- [x] 实现支持 TS 热插拔的 `PluginLoader`。
- [x] 完成 Drizzle ORM 核心 Schema 落地（6 张表）。
- [x] Provider 管理 + safeStorage 加密存储。
- [x] LangGraph Agent 核心链路（流式输出 + 工具调用 + 取消）。
- [x] Chat UI（会话管理、流式渲染、Provider 配置）。
- [x] 流式 IPC 串联（token 推送、abort、session CRUD）。
- [ ] 开发 Theme 46 完整配置面板。
- [ ] 插件沙箱隔离机制。
- [ ] 多 Provider 路由切换 UI。

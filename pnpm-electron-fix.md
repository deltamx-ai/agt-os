# pnpm v10 + Electron 启动问题修复记录

## 问题现象

`pnpm dev` 启动 Electron 应用时连续报错，无法运行。

## 根因分析

**pnpm v10+ 默认禁止依赖包执行 build scripts（postinstall 等）**，导致一系列连锁故障：

1. `electron` 的 postinstall 未执行 → Electron 二进制未下载
2. `better-sqlite3` 的 native addon 未编译 → `.node` 文件缺失

此外，项目 `package.json` 设置了 `"type": "module"`，与 electron-vite 的默认构建输出存在兼容性问题。

## 报错链路

```
Error: Electron uninstall
  ↓ (手动安装 electron 后)
ReferenceError: __dirname is not defined in ES module scope
  ↓ (改为 CJS 输出后)
Error: Electron failed to install correctly
  ↓ (添加 external 配置后)
Error: Could not locate the bindings file → better_sqlite3.node
  ↓ (electron-rebuild 后)
启动成功
```

## 修复步骤

### 1. 允许 pnpm 执行 build scripts

`package.json` 添加：

```json
"pnpm": {
  "onlyBuiltDependencies": ["electron", "better-sqlite3", "@electron/rebuild"]
}
```

然后重新安装：

```bash
pnpm install
```

### 2. 针对 Electron 编译 native addon

```bash
pnpm add -D @electron/rebuild
npx electron-rebuild -m .
```

### 3. 修复 ESM 下 `__dirname` 不可用

`package.json` 中 `"type": "module"` 导致构建产物 `.js` 被 Node.js 当作 ESM 执行，而 `__dirname` 仅在 CJS 中可用。

`electron.vite.config.ts` 中 main 和 preload 的 rollupOptions 添加 CJS 输出：

```ts
output: {
  format: 'cjs',
  entryFileNames: '[name].cjs'
}
```

同步修改 `package.json` 入口：

```json
"main": "./out/main/index.cjs"
```

以及 `src/main/index.ts` 中 preload 路径：

```ts
preload: join(__dirname, '../preload/index.cjs')
```

### 4. 确保 `electron` 和 native addon 不被打包

`externalizeDepsPlugin()` 只读取 `dependencies`，而 `electron` 在 `devDependencies` 中，不会被自动外部化。

`electron.vite.config.ts` 中显式添加 `external`：

```ts
// main
external: ['electron', 'better-sqlite3']

// preload
external: ['electron']
```

并在插件配置中补充：

```ts
plugins: [externalizeDepsPlugin({ include: ['electron'] })]
```

### 5. Linux sandbox 权限

开发环境下 Electron 的 chrome-sandbox 需要 root 权限，通过环境变量跳过：

```json
"dev": "ELECTRON_DISABLE_SANDBOX=1 electron-vite dev --watch"
```

## 涉及文件

- `package.json` — pnpm 配置、入口路径、dev 脚本
- `electron.vite.config.ts` — 构建输出格式、external 配置
- `src/main/index.ts` — preload 路径修正

## 经验总结

使用 pnpm v10+ 开发 Electron 项目时，必须在 `package.json` 中配置 `pnpm.onlyBuiltDependencies` 白名单，否则 `electron`、`better-sqlite3` 等依赖的安装脚本不会执行，表现为各种运行时找不到二进制的报错。

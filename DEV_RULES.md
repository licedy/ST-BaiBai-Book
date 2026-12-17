# ST-BaiBai-Book 二次开发总规则（DEV_RULES）

本文档为本仓库长期二次开发与多窗口接力维护的强制开发规范。所有代码修改、重构、排错与发布均须严格遵守以下 5 项约定。

---

## 1. 架构、运行环境与构建规范

### 1.1 目标运行环境（TauriTavern 优先兼容）
- 本项目是 **SillyTavern / TauriTavern 原生前端扩展插件**（Vue 3 + TypeScript + Vite，Shadow DOM 挂载），实际主要运行在 **TauriTavern 桌面端与移动端 WebView** 环境中。
- 所有新增与修改代码必须同时兼容桌面端与移动端 WebView（触控手势、安全区、弹窗定位、无弹窗阻断等），**不得依赖仅限原版 SillyTavern Node.js 后端的私有接口或私有目录结构**。
- 涉及以下宿主接口调用时，必须检查可用性并具备平滑降级或兼容方案（不得导致插件白屏或阻断主流程）：
  - 宿主上下文优先通过 `src/st/context.ts` 单点访问 `window.SillyTavern.getContext()`；
  - 后端 REST 端点（如 `src/api/client.ts` 的代理转发、`src/api/baibaoku.ts` 的 `/api/plugins/baibaoku/v1/*`、`src/st/upload.ts` 的 `/api/images/upload`、`src/memory/update.ts` 的 `/api/extensions/*`）及动态导入（`/script.js`、`/scripts/world-info.js`）在 TauriTavern 不可用或行为不同时，必须可安全降级（例如向量存储自动回退至 `src/memory/vector/store.ts` 的本地 IndexedDB 实现）。

### 1.2 仓库形态与工程结构保护
- 严格保持本仓库原有的 SillyTavern 扩展结构（`manifest.json` + `src/` + `scripts/` + `bundle/`）。
- **严禁**将本项目改造成独立网页应用（SPA 独立站）。
- **严禁**在根目录擅自新增 `server.js`、`server.ts`、`index.html` 等破坏插件结构的入口，严禁破坏现有目录层级与打包入口配置（`vite.config.ts`、`tsconfig.json`）。经用户明确批准，仅保留完全隔离在 `scripts/preview-server.mjs`（对应 `package.json` 的 `dev` 脚本）的纯静态网页发布台（仅展示版本号、产物状态与更新日志，不加载也不模拟插件运行）用于消除开发平台端口报错，该文件严禁被 `src/` 或 `bundle/` 引用。
- **Shadow DOM 与 Vue 架构红线**：
  - 主 UI 挂载于 Shadow DOM（`src/index.ts`），楼内面板挂载于各楼层 Shadow DOM（`src/floorPanel.ts`）；**严禁使用 `<Teleport to="body">`**，弹窗统一 Teleport 至 `src/state/ui.ts` 暴露的 shadow 内 `modalHost`（`src/App.vue` 内的 `.bbs-root` 直接子级）。
  - `src/pages/` 下的所有页面组件必须保持**单一根节点**，避免 `App.vue` 的 `<Transition mode="out-in">` 切页空白。
  - 全局设置走 `src/api/settings.ts`（`extensionSettings` + `ready` 守门 + `hydrateSettings()`），记忆森林走 `chatMetadata`，叶子摘要走消息 `extra.bbs_leaf`（`src/memory/store.ts`），不要擅自退回裸 `localStorage`。
  - **摘要森林与派生状态不变式**：
    - 叶子仅在 `swipe` 匹配当前 `swipe_id` 时有效（`leafValid`），状态（物品/场景/NPC/主角/计划/变量）均为按楼层重放出的派生数据，绝不另存独立权威副本；
    - `chat` 数组非 Vue reactive，任何读取 `chat` 派生的页面/楼内面板必须同时追踪 `derivedMeta.rev`（及楼内 `sig.tick`）；
    - 正文标签直提（`src/memory/inlineSummary.ts`）必须严格只读目标楼 `chat[aiFloor].mes` 原文，禁止跨楼兜底或劫持全局 `fetch`/`generateRaw`。

### 1.3 模块拆分与构建规则
- 严格沿用现有按职责拆分的模块结构：`src/pages/`（页面）、`src/components/`（通用组件）、`src/memory/`（核心引擎与子系统）、`src/memory/vector/`（向量检索）、`src/api/`（网络与设置）、`src/st/`（宿主桥接）、`src/public/`（公开只读 API）、`src/state/`（UI 状态）、`src/styles/`（样式）。**严禁把已拆分的模块重新堆回单个巨型文件**。
- **构建产物生效机制与防上下文污染红线**：
  - 源码位于 `src/`，酒馆实际加载 `manifest.json` 指向的 `bundle/index.js`（及同级 `bundle/index.css`；输出目录使用 `bundle/` 而非 `dist/` 是为了绕开 AI Studio 推送 GitHub 默认忽略 `dist/` 的限制，生产构建关闭 `.map` 以控制体积）。修改源码不会直接生效。
  - **严禁读取 `bundle/` 成品文件**：日常阅读代码、定位问题、全文检索时，**禁止打开或扫描 `bundle/` 目录下的压缩构建产物**（搜索请限定在 `src/` / `scripts/` 或显式排除 `bundle/`），避免 1MB+ 压缩文件白白消耗上下文额度。
  - 每次完成代码修改后，**必须**执行类型检查、测试与构建，确认 `bundle/` 产物已同步更新：
    ```bash
    npx vue-tsc --noEmit
    npm test
    npm run build
    ```
  - `npm run build` 会自动先执行 `prebuild`（`node scripts/sync-version.mjs`）再由 Vite 输出到 `bundle/`，随后直接从 AI Studio 推送 GitHub 即可随仓库一并生效。

---

## 2. 最小化修改与已有功能保护原则

- **最小化局部改动**：每次仅针对明确提出的需求做精确、最小范围的修改；禁止顺手重构无关模块、禁止擅自调整未提及的 UI 样式/布局/文案或更改已有配置键名与数据结构兼容性。
- **禁止代码截断与省略**：修改任何文件时，严禁使用 `// ...其余代码省略`、`/* 保持不变 */` 等占位符截断或覆盖已有代码，必须保留全部有效实现。
- **已有核心功能保护清单**（未经明确允许，严禁删减、阉割或破坏以下任何功能模块）：
  1. **入口与宿主挂载**：`src/index.ts`（Shadow DOM 主入口与 `bbs_generateInterceptor` 生成拦截器）、`src/App.vue`（主窗、移动端下滑抽屉、五套主题切换与响应式导航）、`src/menu.ts`（魔杖菜单）、`src/topbar.ts`（顶栏按钮）、`src/quickReply.ts`（聊天框上方快捷按钮）、`src/components/FloatingOrb.vue`（可拖动自定义悬浮球）、`src/floorPanel.ts` & `src/components/FloorPanel.vue`（楼内摘要面板与番外标记）。
  2. **摘要森林与多层总结**：`src/pages/summary/index.vue`、`SummaryNode.vue`、`ctx.ts`、`src/memory/engine.ts`、`src/memory/inlineSummary.ts`、`src/memory/store.ts`、`src/memory/apply.ts`、`src/memory/inject.ts`、`src/memory/select.ts`、`src/memory/prompts.ts`、`src/memory/prompts/*.txt`、`src/memory/presetMode.ts`（含自动/手动补摘、正文内置摘要标签直提与 API 自动回退、多层压缩、详细/精简档、积压拦截、楼层隐藏、计划与悬念管理）。
  3. **时间线系统**：`src/memory/timeTag.ts`、`src/memory/timeRel.ts`（故事内时间标签、隐藏正则同步、相对时间计算）。
  4. **台账与人物子系统**：
     - 物品台账与变动日志：`src/pages/items/index.vue`
     - 场景层级树：`src/pages/scenes/index.vue`
     - 角色名册与关系/好感/态度：`src/pages/npcs/index.vue`、`src/memory/npcRelations.ts`、`src/memory/protagonist.ts`
     - 角色对主角了解清单：`src/memory/knowledge.ts`
     - 生活小档案：`src/memory/lifeDetails.ts`
     - 状态/条件补丁与图片标签：`src/memory/conditionPatch.ts`、`src/memory/imageTag.ts`、`src/memory/sourceHints.ts`、`src/memory/json.ts`
     - 自定义变量表：`src/pages/vars/index.vue`
  5. **向量记忆与召回**：`src/memory/vector/` 全模块（`index.ts`、`recall.ts`、`rewrite.ts`、`embed.ts`、`store.ts`、`scope.ts`、`depth.ts`、`cache.ts`、`debug.ts`）及 `src/api/baibaoku.ts`（含后端柏宝库与本地 IndexedDB 透明降级）。
  6. **换对话、迁移与更新**：`src/memory/carryover.ts`（带数据创建新对话）、`src/memory/migrate.ts`（Horae 迁移与旧总结导入）、`src/memory/update.ts`（版本检测与更新）。
  7. **设置与多渠道 API**：`src/pages/settings/index.vue`、`src/api/settings.ts`、`src/api/client.ts`（跟随主 API / 独立副 API / 预设模式、提示词与宏、排除名单、内容清洗、重试与超时控制）。
  8. **宿主工具与公开只读 API**：`src/st/`（`context.ts`、`upload.ts`、`toast.ts`、`keyboard.ts`、`iconFallback.ts`）、`src/public/`（`register.ts`、`query.ts`、`types.ts`，提供 `globalThis.STBaiBaiBook`、`/bbs-get` 与 ST 宏）。

---

## 3. 分级执行工作流

1. **只读核查（所有改动前置）**：收到任何开发、修复或调整需求后，必须先阅读相关源码与依赖文件，核清影响范围，不得凭空猜测实现细节。
2. **直接执行（明确且低风险的小修改，无需等待确认）**：
   - **适用范围**：目标清晰的小 Bug 修复、局部样式或文案调整、文档微调、单个模块内的小范围优化，且不涉及删除功能/文件、不改变架构与存储结构、不影响已有配置键名与数据兼容性。
   - **执行要求**：完成源码核查后直接实施修改，并按第 1.3 节与第 5 节规范完成测试、构建与交付清单回执。
3. **先列方案、等待确认（高影响或需拍板的改动）**：
   - **触发条件**（满足以下任一项即必须先停下来出方案）：
     - 涉及**删除文件**或**删减 / 禁用已有功能**；
     - 涉及**变更架构、存储结构、数据格式或配置键名兼容性**；
     - 涉及**跨多文件的大面积改动、重构或新增大型功能**；
     - 存在**多种实现方案、交互设计或取舍**需要用户拍板。
   - **方案内容**：用简体中文列出拟**新建 / 修改 / 删除**的文件清单、核心改动点与 TauriTavern 桌面/移动端兼容考虑、以及验证构建与版本号计划；**在收到用户明确回复“确认”前，严禁对仓库执行写入、修改或删除操作。**

---

## 4. 上游原始参考仓库

本仓库基于开源插件 **柏宝书（ST-BaiBai-Book）** 进行本地化二次开发与针对 TauriTavern 环境的长期适配维护。如需对照原版设计思路、历史逻辑或排查差异，请参考上游仓库：

- 上游参考仓库：https://github.com/baibai-git/ST-BaiBai-Book

---

## 5. 版本号与更新日志规范

### 5.1 版本号递增与同步规则
- 每次完成经用户确认的代码修改、功能迭代或 Bug 修复后，必须同步递增插件版本号（遵循语义化版本，常规修复递增补丁位，如 `1.3.7` → `1.3.8`）。
- **需同步更新的文件链路**：
  1. 修改 `package.json` 中的 `"version"` 字段（版本号唯一真源）；
  2. 同步修改 `manifest.json` 中的 `"version"` 与 `"js": "bundle/index.js?ver=..."`（须通过文件编辑工具显式落盘，避免仅靠构建脚本改写导致平台同步漏推 `manifest.json`）；
  3. 运行 `npm run build`（自动校验 `node scripts/sync-version.mjs`），并将新版本通过 `vite.config.ts` 注入 `bundle/index.js`（即 `src/version.ts` 中的 `PLUGIN_VERSION`），最后确认 `package.json`、`manifest.json` 与 `bundle/` 构建产物三者完全一致。

### 5.2 更新日志（`CHANGELOG.md`）维护
- 每次完成确认后的改动，必须将本次更新记录**追加写入根目录 `CHANGELOG.md` 顶部**（按时间倒序），包含：**更新日期（YYYY-MM-DD）、版本号、具体改动条目**（区分新增/修复/适配等）。
- 若根目录尚无 `CHANGELOG.md`，在首次确认写入时创建，并记录初始基线版本。

### 5.3 交付回执规范
- 每次改动与构建验证完成后，必须在回复末尾附上简明的 **【本次变更清单】**（列出版本号、新建/修改/删除的文件、构建与测试结果、以及一句话摘要），便于直接提交推送 GitHub 与下次开新窗口无缝接力。

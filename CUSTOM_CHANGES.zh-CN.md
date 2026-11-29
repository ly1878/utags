# UTags 个人定制说明（供开发者查阅与后续维护）

本分支（`custom-jimmy`）基于官方 `utags/utags` `v0.34.2`（`main`）进行模块化定制，核心改动尽量拆分为独立文件，以便后续合并官方更新，也便于拆分提交 PR。

---

## 一、通用修复（建议优先合入主线，已拆分至独立分支 `pr/fix-webdav-and-vimium`）

### 1. 修复油猴脚本模式下 WebDAV 同步报错 `Unsupported HTTP method: PROPFIND`
- **问题原因**：`v0.31.0`（commit `631c229`）在 `packages/extension/src/modules/webapp-bridge.ts` 中新增 `normalizeHttpMethod()`，油猴脚本分支仅允许 `GET`、`POST`、`PUT`、`DELETE`。而 WebDAV（如坚果云）连接测试、列目录、读取状态、建目录均依赖 `PROPFIND` 与 `MKCOL`，导致扩展版正常而油猴脚本版始终报错。
- **修改内容**：
  - `packages/extension/src/modules/webapp-bridge.ts`：扩展白名单，放行 `HEAD`、`OPTIONS`、`PATCH`、`PROPFIND`、`MKCOL`、`MOVE`、`COPY`、`PROPPATCH`。
  - `packages/extension/src/global.d.ts`：同步补充 `GM.xmlHttpRequest` 与 `GM_xmlhttpRequest` 的方法类型定义。
- **验证结果**：在 Chromium（ego lite）+ Tampermonkey v5.5.1 + `https://utags.link/` 环境下，坚果云 WebDAV 双向同步恢复正常。

### 2. 默认关闭与 Vimium / Vimium C 提示联动展开全页标签图标（对应 Issue #172）
- **问题原因**：`checkVimiumHint()` 在检测到 Vimium / Vimium C 的提示容器时，会给整个页面加上 `utags_show_all` 强行显示全页所有 🏷️ 图标；且未悬停隐藏态 `.utags_captain_tag` 仍保持可交互状态，容易被 Vimium C 扫描并遮挡原网页按键提示。
- **修改内容**：
  - `packages/extension/src/content.ts`、`src/messages/zh-cn.ts`、`src/messages/en.ts`：新增设置项 `enableVimiumHint`（默认关闭）。关闭时不再触发全页展开，需要键盘打标的用户可在设置中重新打开。
  - `packages/extension/src/content.scss` 及站点样式（`006-reddit.com.scss`、`007-twitter.com.scss`）：隐藏态 `.utags_captain_tag` 使用 `opacity: 0; visibility: hidden; pointer-events: none !important;`，悬停或显式展开时再恢复 `visibility: visible; pointer-events: auto !important;`。

---

## 二、个人工作流增强（位于 `custom-jimmy` 分支，100% 兼容官方数据结构与 WebDAV 双向同步）

所有新增字段均严格复用官方 `BookmarkMetadata`（`meta.note` 与 `meta` 允许的扩展属性），不改变书签导出与云端 JSON 格式，官方扩展版与 `utags.link` 可无缝双向同步。

### 3. 弹窗内直接填写/编辑备注 + 纯键盘流
- **改动文件**：`packages/extension/src/modules/advanced-tag-manager.ts`、`src/modules/custom-prompt-flow.ts`、`src/storage/bookmarks.ts`
- **功能说明**：
  - 在打标签弹窗的标签框下方新增备注多行输入框，打开时自动回填 `meta.note`。
  - 键盘流优化：标签框按 `Tab` 直接切入备注框；备注框内 `Enter` 换行、`⌘/Ctrl+Enter` 保存、`Shift+Tab` 切回标签框、`Esc` 取消；占位提示文字直接写明快捷键。
  - 仅填备注、未填标签时自动补充默认标签（默认 `📝`，可在设置项 `noteDefaultTag` 自定义），避免触发“空标签即软删除”。

### 4. 页面醒目展示备注：行内编号徽章 + 悬浮卡片 + 底部编号汇总栏
- **改动文件**：`packages/extension/src/modules/custom-note-ui.ts`、`src/content.ts`、`src/content-utils.ts`、`src/content.scss`
- **功能说明**：
  - **行内徽章**：有备注的对象在标签最前面显示醒目琥珀色徽章 `📝 #序号`。
  - **悬浮/点击卡片**：鼠标悬停或点击徽章显示完整多行备注、更新时间、来源网页链接和快捷「编辑」按钮（点击可固定浮卡，点空白处关闭）。
  - **右下角胶囊 + 底部编号汇总抽屉栏**：当前页有备注时右下角出现 `📝 本页备注 (N)` 胶囊（无备注时不显示）；点击胶囊或按 `Option+0` 展开/收起底部抽屉栏。同一对象在页内多处出现时共用同一序号，点击列表项平滑滚动到页面位置并短暂高亮闪烁。

### 5. 添加来源页回溯
- **改动文件**：`packages/extension/src/modules/custom-prompt-flow.ts`、`src/modules/advanced-tag-manager.ts`、`src/types.ts`
- **功能说明**：
  - 首次打标签或写备注时，自动记录当前浏览页的 `meta.sourceUrl` 与 `meta.sourceTitle`。
  - 后续在其他页面修改标签/备注时默认保留最初来源；弹窗底部、悬浮卡片与底部汇总栏均展示可点击的来源链接，弹窗内提供「更新为当前页」按钮供手动更新。

### 6. 小红书 & X 用户主页 / 帖子详情页作者自定义快捷键（支持 macOS `Option+` 等物理键位与面板一键录制）
- **改动文件**：`packages/extension/src/modules/custom-hotkeys.ts`、`src/modules/custom-settings-ui.ts`、`src/content.ts`
- **功能说明**：
  - 在 UTags 设置面板新增「个人定制：备注与快捷键」可视化配置区，支持点进输入框直接按下组合键自动录制并即时保存：`hotkeyXiaohongshuProfile`（默认 `Option+``）、`hotkeyXProfile`（默认 `Option+``，两站可共用同一个键）、`hotkeyNoteDrawer`（默认 `Option+0`），以及仅写备注自动补标文字 `noteDefaultTag`。
  - **同时兼容用户主页与帖子详情页**：
    - 在小红书用户主页或帖子详情页/帖子弹窗中按 `Option+``（数字 1 左边键），直接定位发帖作者主页 key 弹出打标签与备注窗；在帖子页触发时，来源字段 `sourceUrl` / `sourceTitle` 自动记录当前帖子地址与标题，无需先进入作者主页。
    - 在 X 用户主页或推文详情页（`/<handle>/status/<id>`）按同一个 `Option+``，直接定位发帖主人主页 key 弹出打标签与备注窗，并在推文页自动记录该条推文为来源地址。
  - 使用物理键位 `event.code`（`Backquote`、`Digit0`~`Digit9` 等）识别组合键，避免 macOS 按 `Option` 产生 Dead 键或特殊字符导致失效，同时在输入框内打字时自动忽略不误触。
  - 触发时优先复用页面已挂载的 🏷️ 按钮；若按钮尚未渲染或滚出视野，则直接从当前 URL 与页面作者区域兜底解析规范用户主页 key 唤起弹窗。

### 7. 打标签弹窗升级：全库统计「我的常用 / 最近使用」+ 内置特殊标签视觉效果提示
- **改动文件**：`packages/extension/src/modules/custom-tag-stats.ts`、`src/modules/advanced-tag-manager.ts`、`src/content.scss`、`src/messages/zh-cn.ts`、`src/messages/en.ts`
- **功能说明**：
  - **解决跨设备/云端同步后常用列表为空的问题**：不再仅依赖本机增量操作缓存，改为直接从全量书签库 `cachedUrlMap` 实时统计所有标签的真实出现频次与最新使用时间，并与本机最新添加合并。
  - **更顺手的 4 列布局**：`我的常用`（按全库频次从高到低，右侧轻灰显示使用次数如 `(7)`）｜`最近使用`（按最新使用时间倒序）｜`置顶`｜`符号`。
  - **内置特效标签灰色提示**：依据 `content.scss` 官方规则，在带特殊页面效果的标签右侧以小号灰字注明效果（如 `隐藏`、`变极淡`、`变半淡`、`红底高亮`、`黄底高亮`、`强显`），点击或回车选择时仅填入纯标签名。

---

## 三、测试与构建验证

- TypeScript 类型检查：`pnpm --filter ./packages/extension run lint:type` 通过。
- 单元测试：新增 `packages/extension/src/modules/custom-features.test.ts`，全量 **15 个测试文件 / 390 条测试全部通过**。
- 浏览器实测：已在 Chromium (ego lite) + Tampermonkey v5.5.1 中端到端验证坚果云 WebDAV 双向同步、Vimium C 按 `f` 无干扰、弹窗键盘流、行内徽章与底部汇总栏、来源页回溯、以及小红书/X 主页快捷键。

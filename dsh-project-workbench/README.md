# @lieakks/dsh-project-workbench

项目工作台 · Project workbench — 一个集成在 DeepSeek Harness（DSH）Web 界面中的本地项目管理工作台。安装后，DSH 侧边栏会增加一个公文包图标；点击即可在主面板中打开工作台，无需离开 DSH、无需 iframe，也不会启动第二个应用。

A local-first project management workbench that lives inside the DSH Web UI as a native main panel plugin.

## 功能

- **项目总览**：综合进度环、进度基线对比、关键指标、近期节点、风险分布、文档动态与关键周边关系。
- **进度追踪**：按节点权重加权计算综合进度；对照计划基线查看实际走势；用滑块或 ±5% 步进按钮更新节点完成度；自动记录每日进度快照，并按当前推进速度预测完成时间。支持**展开/收起节点甘特图**，在时间轴上查看各节点的起止日期、状态、逾期情况与完成度填充。
- **项目节点**：新增、编辑、删除节点；设置负责人、开始日期、截止日期、阶段、权重、状态与完成度；按状态筛选、搜索，自动标记逾期与延期节点。
- **风险管理**：5×5 风险矩阵（概率 × 影响）、风险值分级、优先处置清单；按等级/状态筛选、搜索；记录应对策略、关联节点与跟踪截止日期。
- **项目文档**：登记文档类型、状态、版本、负责人、更新日期、标签与在线链接；按状态筛选、搜索；支持打开外部文档链接。
- **周边关系**：影响力 × 关注度关系地图；记录立场、关系类型、沟通节奏、沟通策略与联系方式；按立场筛选；点击地图圆点直接编辑。
- **项目与数据**：多项目切换、新建/编辑/删除项目、JSON 导入导出、恢复演示数据。

## 使用

1. 安装插件（见下文）。
2. 在 DSH 左侧边栏点击公文包图标 **项目工作台**。
3. 使用页面右上角的项目下拉菜单切换项目，或点击 **新建项目**。
4. 使用标签页在「总览 / 进度追踪 / 项目节点 / 风险管理 / 项目文档 / 周边关系」之间切换。
5. 在「进度追踪」中点击 **展开甘特图**，按时间轴查看各节点的进度；点击 **收起甘特图** 回到紧凑视图。甘特图支持横向滚动，节点名称列在滚动时保持固定。
6. 使用右上角齿轮按钮打开 **工作区设置**，可导出、导入或恢复演示数据。

首次打开时，工作台会带有两个演示项目，方便直接体验各项功能；可在项目切换菜单的「编辑当前项目」中修改或删除演示项目，或从设置中恢复演示数据。

## 数据与限制

- 所有项目数据（项目、节点、风险、文档、周边关系）保存在**当前浏览器的 localStorage**（键：`hengtu.workspace.v1`）中，不会上传服务器。
- 如果本地旧数据无法读取，工作台会先将其备份到 `hengtu.workspace.v1.unreadable`，在面板顶部提供原数据下载，而不是直接丢弃；浏览器拒绝写入时，面板顶部也会显示本地保存失败提示。
- 数据**不会**与 DSH 助手、其他浏览器或设备同步；清理浏览器站点数据会丢失记录，请在「工作区设置」中定期导出 JSON 备份。
- 工作台是纯客户端插件，未提供 Agent 工具、多人协作、文件上传或服务端持久化。
- 工作台内容主要为中文；入口名称、面板标题和标签页已接入 DSH Locale（`zh` / `en`），其余业务文案暂未完整国际化。
- 文档仅登记元数据与 http(s) 链接，不存储文档文件本身。
- 甘特图使用节点的开始日期与截止日期。旧版本保存的节点若没有开始日期，会按截止日期顺序用「上一个节点的截止日期（或项目开始日期）」推算起始日；在节点编辑弹窗中保存后会写入明确的开始日期。
- 需要 DSH `>=0.3.0-rc.2 <0.3.1-0`（在 `0.3.0-rc.2` 上验证）。

## 安装

从 npm 安装：

```text
plugin_manager install_bundle target=@lieakks/dsh-project-workbench
```

或从本仓库按本地目录安装：

```text
plugin_manager install_bundle target=<本仓库路径>/dsh-project-workbench
```

也可以在 DSH Web 界面打开 **Plugins（插件）→ Add plugin**，选择本目录。安装后插件行应显示标题「项目工作台 / Project workbench」；启用后侧边栏出现公文包图标。若 DSH 页面在安装前已打开，刷新一次页面以确保加载最新客户端 bundle。

## 开发

```sh
npm install
npm run typecheck   # TypeScript 检查
npm test            # 计算、校验与持久化辅助函数测试
npm run build       # 生成 src/client.tsx -> client.js（DSH Client 模块格式）
```

- `src/client.tsx`：DSH Client 入口，注册 `main` 面板、`sidebar.panellist` 入口、Locale 字典与作用域样式。
- `src/WorkbenchPanel.tsx`：面板外壳，包含项目切换、模块标签页与弹窗挂载点。
- `src/views/`：六个功能视图。
- `src/components/`：表单弹窗、图表、风险矩阵、关系地图、Toast 等。
- `src/store/WorkspaceContext.tsx`：本地数据模型、CRUD 与 localStorage 持久化。
- `src/lib/`：进度/风险计算、日期格式化、导入数据校验。
- `src/styles/workbench.css`：全部样式，仅使用 DSH 主题令牌与其 `color-mix()` 派生色。
- `client.js`：构建产物，已提交，DSH 直接加载。

## 架构说明

插件只使用 DSH Client 提供的 `slots` 与 `locale` 服务，不导入任何 Harness Client 内部模块；React 与 React DOM 由 DSH 浏览器模块表提供，其余依赖在构建时打入 `client.js`。面板通过 `main` keyed slot 注册，入口通过 `sidebar.panellist` 注册，样式在插件激活时注入并在卸载时移除，面板关闭或插件禁用不会删除项目数据。更完整的设计说明见 `docs/DESIGN.md`。

## English summary

Open **Project workbench** from the DSH sidebar. It provides overview, progress tracking with an expandable Gantt chart, milestones, a 5×5 risk register, document metadata, and a stakeholder influence/interest map, all stored in this browser's localStorage. JSON export/import and reset are available from Workspace settings. The UI copy is Chinese-first; the panel entry, title, and tabs follow DSH locale (zh/en). No Agent tools or server-side synchronization are included.

## 许可

MIT

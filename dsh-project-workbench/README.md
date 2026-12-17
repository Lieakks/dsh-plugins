# @lieakks/dsh-project-workbench

项目工作台 · Project workbench

一个集成在 DeepSeek Harness（DSH）Web 界面中的本地项目管理工作台。安装后，DSH 侧边栏会增加一个公文包图标；点击即可在主面板中打开工作台，无需离开 DSH、无需 iframe，也不会启动第二个应用。

项目数据默认保存为 **Host 上的项目文件夹**（每个项目一个文件夹），浏览器只保留一份本地缓存作为兜底；可以在设置里直接看到存储根目录和当前项目文件夹。

A local-first project management workbench that lives inside the DSH Web UI as a native main panel plugin. Project records are persisted in per-project folders on the Host, with the browser keeping a local cache as a fallback.

## 功能

- **项目总览**：综合进度环、进度基线对比、关键指标、近期节点、风险分布、文档动态与关键周边关系。
- **进度追踪**：按节点权重加权计算综合进度；有子节点的父节点自动汇总子节点进度与状态；对照计划基线查看实际走势；用滑块或 ±5% 步进按钮更新末级节点完成度；自动记录每日进度快照，并按当前推进速度预测完成时间。支持**展开/收起节点甘特图**，在时间轴上查看各节点的起止日期、状态、逾期情况与完成度填充，父子节点按层级缩进。
- **项目节点与层级**：新增、编辑、删除节点；点击节点右侧的添加子节点按钮继续拆分，形成父子层级；支持折叠/展开、筛选、搜索和上级节点调整；设置负责人、开始日期、截止日期、阶段、权重、状态与完成度；自动标记逾期与延期节点。
- **日期衔接**：新建节点时，开始日期默认衔接上一个节点的结束日期，仍可手动修改，减少重复选择。
- **风险管理**：5×5 风险矩阵（概率 × 影响）、风险值分级、优先处置清单；按等级/状态筛选、搜索；记录应对策略、关联节点与跟踪截止日期。
- **项目文档**：登记文档类型、状态、版本、负责人、更新日期、标签与在线链接；按状态筛选、搜索；支持打开外部文档链接。
- **周边关系**：影响力 × 关注度关系地图；记录立场、关系类型、沟通节奏、沟通策略与联系方式；按立场筛选；点击地图圆点直接编辑。
- **项目文件夹与持久化**：项目数据自动保存到 Host 的项目文件夹；每个项目一个独立文件夹，工作区顺序与当前项目记录在根目录的 `workspace.json` 中；支持更改存储根目录、JSON 导入导出、演示数据恢复，移除的项目文件夹会移入 `_archive` 归档而不是直接删除。

## 使用

1. 安装插件（见下文）。
2. 在 DSH 左侧边栏点击公文包图标 **项目工作台**。
3. 使用页面右上角的项目下拉菜单切换项目，或点击 **新建项目**。
4. 使用标签页在「总览 / 进度追踪 / 项目节点 / 风险管理 / 项目文档 / 周边关系」之间切换。
5. 在「进度追踪」中点击 **展开甘特图**，按时间轴查看各节点的进度；点击 **收起甘特图** 回到紧凑视图。甘特图支持横向滚动，节点名称列在滚动时保持固定。
6. 在「项目节点」中，点击节点卡片右上角的添加子节点图标（列表加号）为节点添加子节点；父节点前的箭头可展开或收起子节点。层级较深时，筛选/搜索会自动展开并显示匹配节点及其上级提示。
7. 使用右上角齿轮按钮打开 **工作区设置**，可查看存储根目录和当前项目文件夹、导出/导入 JSON 或恢复演示数据。

首次打开时，工作台会带有两个演示项目，方便直接体验各项功能；可在项目切换菜单的「编辑当前项目」中修改或删除演示项目，或从设置中恢复演示数据。

## 节点层级与进度口径

- 任意节点都可以添加子节点，子节点也可以继续嵌套；没有子节点的节点是末级节点。
- **有子节点的节点是汇总节点**：其完成度 = 所有直接子节点完成度按各自权重加权平均；状态根据子节点状态汇总（全部完成 → 已完成；存在延期 → 已延期；全部未开始 → 未开始；否则进行中）。汇总节点的状态与进度控件在编辑表单中为只读。
- **项目综合进度**按顶层节点权重加权：顶层汇总节点的权重决定该分支在项目中的占比，子节点权重只决定它在父节点中的相对占比。因此父节点与子节点不会重复计入项目进度；纯平铺项目的结果与之前完全一致。
- 只有末级节点可以在进度追踪中直接更新；父节点进度会随子节点自动重算。
- 删除父节点会连同其全部后代节点一起删除，关联到这些节点的风险会自动解除关联。
- 新节点的开始日期默认衔接已有节点日期：顶层新节点从项目内当前最晚结束日期开始；同级新子节点从上一个同级节点的结束日期开始；第一个子节点从上级节点的开始日期开始。目标日期可在表单中随时修改；若尚未手动改过日期，切换上级节点时会重新按新层级预填。

## 数据与限制

- **项目数据的主副本在 Host 的项目文件夹中**，默认根目录为 `$DSH_HOME/project-workbench`（未设置 `DSH_HOME` 时为 `~/.dsh/project-workbench`）。可通过插件配置的 `projectsRoot` 改成绝对路径，例如某个 DSH 工作区目录，方便项目文档归档与后续接入工作区管理。
- 目录结构：根目录下每个项目一个文件夹，项目数据保存在该文件夹的 `project.json`；工作区级元数据（项目顺序、当前项目 id）保存在根目录的 `workspace.json`。项目文件夹名在首次保存时按「项目编号 + 名称」生成并保持稳定，手动重命名文件夹后仍会通过其中的 `project.json` 识别项目。
- 在界面中删除项目时，该项目的文件夹会移动到根目录的 `_archive/` 下（带时间戳）；用导入覆盖工作区或恢复演示数据时，原有项目文件夹会全部先移入 `_archive/`，再写入新内容，不会直接删除。需要时可以从归档目录手动恢复。
- 浏览器 localStorage（键：`hengtu.workspace.v1`）仍会保存一份缓存作为兜底。升级到文件夹存储后，如果 Host 端还没有数据，首次加载会把浏览器里已有的工作区自动迁移到项目文件夹。
- 缓存旁会记录“是否存在尚未确认写入项目文件夹的修改”。保存失败、离线编辑或标签页在保存途中关闭时，下次加载会优先恢复浏览器缓存中的未保存修改并重新写入项目文件夹；日志会在面板顶部提示。
- 如果 Host 路由或存储目录暂时不可用，界面会提示并回退到浏览器缓存；此时修改不会写入项目文件夹，需要恢复文件存储后刷新页面重试。Host 保存失败时，面板顶部会提供「重试保存」。
- 工作台是本地单用户插件，不提供 Agent 工具、多人实时协作、服务端同步或文档附件上传；文档仍只登记元数据与 http(s) 链接，但文档登记信息、节点、风险、周边关系都会随 `project.json` 一起归档。
- 建议同一时间只在一个浏览器标签页中编辑同一工作区：多个标签页同时打开时没有实时冲突合并，后保存的整份工作区快照会覆盖先保存的内容。
- 为安全写入项目文件夹，项目 id 仅接受字母、数字、点、下划线和连字符（最长 64 位）；不符合该格式的旧导入数据会在校验时被拒绝，Host 扫描到这类文件夹时会跳过并在面板提示。
- 工作台内容主要为中文；入口名称、面板标题和标签页已接入 DSH Locale（`zh` / `en`），其余业务文案暂未完整国际化。
- 甘特图使用节点的开始日期与截止日期。旧版本保存的节点若没有开始日期，会按层级顺序用上一个同级节点的截止日期、上级节点开始日期或项目开始日期推算起始日；在节点编辑弹窗中保存后会写入明确的开始日期。
- 需要 DSH `>=0.3.0-rc.2 <0.3.1-0`。Host 端需要一个可写的项目根目录，并依赖 DSH Web 的 `webServer` 路由与浏览器鉴权。

## 安装

从 npm 安装：

```text
plugin_manager install_bundle target=@lieakks/dsh-project-workbench
```

或从本仓库/本目录安装：

```text
plugin_manager install_bundle target=<本目录的绝对路径>
```

也可以在 DSH Web 界面打开 **Plugins（插件）→ Add plugin**，选择本目录。安装后插件行应显示标题「项目工作台 / Project workbench」；启用后侧边栏出现公文包图标。若 DSH 页面在安装前已打开，刷新一次页面以确保加载最新客户端 bundle 与 Host 路由。

修改存储根目录可在插件配置中设置 `projectsRoot`（绝对路径）。默认值 `$DSH_HOME/project-workbench` 适合个人使用；如果希望项目文件夹直接出现在某个工作区内，把它指向该工作区下的目录即可。

## 开发

```sh
npm install
npm run typecheck   # TypeScript 检查
npm test            # 计算、层级、校验、Host 存储与路由测试
npm run build       # 生成 src/client.tsx -> client.js（DSH Client 模块格式）
```

- `src/client.tsx`：DSH Client 入口，注册 `main` 面板、`sidebar.panellist` 入口、Locale 字典与作用域样式。
- `index.js`：Host 入口，注册项目文件夹的读取/保存路由与 `projectsRoot` 配置。
- `host/storage.js`：项目文件夹布局、原子写入、归档、旧数据恢复与目录安全校验；`host/*.test.ts` 覆盖存储与路由。
- `src/lib/storage.ts`：浏览器端调用 Host 路由的客户端。
- `src/store/WorkspaceContext.tsx`：数据状态、CRUD、异步加载、旧本地缓存迁移、保存队列与回退。
- `src/lib/hierarchy.ts`、`src/lib/project.ts`：父子层级、进度汇总、日期默认值、甘特与健康指标计算。
- `src/lib/validation.ts`：导入/读取数据校验，包括上级节点存在性、循环检测与父节点状态归一化。
- `src/views/`、`src/components/`：界面与交互；`src/styles/workbench.css` 仅使用 DSH 主题令牌与 `color-mix()` 派生色。
- `client.js`：构建产物，已提交，DSH 直接加载。

## 架构说明

Client 侧仍只使用 DSH 的 `slots` 与 `locale` 服务；React 与 React DOM 由 DSH 浏览器模块表提供，其余依赖在构建时打入 `client.js`。Host 侧通过 `webServer` 注册 `/project-workbench/state`（读取）与 `/project-workbench/save`（保存）两条需要 owner 权限的路由，直接管理项目文件夹；浏览器通过同源 `fetch` 访问。面板关闭或插件禁用不会删除项目数据；Host 路由仅在插件启用时存在，未启用时浏览器回退到本地缓存。更完整的设计说明见 `docs/DESIGN.md`。

## English summary

Open **Project workbench** from the DSH sidebar. It provides overview, progress tracking with an expandable Gantt chart, hierarchical milestones with automatic parent roll-ups, a 5×5 risk register, document metadata, and a stakeholder influence/interest map. Project records are saved per project folder on the Host (default `$DSH_HOME/project-workbench`, configurable via `projectsRoot`), with a browser localStorage cache as a fallback; removed projects are archived under `_archive`. JSON export/import and reset are available from Workspace settings. The UI copy is Chinese-first; the panel entry, title, and tabs follow DSH locale (zh/en). No Agent tools, multi-user sync, or document attachment uploads are included.

## 许可

MIT

# @lieakks/dsh-project-workbench

项目工作台 · Project workbench

一个集成在 DeepSeek Harness（DSH）Web 界面中的本地项目管理工作台。安装后，DSH 侧边栏会增加一个公文包图标；点击即可在主面板中打开工作台，无需离开 DSH、无需 iframe，也不会启动第二个应用。

项目数据默认保存为 **Host 上的项目文件夹**（每个项目一个文件夹），浏览器只保留一份本地缓存作为兜底；可以在设置里直接看到存储根目录和当前项目文件夹。

A local-first project management workbench that lives inside the DSH Web UI as a native main panel plugin. Project records are persisted in per-project folders on the Host, with the browser keeping a local cache as a fallback.

## 功能

- **全宽模式与全局聚焦**：顶栏一键切换居中 / 全宽布局（`w`）；跨项目「全局聚焦」视图（`g`）汇总所有项目的健康度、待办、逾期/临期节点与高等级风险。
- **项目总览（含甘特图与待办）**：综合进度环、默认展开的**交互式甘特图**、**项目待办面板**（快速添加、优先级/截止日/关联节点、撤销删除与清理）、近期节点、进度走势、风险分布、文档动态与关键周边关系。
- **进度追踪与甘特图升级**：按节点权重加权计算综合进度；父节点自动汇总进度与状态；用滑块或 ±5% 步进更新末级节点完成度并记录每日快照预测完成时间。甘特图支持双层日历头、适配/月/周/日缩放、状态快筛、树折叠、联动悬停、点击编辑、拖拽平移/缩放改期、末级节点行内快捷调进度、父子日期包络虚线与一键对齐，以及挂接风险/待办徽标。
- **项目节点与层级**：新增、编辑、删除节点；添加子节点形成层级树，支持折叠/展开、筛选、搜索、上级调整与内嵌关联待办清单；节点卡片支持一键「加入待办」与父节点日期一键对齐；新节点开始日期默认衔接上一节点结束日期。
- **风险管理**：5×5 风险矩阵（**点击格子可直接筛选对应风险**）、风险值分级、优先处置清单；按等级/状态/矩阵格子筛选、搜索；风险卡片支持一键「加入待办」；记录应对策略、关联节点与跟踪截止日期。
- **项目文档**：登记文档元数据与外部链接；可把原文件上传到项目文件夹的 `documents/` 子目录，支持**拖拽文件上传/替换与 `Ctrl+V` 粘贴截图**，在线预览、下载、替换附件和移除附件。
- **周边关系**：影响力 × 关注度关系地图；记录立场、关系类型、沟通节奏、沟通策略与联系方式；按立场筛选；点击地图圆点直接编辑。
- **项目文件夹与持久化**：项目数据（含待办）自动保存到 Host 的项目文件夹，根目录 `workspace.json` 记录顺序与当前项目；`revision` 乐观锁检测多标签页/外部修改冲突（HTTP 409，提示重新加载或强制覆盖）；UI 偏好（全宽、甘特图缩放与展开状态）保存在浏览器本地；移除的项目文件夹归档到 `_archive`。

## 使用

1. 安装插件（见下文）。
2. 在 DSH 左侧边栏点击公文包图标 **项目工作台**。
3. 使用页面右上角的项目下拉菜单切换项目，或点击 **新建项目**。
4. 使用标签页在「总览 / 进度追踪 / 项目节点 / 风险管理 / 项目文档 / 周边关系」之间切换。
5. 在「进度追踪」中点击 **展开甘特图**，按时间轴查看各节点的进度；点击 **收起甘特图** 回到紧凑视图。甘特图支持横向滚动，节点名称列在滚动时保持固定。
6. 在「项目节点」中，点击节点卡片右上角的添加子节点图标（列表加号）为节点添加子节点；父节点前的箭头可展开或收起子节点。层级较深时，筛选/搜索会自动展开并显示匹配节点及其上级提示。
7. 在「项目文档」中，登记记录时可直接选择原文件，或在文档卡片上点击 **上传附件**；有附件后可在卡片上预览、下载、替换或移除附件。
8. 使用右上角齿轮按钮打开 **工作区设置**，可查看存储根目录和当前项目文件夹、导出/导入 JSON 或恢复演示数据。

首次打开时，工作台会带有两个演示项目，方便直接体验各项功能；可在项目切换菜单的「编辑当前项目」中修改或删除演示项目，或从设置中恢复演示数据。

## 节点层级与进度口径

- 任意节点都可以添加子节点，子节点也可以继续嵌套；没有子节点的节点是末级节点。
- **有子节点的节点是汇总节点**：其完成度 = 所有直接子节点完成度按各自权重加权平均；状态根据子节点状态汇总（全部完成 → 已完成；存在延期 → 已延期；全部未开始 → 未开始；否则进行中）。汇总节点的状态与进度控件在编辑表单中为只读。
- **项目综合进度**按顶层节点权重加权：顶层汇总节点的权重决定该分支在项目中的占比，子节点权重只决定它在父节点中的相对占比。因此父节点与子节点不会重复计入项目进度；纯平铺项目的结果与之前完全一致。
- 只有末级节点可以在进度追踪中直接更新；父节点进度会随子节点自动重算。
- 删除父节点会连同其全部后代节点一起删除，关联到这些节点的风险会自动解除关联。
- 新节点的开始日期默认衔接已有节点日期：顶层新节点从项目内当前最晚结束日期开始；同级新子节点从上一个同级节点的结束日期开始；第一个子节点从上级节点的开始日期开始。目标日期可在表单中随时修改；若尚未手动改过日期，切换上级节点时会重新按新层级预填。

## 文档附件

- 每条文档记录最多关联一个原文件（不支持同一记录多附件或历史版本），同时仍可填写外部 http(s) 链接。
- **上传**：原文件通过 Host 路由写入 `<项目文件夹>/documents/`，由 Host 生成路径安全的 ASCII 存储名；`project.json` 记录原始文件名、MIME 类型、字节大小和上传时间。单个文件默认上限 25 MB；空文件会被拒绝。
- **在线预览**：支持 PDF（内嵌浏览器 PDF 查看器，受浏览器/页面环境限制时可改用「新标签页打开」或下载）、常见栅格图片（PNG / JPEG / GIF / WebP / BMP / AVIF）以及不超过 512 KB 的文本类文件（TXT / Markdown / CSV / JSON / XML / YAML 等）。Office 文档、压缩包、音视频等其余格式只提供下载；SVG 不内嵌预览。
- **下载**：经 Host 读取附件并保留原始文件名保存到本地。
- **替换**：选择新文件后先上传新文件并保存新的 `project.json`，确认保存成功后再删除旧文件；清理失败或暂时无法保存时，旧文件会记入本地清理待办，在下次保存成功后自动重试，并在面板顶部持续提示直到清理完成。
- **移除**：移除附件会保留文档登记信息，但删除 `documents/` 中的原文件；删除整条文档记录也会删除其附件文件。两种操作都会先确认，删除的文件不会进入 `_archive`。
- **归档与导入/导出**：删除项目、导入覆盖或恢复演示数据时，项目文件夹（含 `documents/`）整体进入 `_archive`。JSON 导出会去掉附件关联，JSON 导入也会清除旧 JSON 中残留的附件关联；附件原文件不随 JSON 迁移。
- **存储不可用时**：文件存储不可用（Host 不可达或未启用）时，上传、预览、下载、替换与移除附件不可用，文档登记信息仍可在浏览器缓存中编辑；恢复存储后刷新页面即可继续。
- 上传和替换在保存元数据前会先确保当前工作区已写入项目文件夹；上传新文件失败不会改动原附件记录。
- 文件删除采用“先保存元数据、后清理旧文件”的顺序；清理待办保存在浏览器本地，刷新页面后会继续尝试，但不会自动清理用户手动放进 `documents/` 的未知文件。

## 数据与限制

- **项目数据的主副本在 Host 的项目文件夹中**，默认根目录为 `$DSH_HOME/project-workbench`（未设置 `DSH_HOME` 时为 `~/.dsh/project-workbench`）。可通过插件配置的 `projectsRoot` 改成绝对路径，例如某个 DSH 工作区目录，方便项目文档归档与后续接入工作区管理。
- 目录结构：根目录下每个项目一个文件夹，项目数据保存在该文件夹的 `project.json`，上传的文档原文件保存在该文件夹的 `documents/` 子目录（首次上传附件时自动创建）；工作区级元数据（项目顺序、当前项目 id）保存在根目录的 `workspace.json`。项目文件夹名在首次保存时按「项目编号 + 名称」生成并保持稳定，手动重命名文件夹后仍会通过其中的 `project.json` 识别项目。
- 在界面中删除项目时，该项目的文件夹会移动到根目录的 `_archive/` 下（带时间戳）；用导入覆盖工作区或恢复演示数据时，原有项目文件夹会全部先移入 `_archive/`，再写入新内容，不会直接删除。需要时可以从归档目录手动恢复。
- 浏览器 localStorage（键：`hengtu.workspace.v1`）仍会保存一份缓存作为兜底。升级到文件夹存储后，如果 Host 端还没有数据，首次加载会把浏览器里已有的工作区自动迁移到项目文件夹。
- 缓存旁会记录“是否存在尚未确认写入项目文件夹的修改”。保存失败、离线编辑或标签页在保存途中关闭时，下次加载会优先恢复浏览器缓存中的未保存修改并重新写入项目文件夹；日志会在面板顶部提示。
- 如果 Host 路由或存储目录暂时不可用，界面会提示并回退到浏览器缓存；此时修改不会写入项目文件夹，需要恢复文件存储后刷新页面重试。Host 保存失败时，面板顶部会提供「重试保存」。
- 工作台是本地单用户插件，不提供 Agent 工具、多人实时协作或跨设备同步；每条文档记录支持一个原文件附件，不保留附件历史版本。文档登记信息、附件文件、节点、风险与周边关系都会随项目文件夹一起归档。
- 多标签页或外部修改同一项目文件夹时，Host 会通过 `revision` 乐观锁返回 HTTP `409` 并在面板顶部显示冲突横幅，可选择「重新加载最新数据」或「强制覆盖保存」（不做自动字段级合并）。
- 为安全写入项目文件夹，项目 id 仅接受字母、数字、点、下划线和连字符（最长 64 位）；不符合该格式的旧导入数据会在校验时被拒绝，Host 扫描到这类文件夹时会跳过并在面板提示。
- JSON 导出/导入只包含业务数据，不包含文档附件原文件；需要完整备份请直接归档项目文件夹。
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
- `src/lib/storage.ts`、`src/lib/documents.ts`：浏览器端调用 Host 路由、附件预览分类与文件辅助函数。
- `src/store/WorkspaceContext.tsx`：数据状态、CRUD、异步加载、旧本地缓存迁移、保存队列与回退。
- `src/lib/hierarchy.ts`、`src/lib/project.ts`：父子层级、进度汇总、日期默认值、甘特与健康指标计算。
- `src/lib/validation.ts`：导入/读取数据校验，包括上级节点存在性、循环检测与父节点状态归一化。
- `src/views/`、`src/components/`：界面与交互（含文档附件表单与预览弹窗）；`src/styles/workbench.css` 仅使用 DSH 主题令牌与 `color-mix()` 派生色。
- `client.js`：构建产物，已提交，DSH 直接加载。

## 架构说明

Client 侧仍只使用 DSH 的 `slots` 与 `locale` 服务；React 与 React DOM 由 DSH 浏览器模块表提供，其余依赖在构建时打入 `client.js`。Host 侧通过 `webServer` 注册 `/project-workbench/state`（读取）、`/project-workbench/save`（保存）以及 `/project-workbench/document`（附件上传 / 下载 / 删除）等需要 owner 权限的路由，直接管理项目文件夹；浏览器通过同源 `fetch` 访问。面板关闭或插件禁用不会删除项目数据；Host 路由仅在插件启用时存在，未启用时浏览器回退到本地缓存。更完整的设计说明见 `docs/DESIGN.md`。

## English summary

Open **Project workbench** from the DSH sidebar. It features centered/full-width toggling (`w`), a cross-project **Global focus** view (`g`), and six modules: overview (with a default-expanded interactive Gantt chart and quick-add project todos), progress tracking, hierarchical milestones with automatic parent roll-ups, a clickable 5×5 risk matrix, document records with original-file attachments (upload, preview, download, replace, remove, drag-drop, and clipboard paste), and a stakeholder influence/interest map. Each project is saved in its own Host folder (`project.json` and `documents/` under `$DSH_HOME/project-workbench`, configurable via `projectsRoot`) with SHA-256 `revision` HTTP 409 conflict detection (reload or force overwrite) and `_archive` archiving for removed projects. Browser localStorage keeps a fallback cache and UI preferences (`wideLayout`, `ganttZoom`, `overviewGanttOpen`). JSON export/import carries business data only (not binary attachments). The UI copy is Chinese-first; the panel entry, title, tabs, and header actions follow DSH locale (zh/en). No Agent tools, real-time multi-user sync, or attachment version history are included.

## 许可

MIT

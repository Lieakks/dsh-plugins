# DSH 插件集

给 DeepSeek Harness 的 Web 界面补六个功能：**项目工作台**、**侧边栏账号余额**、**整站皮肤（可换背景图）**、**会话额度消耗**、**侧边栏 Markdown 编辑器**、**输入框润色**。

![整窗效果](docs/screenshots/overview.jpg)

<sub>背景图与玻璃面板来自「皮肤」；左下角红框是侧边栏余额胶囊，输入框下方红框是本会话消耗。</sub>

## 插件一览

| 插件 | 作用 | 出现在 |
|---|---|---|
| [`项目工作台`](dsh-project-workbench) | 在主面板里管项目：层级节点与甘特图、项目文件夹持久化、文档台账与附件、风险矩阵、周边关系地图 | 侧边栏公文包图标 → 主面板 |
| [`账号余额`](dsh-account-balance) | 随时看到账号余额，消耗时浮出增量 | 左侧边栏底部 |
| [`皮肤`](dsh-skins) | 多套配色、自定义背景图、文字对比度 | 设置 → 皮肤 |
| [`额度消耗`](dsh-quota-meter) | 本会话已花多少额度 | 输入框下方 |
| [`Markdown 编辑器`](dsh-markdown-editor) | 在文件预览里直接改 Markdown：所见即所得 / 分栏 / 源码 / 预览 | 右侧边栏文件预览 |
| [`输入润色`](dsh-plugin-input-polish) | 点一下用专用的润色模型把草稿改写得具体可执行，模型与提示词都能改 | 输入框工具行左侧 |

这些插件互相独立，可以只装其中一个（润色与额度消耗会互相配合，见「额度消耗」一节）。各插件的当前版本与变更记录见 [CHANGELOG.md](CHANGELOG.md)。

## 使用

### 账号余额

侧栏底部常驻显示 账户余额，分为充值额度与赠送额度。

- 点击立即刷新，悬停可看充值余额、赠送余额与更新时间
- 页面可见时每 30 秒自动刷新
- 侧栏收窄成图标栏时只留钱包图标，金额在悬停提示里
- 未登录、读取失败都有独立提示，点一下重试

![设置里的账号页](docs/screenshots/settings-account.png)

### 皮肤

设置 → 皮肤，三块内容：

- **配色皮肤**：默认 / 极光青 / 暖沙 / 森林 / 霓虹紫，每套都有浅色和深色两版，跟随「通用设置 → 外观」的明暗选择。
- **背景图**：选本地图片，或粘贴图片链接。
  - 本地图片自动压到最长边 2560；带透明通道的图会保留透明（不再被填黑）
  - 图片链接按原图加载，不占本机存储
  - 可调 `暗化`（蒙层深浅）、`面板通透度`（卡片/侧栏有多透）、`遮罩浓度`（打开设置时背景雾化程度）
- **文字**：`面板明暗` 决定玻璃底是深是浅，`文字配色` 决定文字颜色（自动 / 高对比 / 柔和 / 自定义取色），专治背景图上的灰字看不清。

### 额度消耗

输入框下方显示 `本会话已用额度`，任务运行时自动刷新，任务结束后补读一次。账本由 Host 保存在 `$DSH_HOME/data/quota-meter/ledger.json`（默认 `~/.dsh/data/quota-meter/ledger.json`），刷新页面、换标签页或换浏览器都读同一份数字。

统计方式：账号余额是各会话共用的，所以按"**这段时间里谁在跑**"来分摊——两次读数之间余额下降多少，就记在期间运行过的会话上；充值、退款导致的余额上升不计入消耗，也不会清零已有数字。多个会话同时运行时按会话均分，是估算而不是账单。

- **持久账本**：按账号分桶保存；退出登录、余额读取失败或 Host 重启都不会清掉已记录的数字。旧版浏览器账本会在浏览器第一次连接新 Host 账本时自动迁移，会话的统计起始时间一并回填。
- **子智能体**：它本身是一个独立会话，但消耗一律归到**派发它的会话**，不会为看不见的子会话立账。
- **迟到结算**：余额在运行结束之后才扣款时，5 分钟内到达的这笔会补记给最近运行过的会话。
- **长时间未观测**：超过 5 分钟没有读数（Host 停着，或没有客户端/运行中的会话在轮询），期间的变化不猜归属，直接以当前余额作为新基准。
- **未归属**：确实无法归属的下降（陌生会话在跑、润色没发出结束信号等）不丢，累计到「未能归属到会话」里，只在悬停提示中显示，用来和账号实际变化对账。

**与润色插件的配合**：如果装了 `@lieakks/dsh-plugin-input-polish`（输入框左侧的润色按钮），它调用模型时会在页面内广播 `dsh:spend-source` 事件，额度插件据此把这段消耗记到**发起润色的那个会话**上并转发给 Host，其它会话不受影响。额度插件只在宿主插件清单确认该插件存在时才注册这个监听；清单读不到时按"存在"处理，避免静默失效。页面开着时启用润色插件，需要刷新一次页面才会开始统计。

### Markdown 编辑器

在右侧边栏预览 Markdown 时直接编辑，四种模式随时切换（会记住上次的选择）：

- **所见即所得**：内置 Vditor 的即时渲染模式，接近 Typora——在渲染结果上直接改，输入 `# `、`**`、`- ` 这类语法时当场成形。
- **分栏**：左源码、右实时渲染（插件自己的渲染器）。
- **源码 / 预览**：各看一边。

Ctrl/Cmd+S 或「保存」写回同一个文件；磁盘文件被改动时按钮变成「覆盖保存」，检测到外部修改会提示并可重新加载。文章开头的 YAML frontmatter 会原样保留；相对路径与本地图片按源文件所在目录经鉴权文件路由显示。

编辑器运行时（Vditor，MIT 协议）随插件放在 `vendor/` 目录、由插件本地提供，**不访问 CDN**。

### 输入润色

输入框工具行左侧（附件、权限、计划控件之后）多一个「润色」按钮。

- 点击后由一个**专用的润色模型**结合本会话最近的对话，把草稿改写得更具体、更可执行；结果写回同一个输入框，发送前自己再检查一遍
- 润色模型、思考档位、系统提示词都在 设置 → 通用 → **输入润色模型** 里改；默认 `deepseek-flash` 配 `low`，**不占用也不拖慢你的主对话模型**。提示词预填内置版本，留空或点「恢复默认」就还原
- 任务跑在 Host 侧：切到别的会话、离开对话界面都不会中断，回到该会话时自动把结果写回草稿（前提是这期间草稿没被改动过）
- 转圈时再点一下按钮 = 取消

### 项目工作台

侧边栏的公文包图标打开一个原生主面板工作台，六个标签页分别是：

- **项目总览 / 进度追踪**：按节点权重计算综合进度，对照计划基线看走势；用滑块或 ±5% 步进更新末级节点完成度，自动记录每日快照并预测完成时间。进度页里可以**展开节点甘特图**，按层级缩进查看各节点的起止日期、状态、逾期与完成度。
- **项目节点 / 风险管理**：任意节点可添加子节点，父节点自动汇总进度与状态；支持折叠/展开、筛选、移动上级和级联删除；新节点开始日期默认衔接上一节点结束日期。用 5×5 风险矩阵管理概率、影响、等级、应对策略与责任人。
- **项目文档 / 周边关系**：登记文档元数据与外部链接；可把原文件上传到项目文件夹的 `documents/` 子目录，并在线预览 PDF、常见图片和文本文件、下载、替换或移除附件；维护周边角色的影响力、关注度、立场与沟通策略（带关系地图）。
- **项目文件夹持久化**：项目数据默认保存到 Host 的项目文件夹（每个项目一个 `project.json`、上传附件在 `documents/`，根目录 `workspace.json` 记录项目顺序与当前项目）；可用插件配置 `projectsRoot` 修改存储根目录，移除/替换的项目文件夹（含附件）归档到 `_archive/`；旧 localStorage 数据会自动迁移，浏览器保留缓存作为兜底。
- 支持多个项目、新建/编辑/删除项目、JSON 导入导出和演示数据恢复；首次打开自带两个演示项目。
- 数据持久化、归档规则与限制详见 [插件 README](dsh-project-workbench/README.md)。

## 安装

前提：已安装 DeepSeek Harness，并能使用插件管理器（`plugin_manager`）。

### 方式一：按包名安装（推荐）

```
plugin_manager install_bundle target=@lieakks/dsh-account-balance
plugin_manager install_bundle target=@lieakks/dsh-skins
plugin_manager install_bundle target=@lieakks/dsh-quota-meter
plugin_manager install_bundle target=@lieakks/dsh-markdown-editor
plugin_manager install_bundle target=@lieakks/dsh-plugin-input-polish
plugin_manager install_bundle target=@lieakks/dsh-project-workbench
```

### 方式二：克隆仓库后按本地目录安装

```
plugin_manager install_bundle target=<本仓库路径>/dsh-account-balance
plugin_manager install_bundle target=<本仓库路径>/dsh-skins
plugin_manager install_bundle target=<本仓库路径>/dsh-quota-meter
plugin_manager install_bundle target=<本仓库路径>/dsh-markdown-editor
plugin_manager install_bundle target=<本仓库路径>/dsh-plugin-input-polish
plugin_manager install_bundle target=<本仓库路径>/dsh-project-workbench
```

六个插件两种方式装的是同一份代码：方式一取 npm 上的发布包，方式二用 `link:` 指向你的克隆目录（改代码立刻生效，适合自己改插件）。装完刷新页面即可看到效果；插件的开关在 设置 → 插件 里。

## 作为插件索引源

仓库根目录的 [index.json](index.json) 是插件市场索引（格式 1），列出六个插件的 npm 版本、分类和兼容范围；DSH 的 Discover 直接读它。

在 DSH 里打开 **插件 → Discover → 添加索引源**，粘贴下面任意一个地址：

- Git 仓库（读取默认分支根目录的 `index.json`）：`https://github.com/Lieakks/dsh-plugins`
- 直接 JSON 地址：`https://raw.githubusercontent.com/Lieakks/dsh-plugins/main/index.json`

`index.json` 随仓库维护：**每次发布新版本**都要在对应插件下补一条 `versions`（`version`、`publishTimestamp`、`engines.dsh` 与包内保持一致），否则市场里看到的还是旧版本。分类、标签等 id 在 `metadata` 里声明。

## 修改后重新安装

改代码后必须重装一次，浏览器才会加载新的客户端包：

```
plugin_manager remove_bundle  target=@lieakks/dsh-account-balance
plugin_manager install_bundle target=<本仓库路径>/dsh-account-balance
```

（只改 `index.js` 这类 Host 端代码时无需重装；本地目录安装的插件改了 `client.js` 后按上面命令重装或重新组合。）

如果装的是 npm 发布包，不走上面这两条命令，直接在 设置 → 插件 里卸载重装即可。

Markdown 编辑器多一个构建步骤：它改的是 `dsh-markdown-editor/src/client.js`，需要先编译出 `client.js` 再重装：

```
cd dsh-markdown-editor/build
npm install      # 首次需要
node build.mjs
```

项目工作台也一样，改完 `src/` 后需要重新构建客户端包：

```
cd dsh-project-workbench
npm install
npm run build
```

## 版本与发版

插件版本以各自目录里的 `package.json` 的 `version` 为准，变更记录见 [CHANGELOG.md](CHANGELOG.md)。

- 单个插件发布：`git tag -a <短名>-v<版本> -m "<说明>"`，例如 `markdown-editor-v1.1.0`（短名即去掉 `dsh-` 前缀的目录名）
- 整套快照：`git tag -a v<版本> -m "<说明>"`（历史标签 `v0.1.0` – `v0.6.0` 即此含义）
- 发版前先把该插件的 `version` 升上去、在 CHANGELOG 补一节；只改代码不升版本，不算一次发布
- 兼容性：`engines.dsh` 只写验证过的窗口。账号余额、皮肤、Markdown 编辑器、输入润色当前是 `>=0.2.2-rc.5 <0.3.1-0`（覆盖 0.2.2 / 0.2.3 / 0.3.0 三条补丁线，实测 0.2.2-rc.3、0.2.2-rc.5、0.2.3-alpha.3、0.3.0-rc.1）；项目工作台在 `0.3.0-rc.2` 上验证，声明为 `>=0.3.0-rc.2 <0.3.1-0`，1.1.0 起依赖 Host 的 `webServer` 路由与可写项目目录；额度消耗也在 `0.3.0-rc.2` 上验证，声明为 `>=0.3.0-rc.2 <0.3.1-0`，1.1.0 起账本落 Host，依赖 Host 路由、`sessions` 与 `deepseekAccount` 服务和可写数据目录。DSH 跨补丁线后先在新版本上验证，再放宽上界并发布
- 上 npm：`npm publish`，版本号必须递增（发过的版本不能重发）；六个包都在 `@lieakks/` 这个 scope 下。

## 说明

- 账号余额、皮肤只用浏览器本地存储（`localStorage` / IndexedDB），不上传图片、不联网保存数据；额度消耗的账本由 Host 写到 `$DSH_HOME/data/quota-meter/ledger.json`，浏览器只保留旧账本的迁移备份和迁移标记；Markdown 编辑器只读写当前会话工作区里的文件，不联网。
- 项目工作台把项目数据与上传的文档原文件写入 Host 上按项目划分的文件夹（默认 `$DSH_HOME/project-workbench`，可在插件配置 `projectsRoot` 中改为其他绝对路径，例如某个工作区下的目录）：`project.json` 保存项目与文档登记信息，`documents/` 保存附件原文件；浏览器 localStorage 保留缓存、未保存修改的恢复标记和旧附件清理待办。项目数据不会自动发给助手或跨设备同步；JSON 导出/导入不包含附件原文件。
- 输入润色会把**当前草稿**和本会话**最近 12 条消息**（合计不超过 6000 字符）发给设置里选定的模型服务；这次请求不写入会话日志，也不进对话历史。不想发就把该插件关掉。
- Markdown 编辑器内置的 Vditor 为 MIT 协议，版权与第三方库清单见该插件目录下的 `THIRD-PARTY-NOTICES.md`。
- 余额通过 Harness 自带的账号接口读取，浏览器侧拿不到登录凭据。
- 皮肤、壁纸、文字配色按浏览器保存，换浏览器或清缓存会回到默认。

## 已知限制

- 背景图依赖界面用 `--dsw-alias-bg-base` 铺画布，个别自带不透明底色的区域不会透出图片。
- 远程图片若不允许跨域读取，无法测量亮度，此时「自动」文字配色退化为跟随外观明暗。
- 窄窗口（<768px）下设置面板铺满视口，不参与浮层雾化。
- Markdown 编辑器只能编辑当前会话工作目录里已存在的 Markdown 文件（不新建、单文件上限 2 MiB），且只对运行中的会话可保存。
- 所见即所得模式保存时按编辑器自己的序列化写回，列表符号、表格对齐等可能被规范化；需要逐字节保真时请切到「源码」。
- 输入润色：草稿含 `@` 引用时按钮不可用（替换整段会丢掉引用），草稿上限 4000 字符；润色期间草稿被改动或已发送时，结果会被丢弃而不是覆盖。
- 输入润色：模型 id 来自账号侧动态下发的目录，换 provider 或该模型下线后会提示「润色模型不可用」，需要到 设置 → 通用 重新选一个。
- 输入润色：每次点击都是一次额外的模型请求（默认低思考档位），消耗计入发起它的会话。
- 项目工作台：Host 文件存储依赖 DSH Web 的 `webServer` 路由与可写目录；每条文档记录支持一个原文件附件（默认单文件上限 25 MB），不保留附件历史版本；PDF、常见图片与 512 KB 内的文本可在线预览，Office 等其余格式只提供下载；不含 Agent 工具、多人协作或跨设备同步。建议同一时间只在一个标签页中编辑同一工作区；多标签页没有冲突合并，后保存的整份快照会覆盖先保存的内容。界面内容以中文为主，入口/标题/标签页跟随 DSH 语言（中/英文）。

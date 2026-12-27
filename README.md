# CS Demo Hub

**一场 Demo，一部高光片。** 在 Windows 上查找 CS2 比赛、下载录像，按选手筛出多杀和残局。用高光工坊录制第一视角和电影镜头，在本机完成剪辑，或把素材交给剪映和达芬奇继续精剪。

[下载 Windows 安装包](https://github.com/huof2034/cs-demo-hub/releases/latest) · [版本记录](https://github.com/huof2034/cs-demo-hub/releases) · [反馈问题](https://github.com/huof2034/cs-demo-hub/issues) · [高光工坊使用说明](docs/Studio.md)

[![CS Demo Hub 横版发布片封面，一场 Demo，一部高光片。点击下载有声完整版](docs/media/launch-cover.png)](https://github.com/huof2034/cs-demo-hub/releases/download/v2.2.1/CS-Demo-Hub-Launch.mp4)

[下载有声宣传片 · 44 秒 · 1080p](https://github.com/huof2034/cs-demo-hub/releases/download/v2.2.1/CS-Demo-Hub-Launch.mp4)　·　[16:9 封面](docs/media/launch-cover.png)　·　[4:3 封面](https://github.com/huof2034/cs-demo-hub/releases/download/v2.2.1/Cover-4x3.png)　·　[3:4 封面](https://github.com/huof2034/cs-demo-hub/releases/download/v2.2.1/Cover-3x4.png)

<details>
<summary>在本页播放宣传片（静音循环预览）</summary>

![从选手检索、高光筛选和 Codex 编排，到剪映草稿与六段实战镜头](docs/media/launch-preview.webp)

片中从 KSCERATO 的 4 份本地录像中筛出 11 段高光，交给 Codex 选出 6 段。界面经过调色，剪映时间线为演示动画。基础筛选可在本地完成，Codex 和外部剪辑软件为可选功能。

</details>

## 2.2.1 更新

- 生成剪映草稿前可预览名称。Hub 会处理不兼容的字符，遇到同名草稿会自动加编号。
- 修复素材时长取整导致的末帧越界。仅对受影响的片段收短一帧，原视频保持不变。
- 草稿写入后若没有自动打开，回到剪映首页，再点「打开上次草稿」。无需重复生成草稿或调用 Codex。

[本版更新说明](docs/RELEASE_NOTES.md) · [历史版本](docs/CHANGELOG.md)

## 2.2.0 更新

高光工坊的「导出与队列 → 交给剪辑软件」可以把已完成的录制任务或本地 MP4 写入剪映或达芬奇。选择目标、来源和「Codex 设计剪辑」或「保留现有顺序」，确认片段顺序、每段时长和总时长后再写入。剪映创建独立草稿，达芬奇在当前打开的工程中新建时间线。写入前需要本机已安装对应 MCP；剪映自动打开需要登录剪映，达芬奇需要先运行 `resolve_mcp_bridge`。该功能只生成可编辑工程，不代替最终导出。

## 2.1.0 更新

在高光工坊的「存储管理」中查看项目占用、迁移素材或清理缓存。挑选高光时可选赛事精选、纯第一视角、电影回放或极速连杀。录制前会估算磁盘空间。修复多地图批量删除残留记录，增加到期提醒与原件保护。

## 功能

![CS Demo Hub 界面](docs/界面预览.png)

### 比赛、下载与回放

- 最近 168 小时已结束比赛；支持战队与赛事名称筛选。
- 关注多支战队，首页优先显示其最近比赛。
- 浏览进行中与历史 CS2 赛事，支持名称、年份和月份查找；赛事内完整比赛不受首页七天限制。
- 战队/赛事搜索带本地联想：输入部分字母就能从已缓存名称中选择；搜索走页内请求与缓存，重复搜索几乎即时。
- 本地 Demo 库支持多选（含全选）删除与收藏；默认保留 15 天，可调整，收藏的 Demo 永久保存。
- 默认 4 连接分段下载，不支持 Range 时回退单连接；支持暂停、重启后续传。
- 解压 RAR、ZIP、7z，识别各地图 Demo，集中管理本地回放。
- 从本地库启动 CS2 并请求播放；游戏已运行时提供控制台命令。
- 启动检查 GitHub Releases，用户确认后下载，下载完成后手动重启安装。

### 高光工坊

- 导入本地录像、ZIP/RAR/7z 压缩包或监控目录，按内容去重；可以从本地库导入已下载录像。
- 按昵称、SteamID64 或 HLTV 档案查找选手，结合最近三个月的公开比赛、回合和击杀事件挑选高光。
- 本地规则可完成分镜、节奏和基础剪辑；也可以配置 Codex 订阅或 OpenAI 兼容服务，由模型在本地校验后修改结构化时间线。
- 支持多段视频预览、入点/出点、速度、音量、轻调色、配乐和音乐节拍对齐；时间线自动保存、可撤销，并可保存多个版本。
- 第一视角和电影机位录制，支持 HUD、准星、跟拍、侧拍、推进、环绕、固定机位和自定义关键帧。自动运镜会检查地图几何与其他玩家位置，无法通过时回退第一视角。
- 使用 HLAE + FFmpeg 离线录制；预览、成片、独立第一视角、运镜素材和 120 fps 慢放素材按需输出。首次使用会下载并校验组件，游戏必须处于关闭状态，并请仅在离线回放中使用。
- AI 密钥由 Electron `safeStorage` 加密保存；每次调用外部 API 和发送审片画面都单独确认。模型只接收去标识的剪辑上下文，不上传 Demo、音频或完整视频。
- 在「导出与队列 → 交给剪辑软件」把已完成录制任务或本地 MP4 交给剪映或达芬奇继续编辑。可由 Codex 重新设计剪辑顺序，也可保留现有顺序；写入前显示片段顺序和时长。剪映生成独立草稿，达芬奇在当前工程中新建时间线。
- 剪映和达芬奇是可选的本机目标，需要本机已安装并运行相应的 MCP 组件（不由 CS Demo Hub 安装包分发）。剪映自动打开需要登录剪映；达芬奇需要在启动后手动运行桥接脚本。
- 提供本机 MCP 接口，供本机客户端读取项目、挑选高光、修改时间线、混音和请求录制。录音、审片和修改都需要用户确认。详见[高光工坊使用说明](docs/Studio.md)。

## 安装

需要 Windows 10/11 x64、Google Chrome、Steam 和已安装的 Counter-Strike 2。高光工坊的自动机位几何检查需要 .NET 10 运行时，未安装时会安全回退第一视角；HLAE 和 FFmpeg 会在首次使用时按固定来源和 SHA-256 下载。当前安装包未做代码签名。

从 [Releases](https://github.com/huof2034/cs-demo-hub/releases/latest) 下载 `CS-Demo-Hub-Setup-2.2.1-x64.exe`，安装时可选择位置。默认覆盖升级旧版安装目录。剪映和达芬奇目标需要本机另行安装对应的 MCP 组件，安装包不包含这些组件。

**1.1.0 及以上版本可以在软件内检查并安装正式版更新。** 1.0.3 及以前版本没有自动更新模块，需要手动安装一次新版。覆盖安装会保留设置、下载记录、Demo 文件和高光工坊数据。推荐继续使用原安装位置。

## 使用

1. 首次打开自动检测 Chrome、Steam、CS2。路径未找到时在设置中选择。
2. 读取 HLTV 默认在后台进行。需要人工验证时显示专用 Chrome，确认实际比赛内容加载后从屏幕和任务栏隐藏；验证后的普通 Chrome 保持同一进程和会话，继续取数。会话凭据在网站认可的有效期内复用，过期或网站再次要求验证时重新显示窗口。软件使用独立浏览资料。
3. 在侧栏管理支持的队伍；从首页或赛事页打开比赛详情，确认 Demo 是否可下载。战队与赛事搜索支持输入部分字母的本地联想，选中即可直接关注或打开赛事。
4. 首次下载选择保存目录。整场压缩包下载后自动解压，地图文件进入本地 Demo 库。
5. CS2 未运行时点击地图的“播放”。软件使用 `-insecure -novid +playdemo` 启动回放；**看完请退出并正常重启 CS2，再进行匹配**。本地库支持勾选多个 Demo 后一起删除，也可以收藏常用回放。
6. CS2 已运行时，软件提示先退出，或复制 `playdemo` 命令在游戏控制台执行。不会自动结束游戏。
7. 高光工坊的使用步骤见[高光工坊使用说明](docs/Studio.md)：导入录像 → 挑选高光 → 预览与精剪 → 导出与队列。

软件打开时每 30 分钟刷新最近比赛，时间按北京时间显示；关闭后停止联网和下载。退出时下载安全暂停，解压等待完成，下次打开可以继续。

## 软件更新

启动约 8 秒后检查正式版本，也可在“设置 → 软件更新”点击检查。

- 发现新版本时显示提示，**不会自行下载**。
- 点击“下载更新”后显示进度；完整安装包经 `electron-updater` 校验。
- 下载完成点击“重启安装”。如有 Demo 下载、解压或工坊任务，先提示并安全收尾。
- 普通退出不会自动安装。更新保留安装位置、关注队伍、下载记录、原 Demo 和工坊数据。
- 检查或下载失败可重试，也可从版本记录页面手动下载安装包。
- 更新只检查正式版本；测试版、开发版不会进入正式更新通道。

更新源是本仓库的公开 GitHub Releases，不需要在客户端保存 GitHub 令牌。GitHub 网络不可达时更新会失败，原版本仍可使用。

## 文件与数据

- 设置、关注、缓存、下载任务、高光工坊项目/服务/历史任务：`%APPDATA%\CS Demo Hub\hub.sqlite`。
- 错误日志：`%APPDATA%\CS Demo Hub\logs\app.log`。
- HLTV 浏览器会话：`%APPDATA%\CS Demo Hub\hltv-browser`。
- 工坊托管的素材副本、录制缓存、解析器分析缓存和 HLAE/FFmpeg 组件：默认在 `%LOCALAPPDATA%\CSDH-Studio`；托管的素材和录制缓存可在「存储管理」迁移。交给剪映的媒体副本和裁剪计划保存在工坊数据目录的 `Editor` 子目录。
- 工坊导出默认在系统视频目录下的 `CS Demo Hub`，可在工坊中指定。
- Demo 位于所选目录的 `matches` 子目录。默认保留 15 天（设置中可改为 7–365 天或关闭自动清理）；过期且未收藏的 Demo 会在启动时、每 6 小时以及修改保留期后清理，并写入应用日志。收藏的 Demo 永久保存，也可在本地库多选删除。更改保存目录仅影响新任务。
- 播放时在 CS2 的 `game/csgo` 根目录暂存自身命名的 Demo，优先硬链接；游戏退出并经过宽限期后只清理自身暂存，原文件保留。
- 普通卸载默认保留数据和下载文件。

从带 MSIX 打包身份的终端启动时，Windows 可能重定向 AppData 到该包的 LocalCache，从而与正常双击启动使用不同数据目录。日常使用建议从安装后的快捷方式启动。

## 已知限制

- 只面向 CS2，不包含 CS:GO 历史比赛支持。历史 Demo 可能不兼容当前游戏版本。
- HLTV 页面结构、网站验证、网络与下载源状态均可能影响读取和下载；软件不绕过验证码。网站决定验证是否有效，软件不承诺永久免验证或自动完成需要人工操作的验证码。
- “有 Demo”筛选只包含已读取详情并确认有下载链接的比赛。
- `CS_DEMO_DOWNLOAD_CONNECTIONS=1..8` 可覆盖下载连接数，1 表示单连接。多连接速度取决于网络及源站。
- 工坊录制要求关闭 CS2、Steam 已登录，且游戏与 HLAE 版本兼容；建议先复制项目，在专用离线回放中制作。自动机位无法保证所有采样点之间均无遮挡，烟雾、动态道具和自定义关键帧需要查看样片。
- AI 剪辑结果依赖所选模型与用户填写的服务信息，模型输出只作为经过本地校验的建议；费用以服务商为准。不会自动充值或切换服务。
- 剪映、达芬奇集成只负责生成可继续编辑的工程。剪映官方 MCP 只用于查找和打开工程，不提交需要剪映积分的 AI 任务；自动打开需要已登录剪映。达芬奇需要在每次启动后手动运行 `resolve_mcp_bridge`。当前仅支持 24、25、30、50、60 FPS 的恒定帧率 MP4，目标软件仍需人工检查和最终导出。
- MCP 面向本机可信环境，管道不提供跨机访问；共享或不可信系统上建议不启用。
- 无云端同步、赛事提醒或自动下载关注队伍比赛。

## 开发

构建环境为 Windows x64、Node.js 24、npm、Go 1.27.5 和 .NET 10 SDK。安装依赖并构建两个本机助手：

```powershell
npm ci
node node_modules/electron/install.js
npm run build:parser
npm run build:map
npm run build
```

主要验证命令：

```powershell
npm test                 # 解析、存储、路径、分段、更新状态、工坊剪辑与 HUD
npm run test:downloads   # 本地 HTTP 下载与续传、完整性、安全解压
npm run smoke
npm run test:visual      # 隔离数据下检查窗口与页面
npm run test:browser     # 专用 Chrome 的显示、彻底隐藏与会话保留
npm run test:studio      # 隔离数据下检查高光工坊界面与 MCP
npm run dist             # 生成 NSIS 安装包、blockmap、latest.yml，不发布
npm run test:packaged
npm run test:updates     # 独立应用 ID，实际测试两个 NSIS 版本的下载和安装
```

`test:updates` 会构建并安装两个独立测试版本，通过本机 loopback 更新源升级，然后卸载测试应用；不使用生产安装目录或正式数据库。它可能耗时数分钟。`test:installer` 检测到正式安装时会跳过，以保护已有安装。

`test:studio` 默认只使用隔离测试数据，不启动游戏。需要真实录像或录制时，按 `docs/Studio.md` 的测试说明显式设置 `HS_TEST_DEMO` 等环境变量。隔离测试资料位于 `.test-data`，不要上传。`CS_DEMO_TEST_DATA`、`CS_DEMO_NO_AUTO_REFRESH=1`、`CS_DEMO_NO_AUTO_UPDATE=1` 供测试使用。

## 发布维护

保持 `build.appId`（`top.huof2034.csdemo`）和 `productName`（`CS Demo Hub`）稳定，避免升级时变成另一款应用。高光工坊与正式版共用数据目录；不要把应用名改回 Beta。

1. 修改 `package.json` 版本及 `docs/RELEASE_NOTES.md`，执行测试和 `npm run dist`。
2. 提交源码并推送 `main`。本机需已通过 GitHub CLI 登录，具有仓库发布权限。
3. 运行 `npm run release`，脚本核对版本与安装包 SHA-512，生成源码 ZIP 和 SHA-256 清单，再上传完整草稿并发布为 Latest。

每次 Release 必须同时保留安装包、`.blockmap`、`latest.yml` 和源码 ZIP。不要把已发布的同版本安装包替换为其他内容；后续修改递增版本号。发布后确认 `v<version>` Release 为 `draft=false`、`prerelease=false`，且 `latest.yml` 指向的新安装包 SHA-512 与 GitHub 资产一致。

代码采用 MIT 许可。内置 7-Zip 的许可见 [第三方声明](THIRD-PARTY-NOTICES.md)。战队、赛事名称和标识属于各自权利人。项目与 HLTV.org、Valve、Google 无隶属关系。

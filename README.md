# CS Demo Hub

Windows 上的 CS2 比赛 Demo 下载与回放工具。浏览 HLTV 比赛、关注战队、按赛事查找比赛，下载后在本机 CS2 中播放。

[下载 Windows 安装包](https://github.com/huof2034/cs-demo-hub/releases/latest) · [版本记录](https://github.com/huof2034/cs-demo-hub/releases) · [反馈问题](https://github.com/huof2034/cs-demo-hub/issues)

![CS Demo Hub 界面](docs/界面预览.png)

## 功能

- 最近 168 小时已结束比赛；支持战队与赛事名称筛选。
- 关注多支战队，首页优先显示其最近比赛。
- 浏览进行中与历史 CS2 赛事，支持名称、年份和月份查找；赛事内完整比赛不受首页七天限制。
- 战队/赛事搜索带本地联想：输入部分字母就能从已缓存名称中选择；搜索走页内请求与缓存，重复搜索几乎即时。
- 本地 Demo 库支持多选（含全选）删除与收藏；默认保留 15 天，可调整，收藏的 Demo 永久保存。
- 默认 4 连接分段下载，不支持 Range 时回退单连接；支持暂停、重启后续传。
- 解压 RAR、ZIP、7z，识别各地图 Demo，集中管理本地回放。
- 从本地库启动 CS2 并请求播放；游戏已运行时提供控制台命令。
- 启动检查 GitHub Releases，用户确认后下载，下载完成后手动重启安装。

## 安装

需要 Windows 10/11 x64、Google Chrome、Steam 和已安装的 Counter-Strike 2。

从 [Releases](https://github.com/huof2034/cs-demo-hub/releases/latest) 下载 `CS-Demo-Hub-Setup-1.5.0-x64.exe`，安装时可选择位置。当前安装包未做代码签名。

**1.0.3 及以前版本没有自动更新模块，需要手动安装一次新版；1.1.0 及以上版本可在软件内更新。** 覆盖安装保留设置和下载文件。推荐继续使用原安装位置。

## 使用

1. 首次打开自动检测 Chrome、Steam、CS2。路径未找到时在设置中选择。
2. 读取 HLTV 默认在后台进行。需要人工验证时显示专用 Chrome，确认实际比赛内容加载后从屏幕和任务栏隐藏；验证后的普通 Chrome 保持同一进程和会话，继续取数。会话凭据在网站认可的有效期内复用，过期或网站再次要求验证时重新显示窗口。软件使用独立浏览资料。
3. 在侧栏管理支持的队伍；从首页或赛事页打开比赛详情，确认 Demo 是否可下载。战队与赛事搜索支持输入部分字母的本地联想，选中即可直接关注或打开赛事。
4. 首次下载选择保存目录。整场压缩包下载后自动解压，地图文件进入本地 Demo 库。
5. CS2 未运行时点击地图的“播放”。软件使用 `-insecure -novid +playdemo` 启动回放；**看完请退出并正常重启 CS2，再进行匹配**。本地库支持勾选多个 Demo 后一起删除，也可以收藏常用回放。
6. CS2 已运行时，软件提示先退出，或复制 `playdemo` 命令在游戏控制台执行。不会自动结束游戏。

软件打开时每 30 分钟刷新最近比赛，时间按北京时间显示；关闭后停止联网和下载。退出时下载安全暂停，解压等待完成，下次打开可以继续。

## 软件更新

启动约 8 秒后检查正式版本，也可在“设置 → 软件更新”点击检查。

- 发现新版本时显示提示，**不会自行下载**。
- 点击“下载更新”后显示进度；完整安装包经 `electron-updater` 校验。
- 下载完成点击“重启安装”。如有 Demo 下载或解压，先提示并安全收尾。
- 普通退出不会自动安装。更新保留安装位置、关注队伍、下载记录与原 Demo。
- 检查或下载失败可重试，也可从版本记录页面手动下载安装包。

更新源是本仓库的公开 GitHub Releases，不需要在客户端保存 GitHub 令牌。GitHub 网络不可达时更新会失败，原版本仍可使用。

## 文件与数据

- 设置、关注、缓存、任务记录：`%APPDATA%\CS Demo Hub\hub.sqlite`。
- 错误日志：`%APPDATA%\CS Demo Hub\logs\app.log`。
- HLTV 浏览器会话：`%APPDATA%\CS Demo Hub\hltv-browser`。
- Demo 位于所选目录的 `matches` 子目录。默认保留 15 天（设置中可改为 7–365 天或关闭自动清理）；过期且未收藏的 Demo 会在启动时、每 6 小时以及修改保留期后清理，并写入应用日志。收藏的 Demo 永久保存，也可在本地库多选删除。更改保存目录仅影响新任务。
- 播放时在 CS2 的 `game/csgo` 根目录暂存自身命名的 Demo，优先硬链接；游戏退出并经过宽限期后只清理自身暂存，原文件保留。
- 普通卸载默认保留数据和下载文件。

从带 MSIX 打包身份的终端启动时，Windows 可能重定向 AppData 到该包的 LocalCache，从而与正常双击启动使用不同数据目录。日常使用建议从安装后的快捷方式启动。

## 已知限制

- 只面向 CS2，不包含 CS:GO 历史比赛支持。历史 Demo 可能不兼容当前游戏版本。
- HLTV 页面结构、网站验证、网络与下载源状态均可能影响读取和下载；软件不绕过验证码。网站决定验证是否有效，软件不承诺永久免验证或自动完成需要人工操作的验证码。
- “有 Demo”筛选只包含已读取详情并确认有下载链接的比赛。
- `CS_DEMO_DOWNLOAD_CONNECTIONS=1..8` 可覆盖下载连接数，1 表示单连接。多连接速度取决于网络及源站。
- 无云端同步、赛事提醒或自动下载关注队伍比赛。

## 开发

Node.js 24、npm，在 Windows 上构建：

```powershell
npm ci
# 如 Electron 安装脚本未运行：
node node_modules/electron/install.js
npm run dev
```

主要验证命令：

```powershell
npm test                 # 解析、存储、路径、分段、更新状态
npm run test:downloads   # 本地 HTTP 下载与续传、完整性、安全解压
npm run build
npm run smoke
npm run test:visual      # 隔离数据下检查窗口与页面
npm run test:browser     # 专用 Chrome 的显示、彻底隐藏与会话保留
npm run dist            # 生成 NSIS 安装包、blockmap、latest.yml，不发布
npm run test:packaged
npm run test:updates     # 独立应用 ID，实际测试两个 NSIS 版本的下载和安装
```

`test:updates` 会构建并安装两个独立测试版本，通过本机 loopback 更新源升级，然后卸载测试应用；不使用生产安装目录或正式数据库。它可能耗时数分钟。`test:installer` 检测到正式安装时会跳过，以保护已有安装。

隔离测试资料位于 `.test-data`，不要上传。`CS_DEMO_TEST_DATA`、`CS_DEMO_NO_AUTO_REFRESH=1`、`CS_DEMO_NO_AUTO_UPDATE=1` 供测试使用。

## 发布维护

保持 `build.appId` 和 `productName` 稳定，避免升级时变成另一款应用。

1. 修改版本及 `docs/RELEASE_NOTES.md`，执行测试和 `npm run dist`。
2. 提交源码并推送 `main`。本机需已通过 GitHub CLI 登录，具有仓库发布权限。
3. 运行 `npm run release`，脚本核对版本与安装包 SHA-512，生成源码 ZIP 和 SHA-256 清单，再上传完整草稿并发布。

每次 Release 必须同时保留安装包、`.blockmap` 和 `latest.yml`。不要把已发布的同版本安装包替换为其他内容；后续修改递增版本号。

代码采用 MIT 许可。内置 7-Zip 的许可见 [第三方声明](THIRD-PARTY-NOTICES.md)。战队、赛事名称和标识属于各自权利人。项目与 HLTV.org、Valve、Google 无隶属关系。

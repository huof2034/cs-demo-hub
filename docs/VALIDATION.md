# 验证记录

## 1.1.0（历史记录）

2026-11-15，Windows 11 x64，Node.js 24.19.0，Electron 45.3.2。

| 检查 | 结果 |
| --- | --- |
| 核心测试 | 36 项通过，包括更新提示后才下载、下载重试、重复操作合并、安装前状态校验 |
| 类型与构建 | TypeScript 与 electron-vite 通过 |
| 下载集成 | 并发 Range、暂停后新实例续传、SHA-256 逐字节完整性、单连接回退、安全解压等通过 |
| 界面 | 标题区、最大化/恢复、1080×720 无横向溢出；真实比赛缓存中的原始队徽保留 |
| 桌面冒烟 | 首页、本地库、设置、支持队伍及本机路径检测通过 |
| 打包后 | 两次启动与设置保留、完整赛事界面、RAR/RAR5 组件通过 |
| 更新安装 | 独立应用 ID 和安装目录，本机 HTTP 更新源，实际 NSIS 0.0.1 → 0.0.2：校验下载、安装、重启、安装位置与设置保留全部通过 |

更新安装测试使用同一业务构建，测试专用引导只固定隔离数据目录，防止 Windows 安装后经用户 Shell 重启时丢失环境变量；不替换正式安装或正式数据库。测试应用完成后卸载。

本轮只修改外观与软件更新。没有重新启动 CS2 或重复下载整场 HLTV Demo。已有自动播放和分段下载实现保留；历史 Demo 兼容性与 HLTV 网站验证仍取决于游戏版本和源站。

## 正式发布后的 GitHub 更新源验收（2026-11-15 20:02）

用**正式打包安装版**（`D:\CS Demo Hub`，FileVersion 1.1.0，`resources/app-update.yml` 指向 `huof2034/cs-demo-hub`）对真实 GitHub Releases 完成检查：

| 检查 | 结果 |
| --- | --- |
| 发布状态 | `v1.1.0` release 公开、`draft=false`、`prerelease=false`，tag 与 `main` 提交 `29884a3` 一致 |
| 发布资产 | 安装包、`.blockmap`、`latest.yml`、源码 ZIP、`SHA256SUMS-1.1.0.txt` 均为 `uploaded`；资产 sha256 与本地文件逐一相符 |
| 更新清单一致性 | 发布页 `latest.yml` 的 sha256 = 本地 `latest.yml`；其中 `sha512` = 已发布安装包的 sha512（`54gD+nkE…`），大小 127,880,120 字节 |
| 启动自动检查 | 安装版启动约 8 秒后自动检查，返回 `latest`（`update-not-available` 只会在成功读取清单后触发） |
| 设置页手动检查 | 通过 Electron 调试端口调用 `window.hub.checkUpdate()`，1.4 秒返回 `latest`；界面显示“当前已是最新版本 · 当前 v1.1.0” |
| 覆盖升级 | 从 1.0.3 用 1.1.0 安装包覆盖安装（`/S /D=D:\CS Demo Hub`）成功；Falcons、`D:\demo`、已完成下载任务均保留 |
| 单元测试 | 36 项通过（含 4 项更新状态机测试） |

说明：1.1.0 已是当前最新版本，因此 GitHub 端到端只验证到“读取清单 → 判定最新”这一步；真正的“发现新版本 → 下载 → 校验 → 重启安装”路径由同一业务构建在隔离更新源上以 0.0.1 → 0.0.2 实测覆盖（见上表“更新安装”）。

界面截图使用独立的比赛缓存副本，用于展示布局。正式数据库、下载文件及 Chrome 会话未纳入仓库。

## 1.2.0 搜索与本地库改进验收（2026-11-15 20:33）

| 检查 | 结果 |
| --- | --- |
| 战队搜索耗时 | 真实 HLTV：首次（含启动专用 Chrome）2.27 秒；同一关键词缓存命中 24 毫秒；换关键词 0.83 秒 |
| 赛事搜索耗时 | 真实 HLTV：1.09 秒，包含 2 个搜索结果的赛事日期核对；此前逐条整页导航 + 3 秒冷却 |
| 本地联想 | 输入 `falc` 出现 Falcons 下拉；输入 `blast` 出现 2 个赛事；联想接口 36 毫秒（纯本地索引，不联网） |
| 焦点样式 | 输入框获得焦点时描边在搜索框容器内，输入框自身 `outline: none`，不再溢出圆角（截图 `.test-data/diag/ui-team-suggest.png`） |
| 本地库多选 | 3 个 Demo 全选后显示“已选 3 个”，删除按钮可用；删除范围由集成测试校验 |
| 自动清理 | 保留期改为 7 天后，10 天前且未收藏的 Demo 被清理，剩余条目提示更新为“4 天后自动清理”；收藏项保留 |
| 收藏 | 点击星标后徽章与提示变“收藏永久保存”；取消收藏后重新进入清理范围 |
| 测试 | 43 项单元测试 + `npm run test:library`（清理/收藏/多选删除/越界拒绝）+ `npm run test:downloads` 全部通过 |

测试使用 `.test-data` 下的隔离数据目录与假 Demo 文件，未改动正式数据库、已下载 Demo 或安装版。

打包与安装：`npm run dist` 生成 `CS-Demo-Hub-Setup-1.2.0-x64.exe`；覆盖安装到 `D:\CS Demo Hub` 后启动验证版本 1.2.0、保留期默认 15 天、Falcons 与 5 个本地 Demo 均保留，搜索与联想正常。`npm run test:packaged` 两次启动、设置保留、赛事界面与 RAR5 组件通过。

## 2026-11-15 无头取数与验证降噪（1.2.0 增量）

HLTV 取数改为默认无头 Chrome（`--headless=new` + 显式普通窗口 User-Agent），窗口只在 Cloudflare 要求人工验证时出现，验证通过后立即最小化并继续静默读取。

| 检查 | 结果 |
| --- | --- |
| 无头读取近期比赛（真实资料） | `/results` 366 KB，含 `result-con`；全程未出现 Chrome 窗口 |
| 无头搜索接口 | `/search?term=falcon` 返回 3,228 字节 JSON，同样无窗口 |
| 冷浏览资料（无 `cf_clearance`） | 10.5 秒内静默通过 Cloudflare 校验并读到比赛，未出现窗口 |
| 已安装软件实测 | 启动后 60 秒轮询：Chrome 进程命令行含 `--headless=new`，无任何浏览器窗口；界面读到 215 场最近比赛 |
| 关键修复 1 | 无头 UA 必须显式覆盖为 `Chrome/157.0.0.0`：默认 `HeadlessChrome` UA 会触发 403 |
| 关键修复 2 | 校验等待期间不得刷新页面：原先 15 秒等待中途 reload 会清零 Cloudflare 校验进度，迫使弹出窗口 |
| 单元测试 | 43 项通过（含 Chrome 端口、空白跳转等待） |
| 类型检查 | `tsc --noEmit` 通过 |

## 2026-11-16 验证窗口彻底隐藏

只完善现有 1.2.0 的浏览器显隐，保留搜索、本地库与其他待提交改动。

- 验证后的普通 Chrome 使用进程专属 Win32 `SW_HIDE`，从桌面和任务栏隐藏，保持同一进程和会话；需要再次验证时恢复窗口。
- 只有目标内容实际可读取后才隐藏。验证后的空白跳转、未完成验证和搜索并发请求不会提前收走窗口。
- 读取 Chrome 版本改用可执行文件元数据，避免执行 `chrome.exe --version` 意外拉起普通浏览器。
- 单元测试 46 项通过，含新增的空白跳转、验证未完成和搜索排队保护；类型检查通过。
- `node scripts/browser-visibility-check.mjs --live` 通过：独立 Chrome 验证窗口可见，空白跳转时保持可见，内容就绪后 `IsWindowVisible=false`；隐藏后搜索正常，PID 与测试 Cookie 保持不变，再显示/再隐藏通过。
- 同次真实源站短测：全新资料目录无头读取 HLTV 近期比赛，读取到 101 个结果卡片，全程零可见窗口。这是本次环境的结果，不保证之后永久免验证。

窗口显隐测试使用本地响应夹具模拟验证前后的页面状态，不自动操作真实网站验证码。真实 HLTV 短测单独使用新资料目录；正式 Chrome 会话与数据库未被修改。

## 1.5.0 发布前验证（2026-11-16）

- 版本、安装包与更新清单统一为 1.5.0，保留现有搜索、本地库、收藏和保留期功能。
- 46 项单元测试、类型检查、生产构建通过。
- 本地库集成：过期清理、收藏保留、部分删除、目录越界拒绝通过。
- 下载集成：并发分段、暂停和重启续传、字节完整性、单连接回退、解压和安全删除通过。
- 正式打包后的两次启动、设置保留、赛事界面、RAR/RAR5 组件通过。
- 新版安装包中已核对包含进程专属窗口隐藏实现。

### 本机覆盖升级（2026-11-16）

安装到原目录 D:\CS Demo Hub，文件版本与运行界面均为 1.5.0。升级前先使用 SQLite 备份接口备份正式数据库与旧 MSIX 缓存库，确认无进行中的下载后正常退出旧程序。

升级后核对：原有 3 支关注队伍、D:\demo 保存目录、2 个任务及 5 个 Demo 记录保留，原来存在的文件仍存在。安装版完成真实 HLTV 刷新，显示 218 场最近比赛，专用 Chrome 的可见窗口数为 0。备份、正式数据与测试资料不进入公开仓库。

## 2.4.0 内置录制组件与启动教程验证（2026-12-28）

- 版本、package-lock 与运行时版本声明更新为 2.4.0；类型检查通过；单元测试 **118 项通过**。
- `npm run test:tutorial` 通过：隔离数据中首次启动自动弹出、点击开始使用后记录当前版本、重启后不自动弹出、右上角入口可再次打开。`node scripts/tutorial-check.cjs --packaged` 对打包后的 `win-unpacked` 同样通过。
- `npm run test:components` 通过：从安装包内置的 HLAE 2.193.2 与 FFmpeg 9.1 压缩包准备到临时目录，不访问网络，所需文件和 HLAE 许可文件完整。`node scripts/components-check.cjs --packaged` 同样通过。
- `visual-check`、`history-check`、`test:studio`、`test:packaged` 均通过。
- `npm run dist` 生成 `release/CS-Demo-Hub-Setup-2.4.0-x64.exe`（265,560,720 字节，SHA256 `9F898DDB851704FA6656465627A006E24F1DA44B8E3600C2C7E960AD39129A92`）并安装到 `D:\CS Demo Hub`，退出码 0，文件版本 2.4.0。安装目录 `resources/studio/components` 中包含两个组件压缩包与 HLAE/FFmpeg 许可证。
- 覆盖升级前数据库备份：`%APPDATA%\CS Demo Hub\backups\before-2.4.0\hub.sqlite`（2,478,080 字节）。
- 升级后正式数据保留：792 场比赛、114 个赛事、1 个下载任务、4 个关注队伍、12 个工坊项目、32 份素材记录。
- 启动安装后的 v2.4.0 时，使用教程在当前界面弹出；关闭后 `tutorialSeenVersion` 记录为 `2.4.0`。录制组件目录已在正式用户下就绪，内置压缩包另行通过打包测试验证可独立准备。

新增声明：HLAE 2.193.2（MIT）与 FFmpeg 9.1 essentials（GPLv3）的许可证、版本说明和来源写入 `THIRD-PARTY-NOTICES.md` 及 `resources/studio/components/licenses`。组件压缩包不提交 Git，由 `npm run prepare:components` 准备并随安装包分发。

## 2.4.1 HLAE 2.194.0 与组件在线更新验证（2026-12-29）

- 版本、package-lock 与运行时版本声明更新为 2.4.1；类型检查通过；单元测试 **123 项通过**。
- HLAE 升级到 2.194.0（压缩包 `hlae_2_194_0.zip`，SHA256 `82c3d4649ffcf9de93e1bc266061299280489ff465f9f2e6a38ac1877386eda1`），FFmpeg 保持 9.1。`npm run prepare:components` 会移除未被清单引用的旧构建压缩包。
- `npm run test:components` 与 `node scripts/components-check.cjs --packaged` 通过：内置的 HLAE 2.194.0 / FFmpeg 9.1 可独立解压校验。
- `npm run test:component-update` 与 `node scripts/component-update-check.cjs --packaged` 通过：用本地 HTTP 清单模拟 HLAE-2.195.0-FFmpeg-9.1，点击「更新录制组件」后完成下载、SHA-256 校验、解压、切换版本，并验证了安装目录和发布文件。
- `test:tutorial`、`visual-check`、`history-check`、`test:studio`、`test:packaged` 均通过。
- `npm run dist` 生成 `release/CS-Demo-Hub-Setup-2.4.1-x64.exe`（265,571,040 字节，SHA256 `BF8FDAC67C20F0F7DA880106FEE7354EA640580FB205E02C9BEF4F737A179A2D`）；安装目录 `resources/studio/components` 包含 HLAE 2.194.0 压缩包与 FFmpeg 9.1 压缩包。
- 在线组件清单地址：`https://raw.githubusercontent.com/huof2034/cs-demo-hub/main/src/shared/component-manifest.json`。发布新的 HLAE/FFmpeg 版本时更新该清单并推送到 main，2.4.1 及以上版本即可使用「更新录制组件」获取。
- 覆盖升级前备份：`%APPDATA%\CS Demo Hub\backups\before-2.4.1\hub.sqlite`（2,498,560 字节）。
- `CS-Demo-Hub-Setup-2.4.1-x64.exe` 安装到 `D:\CS Demo Hub` 退出码 0，文件版本与界面版本为 2.4.1。升级后保留：830 场比赛、124 个赛事、1 个下载任务（4 份 Demo 均存在）、13 个工坊项目、32 份素材记录、4 个关注队伍；使用教程在启动时弹出，关闭后 `tutorialSeenVersion` 为 2.4.1。
- 首次启动 v2.4.1 时，正式用户目录自动准备出 `HLAE-2.194.0-FFmpeg-9.1`；`HLAE.exe` 文件版本为 2.194.0.0，旧 `HLAE-2.193.2-FFmpeg-9.1` 目录保留。组件更新选项的模拟更新测试在开发版和打包版均通过。

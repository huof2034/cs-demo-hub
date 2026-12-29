# CS Demo Hub 2.4.1

本次更新将内置 HLAE 升级到 2.194.0，并加入录制组件的独立更新入口。

## HLAE 2.194.0

- 安装包内置 **AdvancedFX HLAE 2.194.0**（AfxHookSource2 0.43.0）与 Gyan FFmpeg 9.1 essentials build。
- 修复 CS2 更新到 1.42.0.2 后录制时出现的「离线回放握手超时，请检查 HLAE 与 CS2 版本」。2.4.0 内置的 HLAE 2.193.2 只适配到 CS2 1.42.0.1。
- 首次启动会把新版本准备到 `%LOCALAPPDATA%\CSDH-Studio\HLAE-2.194.0-FFmpeg-9.1`。旧版本目录不会自动删除。

## 更新录制组件

- 「高光工坊 → 导出与队列」的录制组件行新增「更新录制组件」按钮。
- 点击后读取项目维护的在线组件清单；如果清单版本高于本地，下载 HLAE/FFmpeg 压缩包，按 SHA-256 校验后解压到新的版本目录并切换使用。
- 以后 HLAE 或 FFmpeg 发布兼容更新时，可以只更新组件，不必等待新的软件安装包。
- 更新需要联网，并请等待录制队列结束；更新后开始录制前仍需关闭 CS2。更新失败不会替换当前组件。
- 已是最新版本时会显示「录制组件已是最新版本」，不会重复下载。

## 同时包含

- 2.4.0 的内置录制组件与首次启动使用教程。
- 2.3.2 的完美世界平台录制兼容与第一视角停滞检测；旧版本录出的卡顿视频请在升级后打开原项目重新导出。
- 2.3.1 及之前版本的 HLTV 内置浏览器访问、验证窗口自动隐藏、历史比赛搜索、浏览器切换、Demo 下载与回放功能。

## 安装与更新

适用于 Windows 10 / 11 x64。在已安装的正式版中，打开「设置 → 软件更新」，确认下载后选择「重启安装」。首次安装请选择 `CS-Demo-Hub-Setup-2.4.1-x64.exe`。安装包未做代码签名，文件校验值见 `SHA256SUMS-2.4.1.txt`。

更新到 2.4.1 后，软件会再次弹出一次使用教程；教程关闭后可从右上角重新打开。完整操作见[使用说明书](https://github.com/huof2034/cs-demo-hub/blob/v2.4.1/docs/使用说明书.md)、[简明使用说明](https://github.com/huof2034/cs-demo-hub/blob/v2.4.1/docs/使用说明_2.4.1.md)和[高光工坊使用说明](https://github.com/huof2034/cs-demo-hub/blob/v2.4.1/docs/Studio.md)。

录制组件压缩包和许可证位于安装目录的 `resources/studio/components`。HLAE 采用 MIT 许可，FFmpeg 采用 GPL v3 许可；在线更新使用的组件来自 HLAE 和 FFmpeg 的官方上游发布，并由项目清单固定 SHA-256。许可与来源见 [第三方声明](https://github.com/huof2034/cs-demo-hub/blob/v2.4.1/THIRD-PARTY-NOTICES.md)。

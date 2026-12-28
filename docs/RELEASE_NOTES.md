# CS Demo Hub 2.4.0

本次更新把高光工坊的录制组件内置到安装包，并加入首次启动的使用教程。

## 内置录制组件

- 安装包内置 AdvancedFX HLAE 2.193.2 与 Gyan FFmpeg 9.1 essentials build。首次启动时软件会自动准备它们，不需要联网下载，也不需要另外安装。
- 打开「高光工坊 → 导出与队列」时，「录制队列」行会显示 `HLAE-2.193.2-FFmpeg-9.1`。如果自动准备失败，可以点击「重新准备内置组件」使用安装包内的压缩包重新准备。
- 录制组件为每个 Windows 用户准备一次；安装包体积因此增大。组件压缩包和许可证位于安装目录的 `resources/studio/components`，运行时解压到 `%LOCALAPPDATA%\CSDH-Studio\HLAE-2.193.2-FFmpeg-9.1`。
- 安装包内的 HLAE 和 FFmpeg 许可证、版本说明和源代码链接见 `resources/studio/components/licenses` 和 [第三方声明](https://github.com/huof2034/cs-demo-hub/blob/v2.4.0/THIRD-PARTY-NOTICES.md)。HLAE 采用 MIT 许可，FFmpeg 采用 GPL v3 许可；源代码可从 [AdvancedFX](https://github.com/advancedfx/advancedfx) 和 [FFmpeg](https://ffmpeg.org/legal.html) 获取。

## 使用教程

- 打开软件后自动弹出使用教程；首次打开或更新后显示一次，之后可以从右上角「使用教程」再次打开。
- 教程介绍比赛查询与 Demo 下载、HLTV 验证、CS2 回放、高光工坊流程，以及内置录制组件。

## 同时包含

- 2.3.2 的完美世界平台录制兼容：自动识别受影响的录像，重新导出时跳过旧镜头缓存。
- 第一视角停滞检测：选手明显移动而镜头停在原地时停止录制并提示片段编号。升级前已经录出卡顿视频的用户，请在升级后打开原项目重新导出。
- 2.3.1 及之前版本的 HLTV 内置浏览器访问、验证窗口自动隐藏、历史比赛搜索、浏览器切换、Demo 下载与回放功能。

## 安装与更新

适用于 Windows 10 / 11 x64。在已安装的正式版中，打开「设置 → 软件更新」，确认下载后选择「重启安装」。首次安装请选择 `CS-Demo-Hub-Setup-2.4.0-x64.exe`。安装包未做代码签名，文件校验值见 `SHA256SUMS-2.4.0.txt`。

首次启动时，软件会准备内置录制组件并弹出使用教程；教程关闭后可从右上角再次打开。完整操作见[使用说明书](https://github.com/huof2034/cs-demo-hub/blob/v2.4.0/docs/使用说明书.md)和[高光工坊使用说明](https://github.com/huof2034/cs-demo-hub/blob/v2.4.0/docs/Studio.md)。

# CS Demo Hub 2.2.1

本次更新修复了将高光片段写入剪映时，草稿创建失败或创建后找不到的问题。

## 剪映草稿

- 在「高光工坊 → 导出与队列 → 交给剪辑软件」预览草稿名。自动生成的名称会处理间隔号等不兼容字符，最长 64 字。重名时自动添加编号。
- 按剪映读取的媒体时长核对切点。末尾超出不超过 1 毫秒时，对可调整的片段收短一帧。较大的时长差异会提示检查素材。原视频保持不变。
- 区分草稿写入和自动打开。若草稿已经生成但未自动打开，请登录剪映并返回首页，再点击「打开上次草稿」。无需重新调用 Codex 或创建副本。

剪映和达芬奇需要另行安装对应的本机 MCP 组件，详见[高光工坊使用说明](https://github.com/huof2034/cs-demo-hub/blob/v2.2.1/docs/Studio.md)。

## 安装与更新

适用于 Windows 10 / 11 x64。在已安装的正式版中，打开「设置 → 软件更新」，确认下载后选择「重启安装」。首次安装请选择 `CS-Demo-Hub-Setup-2.2.1-x64.exe`。安装包未做代码签名，文件校验值见 `SHA256SUMS-2.2.1.txt`。

[下载 44 秒横版宣传片](https://github.com/huof2034/cs-demo-hub/releases/download/v2.2.1/CS-Demo-Hub-Launch.mp4) · [查看项目与封面](https://github.com/huof2034/cs-demo-hub/tree/v2.2.1#readme) · [历史更新](https://github.com/huof2034/cs-demo-hub/blob/v2.2.1/docs/CHANGELOG.md)

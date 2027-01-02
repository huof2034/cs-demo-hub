// Only the session-scoped window observer can advance the first two stages.
// HLAE's launcher normally exits before CS2, so its successful exit says nothing
// about the lifetime of the game process.
export class StartupError extends Error {}

export class Startup {
  started = false
  window = false
  connected = false
  hello = false
  playing = false

  timeout() {
    if (this.connected) return new StartupError('回放脚本已连接，但未发送就绪消息')
    if (this.window) return new StartupError('CS2 窗口已出现，录制脚本未连接至本机')
    if (this.started) return new StartupError('专用 CS2 已启动，但未检测到游戏窗口或录制连接')
    return new StartupError('未检测到专用 CS2 进程或录制连接')
  }

  exited(code = '') {
    const suffix = /^0x[0-9a-f]{8}$/i.test(code) ? '（退出码 ' + code + '）' : ''
    if (this.playing) return Error('离线回放意外退出' + suffix)
    const where = this.hello ? '加载 Demo 时' : this.window ? '窗口出现后、握手前' : '握手前'
    return new StartupError('专用 CS2 在' + where + '退出' + suffix)
  }
}

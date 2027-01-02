import { cinema, hasFx, sampleRate } from './cinema'
import {
  assemble,
  presets,
  type DemoAsset,
  type EditProject,
  type Highlight,
  type RecordingJob,
  type TimelineClip,
} from './studio'
export const directions = {
  赛事精选: '首视角完整呈现交火，开场短跟拍，保留残局博弈，高潮放在结尾。',
  纯第一视角: '全程选手第一视角，原速展示击杀及击杀提示，避免重复镜头。',
  电影回放: '交火前用短推进或跟拍建立空间；击杀回到第一视角，最后一次关键击杀追加半速环绕回放。',
  极速连杀: '优先快速多杀，缩短等待，保留开枪前的瞄准、击杀与结果，硬切衔接。',
}
export type Style = keyof typeof directions
export type SavedStyle = {
  name: string
  style: Style
  prompt: string
  game: number
  music: number
  grade: boolean
}
export function styled(style: Style, list: Highlight[], assets: DemoAsset[], p: EditProject) {
  const clips = assemble(list, assets, p.target, p.audio, p.edit.offset)
  if (style === '赛事精选') return clips
  const result: TimelineClip[] = []
  const picks = list.filter((h) => clips.some((c) => c.ref === h.id))
  const final = clips.at(-1)
  for (const c of clips) {
    const h = picks.find((x) => x.id === c.ref)!
    const a = assets.find((a) => a.id === h.asset)!
    if (style !== '电影回放') {
      const prev = result.at(-1)
      if (prev && prev.ref === c.ref && prev.end === c.start) {
        prev.end = c.end
        continue
      }
      result.push({ ...c, angle: 'pov' })
    } else result.push(c.angle === 'follow' ? { ...c, angle: 'push' } : c)
    if (
      style === '电影回放' &&
      c === final &&
      !a.pov &&
      result.length < 60 &&
      h.last >= c.start &&
      h.last < c.end
    ) {
      const start = Math.max(c.start, h.last - Math.round(a.rate * 1.1)),
        end = Math.min(c.end, h.last + Math.round(a.rate * 0.65))
      if (end - start >= a.rate * 0.6) result.push({ ...c, start, end, speed: 0.5, angle: 'orbit' })
    }
  }
  if (style === '极速连杀') {
    for (const c of result) {
      const h = picks.find((x) => x.id === c.ref)!,
        rate = assets.find((a) => a.id === h.asset)!.rate
      if (h.label.startsWith('1v')) continue
      c.start = Math.max(c.start, Math.min(c.end - rate, h.first - Math.round(1.25 * rate)))
      c.end = Math.min(c.end, Math.max(c.start + rate, h.last + Math.round(0.85 * rate)))
    }
    result.sort((a, b) => picks.find((h) => h.id === a.ref)!.count - picks.find((h) => h.id === b.ref)!.count)
  }
  return result.slice(0, 60)
}
export function estimate(
  p: EditProject,
  assets: DemoAsset[],
  preset: string,
  kind: RecordingJob['kind'],
  wav: boolean,
) {
  const [, height, fps, mbps] = presets[preset]
  let cache = 0,
    output = 0
  for (const c of p.edit.clips) {
    const a = assets.find((a) => a.highlights.some((h) => h.id === c.ref))
    if (!a) throw Error('高光关联的录像不存在，请重新选择')
    const seconds = (c.end - c.start) / a.rate
    const speed = kind === 'raw' || kind === 'angles' ? 1 : c.speed
    const look = cinema(p.look)
    const rate = sampleRate(fps, speed, look)
    if (hasFx(look)) cache += seconds * rate * 810000
    cache += seconds * Math.max(18000000, (18000000 * (height / 1440) ** 2 * rate) / 60)
    output += (seconds / Math.min(1, speed)) * (mbps * 150000 + (wav ? 260000 : 40000))
  }
  // Capture files and the validated cache coexist before the session is removed.
  return { cache: Math.ceil(cache * 2), output: Math.ceil(output) }
}
export function diagnose(message: string) {
  if (/英文短路径/.test(message)) return '只需调整录制缓存位置，无需重新导入 Demo。'
  if (/握手前|窗口出现后|加载 Demo 时退出/.test(message))
    return '请核对 CS2 与录制组件版本。若仍退出，请反馈任务详情中的退出码、组件版本和地图。'
  if (/录制脚本未连接|脚本连接中断|未发送就绪消息/.test(message))
    return '请检查 HLAE 脚本加载及本机回环连接，保留任务记录。'
  if (/加载 Demo 超时/.test(message)) return '请用普通播放确认当前 CS2 能加载该录像和地图。'
  if (/空间|ENOSPC/i.test(message)) return '检查缓存盘与输出盘的可用空间，可在存储管理中迁移缓存。'
  if (/帧|音频|音画|ffmpeg|编码|视频/i.test(message))
    return '关闭其他编码任务，检查组件后重试。已校验片段会复用。'
  if (/地图|机位|视角|轨迹|身份/.test(message)) return '核对选手和切点，或改用选手视角后重新导出。'
  if (/steam|CS2|HLAE|超时/i.test(message)) return '退出其他游戏实例，检查 Steam 登录和离线录制组件。'
  if (/ENOENT|录像|源文件/.test(message)) return '检查录像和配乐是否被移动、磁盘是否连接。'
  return '保留任务并重试，仍失败时请查看应用日志。'
}

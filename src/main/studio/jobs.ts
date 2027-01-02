import { cinema, sky, sampleRate, hasFx, climates, floors } from '../../shared/cinema'
import { processShot } from './effects'
import { readInputs, subtitles } from './inputs'
import type { Monitor } from './monitor'
import { resolveHud } from '../../shared/hud'
import type { Settings } from '../../shared/types'
import { basename, join, parse } from 'node:path'
import { mkdir, copyFile, readFile, writeFile, rm, mkdtemp } from 'node:fs/promises'
import { takeKeys } from './cache'
import { expectsTravel, useServerPlayback } from './playback'
import { existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { ensureSteam, gameRunning } from '../game'
import { estimate } from '../../shared/production'
import { freeBytes } from '../archive'
import { capture } from './record'
import { StartupError } from './startup'
import { nvenc, verify, verifyTake, compose, review, hash } from './media'
import { checkAngles, planCamera } from './camera'
import {
  presets,
  type RecordingJob,
  type EditProject,
  type DemoAsset,
  type Analysis,
} from '../../shared/studio'
export interface Asset extends DemoAsset {
  source: string
  index: string
}
export async function render(
  job: RecordingJob,
  p: EditProject,
  assets: Asset[],
  settings: Settings,
  root: string,
  tools: string,
  scripts: string,
  dest: string,
  song: string | undefined,
  signal: AbortSignal,
  notify: (s: string) => void,
  monitor?: Monitor,
) {
  const look = cinema(p.look)
  const note = (s: string) => {
    job.notes ??= []
    if (!job.notes.includes(s)) job.notes.push(s)
  }
  job.notes = []
  if (hasFx(look))
    note(
      climates[look.climate] +
        ' · ' +
        floors[look.floor] +
        ' · 深度合成' +
        (look.blur !== 'off' ? ' · 高采样运动模糊' : ''),
    )
  if (look.inputs) note('按录像逐帧显示动作，缺失项隐藏')
  const preset = presets[job.preset]
  const [width, height, fps] = preset
  const raw = job.kind === 'raw',
    separate = raw || job.kind === 'angles'
  const ff = join(tools, 'ff'),
    cache = join(root, 'takes')
  const output = join(dest, 'Studio-' + job.id)
  const modes = new Map<string, boolean>()
  const selected = new Set(p.edit.clips.map((c) => c.ref))
  for (const asset of assets) {
    if (asset.highlights.some((h) => selected.has(h.id))) modes.set(asset.id, await useServerPlayback(asset))
  }
  const items = p.edit.clips.map((clip, i) => {
    const asset = assets.find((a) => a.highlights.some((h) => h.id === clip.ref))!
    const h = asset.highlights.find((h) => h.id === clip.ref)!
    const speed = separate ? 1 : clip.speed
    const rate = sampleRate(fps, speed, look)
    const ref = raw ? { ...clip, angle: 'pov' as const, keys: [] } : clip
    const keys = takeKeys(job, p, asset, h, ref, rate, modes.get(asset.id))
    const folder = join(cache, keys.find((x) => existsSync(join(cache, x, 'done'))) || keys[0])
    return {
      asset,
      overlay: undefined as string | undefined,
      clip: ref,
      h,
      speed,
      ramp: !separate && clip.ramp,
      rate,
      folder,
      i,
      video: join(folder, 'clip.mp4'),
      audio: join(folder, 'audio.wav'),
      duration:
        ((ref.angle === 'opponent' ? Math.min(clip.end, h.first) : clip.end) - clip.start) / asset.rate,
      start: 0,
    }
  })
  if (!items.length) throw Error('请先选择高光')
  await mkdir(cache, { recursive: true })
  await mkdir(output, { recursive: true })
  // Earlier builds may have exported the same prefix repeatedly. Match by shot number, not file count.
  const resume = new Map<number, string>()
  const ready = new Set<string>()
  const label = (t: (typeof items)[number]) => '第 ' + (t.i + 1) + ' 段 · ' + t.asset.map + ' R' + t.h.round
  const validateTake = (t: (typeof items)[number], video = t.video, audio = t.audio) =>
    verifyTake(ff, video, audio, t.rate, width, height, t.duration, signal)
  notify('检查已有视频和录制缓存')
  for (let offset = 0; offset < items.length; offset += 3) {
    signal.throwIfAborted()
    await Promise.all(
      items.slice(offset, offset + 3).map(async (t) => {
        if (separate && (!modes.get(t.asset.id) || job.captureVersion === 2)) {
          const old = job.files.find(
            (f) =>
              f.endsWith('-' + (t.i + 1) + '-R' + t.h.round + '.mp4') &&
              existsSync(f) &&
              (!job.wav || existsSync(f + '.wav')),
          )
          if (old)
            try {
              await verify(ff, old, fps, width, height, t.duration, signal)
              resume.set(t.i, old)
              return
            } catch {
              signal.throwIfAborted()
            }
        }
        if (!existsSync(join(t.folder, 'done'))) return
        try {
          const raw = await readFile(join(t.folder, 'done'), 'utf8')
          if (raw.startsWith('{')) {
            const meta = JSON.parse(raw)
            if (meta.rate !== t.rate || meta.warnings?.length) throw Error('上次效果或采样率已降级')
          }
          await validateTake(t)
          ready.add(t.folder)
        } catch (e) {
          signal.throwIfAborted()
          notify(label(t) + ' · 缓存需重录 · ' + String(e))
        }
      }),
    )
  }
  const pending = items.filter((t) => !resume.has(t.i) && !ready.has(t.folder))
  const bytes = pending.reduce((acc, t) => acc + t.duration * 18000000, 0)
  const written = items.reduce((acc, t) => acc + (resume.has(t.i) ? 0 : (t.duration / t.speed) * 18000000), 0)
  const extra = estimate(
    { ...p, edit: { ...p.edit, clips: pending.map((t) => t.clip) } },
    assets,
    job.preset,
    job.kind,
    job.wav,
  )
  const scratch = Math.max(bytes * 2, extra.cache)
  const same = parse(output).root.toLowerCase() === parse(cache).root.toLowerCase()
  if (
    (await freeBytes(output)) < written + (same ? scratch : 0) + 1024 ** 3 ||
    (await freeBytes(cache)) < scratch + 1024 ** 3
  )
    throw Error('录制或输出磁盘空间不足')
  const gpu = await nvenc(ff, signal)
  let fallbacks = 0
  job.progress = 0.7 * (1 - pending.length / items.length)
  for (const t of items)
    if (
      ready.has(t.folder) &&
      !resume.has(t.i) &&
      /^(true|\{"fallback":true)/.test(await readFile(join(t.folder, 'done'), 'utf8'))
    )
      fallbacks++
  for (const asset of new Set(pending.map((t) => t.asset))) {
    if ((await hash(asset.source)) !== asset.id) throw Error('源录像已更改，请重新导入')
    const analysis: Analysis = JSON.parse(await readFile(asset.index, 'utf8'))
    for (const rate of new Set(pending.filter((t) => t.asset === asset).map((t) => t.rate))) {
      const group = [
        ...new Map(
          pending.filter((t) => t.asset === asset && t.rate === rate).map((t) => [t.folder, t]),
        ).values(),
      ]
      if (!group.length) continue
      signal.throwIfAborted()
      if (await gameRunning()) throw Error('请先退出已有的 CS2 实例再重试')
      const clips = group.map((t) => planCamera(analysis, t.h, t.clip))
      await checkAngles(
        join(scripts, 'MapCheck.exe'),
        settings.gamePath,
        analysis,
        clips,
        group.map((t) => t.clip),
        signal,
      )
      const lateral = clips.flatMap((shot, i) =>
        shot.fallback && ['side', 'orbit'].includes(group[i].clip.angle) ? [i] : [],
      )
      if (lateral.length) {
        const inputs = lateral.map((i) => group[i].clip)
        const mirrors = lateral.map((i) => planCamera(analysis, group[i].h, group[i].clip, true))
        await checkAngles(join(scripts, 'MapCheck.exe'), settings.gamePath, analysis, mirrors, inputs, signal)
        mirrors.forEach((shot, k) => {
          if (!shot.fallback) clips[lateral[k]] = shot
        })
      }
      const blocked = clips.flatMap((shot, i) =>
        shot.fallback && !['pov', 'custom', 'opponent'].includes(group[i].clip.angle) ? [i] : [],
      )
      if (blocked.length) {
        const alternatives = blocked.map((i) => ({
          ...group[i].clip,
          angle: group[i].clip.angle === 'follow' ? ('push' as const) : ('follow' as const),
        }))
        const shots = alternatives.map((clip, k) => planCamera(analysis, group[blocked[k]].h, clip))
        await checkAngles(
          join(scripts, 'MapCheck.exe'),
          settings.gamePath,
          analysis,
          shots,
          alternatives,
          signal,
        )
        shots.forEach((shot, k) => {
          if (!shot.fallback) clips[blocked[k]] = shot
        })
      }
      fallbacks += clips.filter((c) => c.fallback).length
      await ensureSteam(settings.steamPath)
      if (await gameRunning()) throw Error('检测到其他 CS2 实例')
      const shots = clips.map((shot, i) => ({
        ...shot,
        checkTravel:
          shot.keys.length === 0 &&
          expectsTravel(analysis.tracks[shot.id] ?? [], shot.start, shot.end, asset.rate),
        manual: group[i].clip.angle === 'custom',
        display: resolveHud(
          p.edit,
          group[i].clip,
          shot.keys.length > 0,
          analysis.players[shot.id]?.hasCrosshair,
        ),
      }))
      let left = group.map((_, i) => i)
      let deferred = false
      for (let attempt = 0; left.length; attempt++) {
        signal.throwIfAborted()
        if (await gameRunning()) throw Error('检测到其他 CS2 实例')
        const mode = attempt >= 2 ? 'window' : look.mode
        const reduce = attempt >= 2 && !deferred && hasFx(look)
        const hz = reduce ? sampleRate(fps, group[left[0]].speed, { ...look, blur: 'off' }) : rate
        const work = await mkdtemp(join(cache, 'record-'))
        const ended = new Set<number>(),
          offset = new Map<number, number>()
        const poses = new Map<number, number[][]>()
        const failures: string[] = [],
          finishing: Promise<void>[] = []
        let processing = Promise.resolve()
        const finalize = async (n: number) => {
          const take = join(work, 'shot' + n, 'take0000'),
            idx = left[n],
            t = group[idx],
            shot = shots[idx]
          const audio = join(take, 'audio.wav')
          let video = join(take, 'video.mp4')
          t.rate = hz
          const warnings: string[] = []
          const warn = (msg: string) => {
            warnings.push(msg)
            note(label(t) + ' · ' + msg)
          }
          try {
            for (let k = 0; ; k++) {
              try {
                await validateTake(t, video, audio)
                break
              } catch (e) {
                if (k >= 4 || signal.aborted) throw e
                await delay(500)
              }
            }
            await monitor
              ?.replay(ff, video, audio, t.i, signal)
              .catch(() => note(label(t) + ' · 即时回看不可用，原声保留'))
            signal.throwIfAborted()
            if (hasFx(look) && !reduce) {
              processing = processing.then(async () => {
                try {
                  const processed = await processShot(
                    ff,
                    scripts,
                    take,
                    look,
                    width,
                    height,
                    hz,
                    t.speed,
                    !!shot.keys.length,
                    shot.display.visible,
                    gpu,
                    signal,
                    warn,
                    poses.get(n),
                  )
                  await validateTake(t, processed, audio)
                  video = processed
                } catch (e) {
                  if (!signal.aborted) warn('合成失败，保留采集画面 · ' + String(e).slice(0, 100))
                }
              })
              await processing
            } else if (reduce) warn('已退回基础采样与原始环境')
            signal.throwIfAborted()
            await mkdir(t.folder, { recursive: true })
            await rm(join(t.folder, 'done'), { force: true })
            await copyFile(video, t.video)
            await copyFile(audio, t.audio)
            const startTick = offset.get(n) ?? shot.start
            await writeFile(
              join(t.folder, 'done'),
              JSON.stringify({ fallback: shot.fallback, startTick, warnings, rate: hz }),
            )
            ready.add(t.folder)
            job.progress = Math.min(0.7, job.progress + 0.7 / items.length)
            notify(label(t) + ' · 音视频校验通过')
          } catch (e) {
            failures.push(label(t) + ' · ' + String(e))
          }
        }
        try {
          notify(
            '载入 ' + asset.map + ' · ' + hz + ' fps' + (modes.get(asset.id) ? ' · 完美录像兼容模式' : ''),
          )
          await capture(
            {
              deferred,
              mode,
              depth: hasFx(look) && !reduce,
              reflections: !reduce && [1, 3, 5].includes(look.floor),
              sky: look.climate && !reduce ? sky[look.climate] : undefined,
              source: asset.source,
              serverPlayback: modes.get(asset.id),
              game: settings.gamePath,
              home: deferred ? join(work, 'profile') : join(root, 'movie'),
              hlae: join(tools, 'hlae'),
              output: work,
              script: join(scripts, 'session.js'),
              width,
              height,
              rate: asset.rate,
              fps: hz,
              gpu,
              clips: left.map((i) => shots[i]),
            },
            (m) => {
              if (m.type === 'scriptPath') note('已为录制脚本启用兼容路径，录像、缓存和输出目录保持不变')
              if (m.type === 'hello') notify('离线回放已连接 · 加载 ' + asset.map)
              if (m.type === 'hidden') notify('专用窗口已隐藏 · ' + asset.map)
              if (m.type === 'recover') notify('等待采集恢复，已保留完成的镜头')
              if (m.type === 'visible') note('窗口控制降级，使用可见窗口继续')
              if (!Number.isInteger(m.i) || !group[left[m.i]]) return
              const item = group[left[m.i]]
              if (m.type === 'view') {
                if (
                  !Number.isSafeInteger(m.frame) ||
                  m.frame < 0 ||
                  m.frame > hz * (item.duration + 1) ||
                  !Array.isArray(m.pose) ||
                  m.pose.length !== 7 ||
                  !m.pose.every(Number.isFinite)
                )
                  return
                const samples = poses.get(m.i) ?? []
                samples[m.frame] = m.pose
                poses.set(m.i, samples)
                return
              }
              if (m.type === 'ready') offset.set(m.i, m.t)
              if (m.type === 'record') {
                monitor?.begin(join(work, 'shot' + m.i, 'take0000'), item.i, mode)
                notify('正在录制 ' + label(item))
              }
              if (m.type === 'progress') monitor?.tick((m.t - item.clip.start) / asset.rate)
              if (m.type === 'end' && !ended.has(m.i)) {
                monitor?.stop()
                ended.add(m.i)
                finishing.push(finalize(m.i))
                notify('已采集 ' + ended.size + ' / ' + left.length + ' · 正在校验')
              }
            },
            signal,
          )
        } catch (e) {
          failures.push(e instanceof Error ? e.message : String(e))
          if (e instanceof StartupError && !signal.aborted) {
            const info = await readFile(join(settings.gamePath, 'game', 'csgo', 'steam.inf'), 'utf8').catch(
              () => '',
            )
            const build = /^ClientVersion=(\d+)/m.exec(info)?.[1] ?? '未知'
            const component = /^HLAE-[\d.]+-FFmpeg-[\d.]+$/.test(basename(tools))
              ? basename(tools)
              : '自定义组件'
            note(asset.map + ' · CS2 ' + build + ' · ' + component + ' · ' + job.preset)
            note('第 ' + (attempt + 1) + ' 次启动 · ' + e.message)
            deferred = true
          }
        } finally {
          monitor?.stop()
          await Promise.allSettled(finishing)
        }
        for (let n = 0; n < 45 && (await gameRunning()); n++) await delay(1000)
        if (await gameRunning()) {
          signal.throwIfAborted()
          throw Error((failures[0] || '回放结束') + '。CS2 仍在运行，请手动关闭专用窗口后重试。')
        }
        await rm(work, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
        signal.throwIfAborted()
        left = left.filter((idx) => !ready.has(group[idx].folder))
        if (left.length) {
          const failure = failures[0] || '回放提前结束'
          const reason = /audio\.wav.*(file|文件)/i.test(failure) ? '未取得完整游戏音轨' : failure
          if (attempt >= 2 || /磁盘|ENOSPC|身份|wrong demo|组件不可用|英文短路径/i.test(reason))
            throw Error(reason + '。重试只采集未通过校验的镜头。')
          const msg =
            reason.slice(-100) +
            ' · ' +
            (deferred
              ? attempt === 0
                ? '使用临时配置，连接后再加载 Demo'
                : '使用可见窗口和临时配置重试'
              : attempt === 0
                ? '尝试恢复原模式'
                : '改用可见窗口和基础采样') +
            '，仅重录 ' +
            left.length +
            ' 段'
          note(msg)
          notify(msg)
        }
      }
    }
  }
  signal.throwIfAborted()
  for (const asset of new Set(items.map((x) => x.asset))) {
    let track: Awaited<ReturnType<typeof readInputs>> | undefined
    if (look.inputs) {
      notify('正在解析 ' + asset.map + ' 的键鼠操作')
      try {
        track = await readInputs(scripts, root, asset.source, signal)
      } catch (e) {
        signal.throwIfAborted()
        note('键鼠记录无法读取，已隐藏 · ' + String(e).slice(0, 80))
      }
    }
    for (const t of items.filter((x) => x.asset === asset && !resume.has(x.i))) {
      const rawMeta = await readFile(join(t.folder, 'done'), 'utf8')
      const meta = rawMeta.startsWith('{') ? JSON.parse(rawMeta) : { fallback: rawMeta === 'true' }
      for (const text of meta.warnings ?? []) note(label(t) + ' · ' + text)
      if (!track || (!meta.fallback && !['pov', 'opponent'].includes(t.clip.angle))) continue
      const id = t.clip.angle === 'opponent' ? t.h.opponent : t.h.player
      t.overlay = subtitles(track.get(id), meta.startTick ?? t.clip.start, asset.rate, t.duration)
      if (!t.overlay) note(label(t) + ' · 没有可用的操作记录')
    }
  }
  notify('合成画面与声音')
  const suffix = job.files.length ? String(Date.now()) : '0'
  if (separate) {
    for (const t of items) {
      if (resume.has(t.i)) continue
      notify('正在导出 ' + label(t))
      const file = join(
        output,
        (raw ? 'POV-' : 'CAM-') + suffix + '-' + (t.i + 1) + '-R' + t.h.round + '.mp4',
      )
      try {
        await compose(
          ff,
          [t],
          file,
          { gpu, params: preset, uncut: true, edit: { ...p.edit, grade: false, game: 1 } },
          signal,
        )
      } catch (e) {
        throw Error(label(t) + ' · ' + String(e))
      }
      job.files.push(file)
      if (job.wav) {
        const wav = file + '.wav'
        await copyFile(t.audio, wav)
        job.files.push(wav)
      }
      job.progress = 0.7 + (0.3 * (t.i + 1)) / items.length
      notify('已输出 ' + (t.i + 1) + ' / ' + items.length)
    }
  } else {
    const file = join(output, job.kind + '-' + suffix + '.mp4')
    await compose(
      ff,
      items,
      file,
      {
        gpu,
        params: preset,
        music: song,
        edit: p.edit,
        title: p.edit.title !== false ? items[0].asset.players[items[0].h.player]?.name : undefined,
      },
      signal,
    )
    job.files.push(file)
    const issues = await review(ff, file)
    if (issues.length) notify('请复查 ' + issues.length + ' 处黑帧或静止画面')
  }
  job.progress = 1
  return (
    (fallbacks ? '有 ' + fallbacks + ' 个机位回退主视角 · ' : '') +
    (job.message.includes('复查') ? job.message : '音视频校验通过')
  )
}

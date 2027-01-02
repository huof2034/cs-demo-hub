import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, basename, dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, writeFile, rm, rename, stat } from 'node:fs/promises'
import { mappedSeconds, type Music, type Edit } from '../../shared/studio'
const exec = promisify(execFile)
export async function hash(path: string) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(path)) h.update(chunk)
  return h.digest('hex')
}
export async function run(exe: string, args: string[], signal?: AbortSignal, cwd?: string) {
  try {
    return (
      await exec(exe, args, { cwd, windowsHide: true, maxBuffer: 128 * 1024 ** 2, signal, encoding: 'utf8' })
    ).stdout
  } catch (e: any) {
    throw Error(
      signal?.aborted
        ? '任务取消'
        : basename(exe) + ' 执行失败 ' + String(e.stderr || e.code || '').slice(-360),
    )
  }
}
export async function music(ff: string, file: string): Promise<Music> {
  const { stdout } = await exec(
    ff,
    ['-v', 'error', '-i', file, '-t', '1800', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'],
    { windowsHide: true, encoding: 'buffer', maxBuffer: 32000000 },
  )
  const energy: number[] = [],
    beat: number[] = []
  for (let i = 0; i + 320 <= stdout.length; i += 320) {
    let sum = 0
    for (let j = 0; j < 320; j += 2) sum += stdout.readInt16LE(i + j) ** 2
    energy.push(Math.sqrt(sum / 160))
  }
  if (energy.length < 100) throw Error('音乐不足两秒')
  const onsets = energy.map((e, i) => Math.max(0, e - (energy[i - 1] || 0)))
  let best = 0,
    lag = 25
  for (let k = 15; k < 44; k++) {
    let s = 0
    for (let j = k; j < onsets.length; j++) s += onsets[j] * onsets[j - k]
    if (s > best) {
      best = s
      lag = k
    }
  }
  const phases = Array(lag).fill(0)
  onsets.forEach((x, i) => (phases[i % lag] += x))
  for (let i = phases.indexOf(Math.max(...phases)); i < energy.length; i += lag) beat.push(i / 50)
  const peaks: number[] = [],
    max = Math.max(1, ...energy)
  for (let i = 0; i < energy.length; i += Math.ceil(energy.length / 600))
    peaks.push(Math.round((100 * Math.max(...energy.slice(i, i + Math.ceil(energy.length / 600)))) / max))
  return {
    name: basename(file),
    peaks,
    beats: beat,
    duration: energy.length / 50,
    bpm: Math.round(3000 / lag),
  }
}
export function checkTracks(
  v: any,
  a: any,
  fps: number,
  width: number,
  height: number,
  duration: number,
  tolerance = 0.18,
) {
  if (!v || !a) throw Error(!v ? '缺少视频轨' : '缺少音轨')
  const [n, d] = String(v.avg_frame_rate).split('/').map(Number)
  if (v.width !== width || v.height !== height || !Number.isFinite(n / d) || Math.abs(n / d - fps) > 0.1)
    throw Error(
      '画质不符，实际 ' +
        v.width +
        '×' +
        v.height +
        ' @ ' +
        (n / d).toFixed(2) +
        '，预期 ' +
        width +
        '×' +
        height +
        ' @ ' +
        fps,
    )
  const video = Number(v.duration),
    audio = Number(a.duration)
  if (
    ![video, audio, duration].every((t) => Number.isFinite(t) && t > 0) ||
    Math.abs(video - audio) > tolerance ||
    Math.abs(video - duration) > tolerance ||
    Math.abs(audio - duration) > tolerance ||
    (Number.isFinite(Number(v.nb_frames)) &&
      Math.abs(Number(v.nb_frames) - duration * fps) > Math.ceil(tolerance * fps))
  )
    throw Error(
      '时长异常，预期 ' +
        duration.toFixed(2) +
        ' 秒，画面 ' +
        video.toFixed(2) +
        ' 秒（' +
        (v.nb_frames ?? '?') +
        ' 帧），声音 ' +
        audio.toFixed(2) +
        ' 秒',
    )
  return video
}
export async function verifyTake(
  ff: string,
  video: string,
  audio: string,
  fps: number,
  w: number,
  h: number,
  dur: number,
  signal: AbortSignal,
) {
  const probe = async (file: string, type: string) =>
    JSON.parse(
      await run(join(ff, 'ffprobe.exe'), ['-v', 'error', '-show_streams', '-of', 'json', file], signal),
    ).streams.find((s: any) => s.codec_type === type)
  const [v, a] = await Promise.all([probe(video, 'video'), probe(audio, 'audio')])
  return checkTracks(v, a, fps, w, h, dur, 0.12)
}
export async function verify(
  ff: string,
  file: string,
  fps: number,
  width: number,
  height: number,
  duration: number,
  signal?: AbortSignal,
) {
  const data = JSON.parse(
    await run(join(ff, 'ffprobe.exe'), ['-v', 'error', '-show_streams', '-of', 'json', file], signal),
  )
  const v = data.streams.find((s: any) => s.codec_type === 'video'),
    a = data.streams.find((s: any) => s.codec_type === 'audio')
  return checkTracks(v, a, fps, width, height, duration)
}
export async function nvenc(ff: string, signal?: AbortSignal) {
  try {
    await run(
      join(ff, 'ffmpeg.exe'),
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=s=1280x720',
        '-frames:v',
        '2',
        '-c:v',
        'h264_nvenc',
        '-f',
        'null',
        '-',
      ],
      signal,
    )
    return true
  } catch {
    return false
  }
}
export async function compose(
  ff: string,
  parts: {
    overlay?: string
    video: string
    audio: string
    start: number
    duration: number
    speed: number
    ramp?: boolean
  }[],
  output: string,
  opts: { gpu: boolean; params: number[]; music?: string; title?: string; uncut?: boolean; edit: Edit },
  signal?: AbortSignal,
) {
  if (!parts.length) throw Error('请先添加高光')
  const [w, h, fps, mb] = opts.params
  const args = ['-v', 'error', '-nostdin', '-filter_complex_threads', '4'],
    filters: string[] = [],
    lines: string[] = []
  const aux = new Map<string, string>()
  let total = 0
  for (const [i, p] of parts.entries()) {
    const dur = mappedSeconds(p.duration, p.duration, p.speed, p.ramp)
    const ramp = p.ramp && p.duration >= 1 && p.speed !== 1
    const edge = p.duration * 0.2,
      t = '((PTS-STARTPTS)*TB)'
    const ease = (x: string) => '(0.5*(' + x + '-' + edge + '/PI*sin(PI*' + x + '/' + edge + ')))'
    const area =
      'if(lt(' +
      t +
      ',' +
      edge +
      '),' +
      ease(t) +
      ',if(gt(' +
      t +
      ',' +
      (p.duration - edge) +
      '),' +
      (p.duration - edge) +
      '-' +
      ease('(' + p.duration + '-' + t + ')') +
      ',' +
      t +
      '-' +
      edge / 2 +
      '))'
    const pts = ramp
      ? "settb=AVTB,setpts='(" + t + '+(' + (1 / p.speed - 1) + ')*' + area + ")/TB'"
      : 'setpts=(PTS-STARTPTS)/' + p.speed
    const steps = Math.max(5, Math.min(60, Math.round(edge * 24)))
    const tempo = ramp
      ? "asendcmd=c='" +
        Array.from({ length: 2 * steps }, (_, j) => {
          const u = j < steps ? (j + 0.5) / steps : (2 * steps - j - 0.5) / steps
          const at = j < steps ? (j * edge) / steps : p.duration - edge + ((j - steps) * edge) / steps
          const speed = 1 / (1 + (1 / p.speed - 1) * 0.5 * (1 - Math.cos(Math.PI * u)))
          return at.toFixed(5) + ' atempo tempo ' + speed.toFixed(6)
        }).join(';') +
        "',atempo=1"
      : 'atempo=' + p.speed
    total += dur
    for (const file of [p.video, p.audio])
      args.push('-threads', '2', '-ss', String(p.start), '-t', String(p.duration), '-i', file)
    const file = randomUUID() + '.ass'
    if (p.overlay) aux.set(file, p.overlay)
    filters.push(
      '[' +
        2 * i +
        ':v]' +
        (p.overlay ? 'setpts=PTS-STARTPTS,ass=' + file + ',' : '') +
        pts +
        ',scale=' +
        w +
        ':' +
        h +
        ',setsar=1,fps=' +
        fps +
        ',format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=duration=' +
        dur +
        '[v' +
        i +
        ']',
      '[' +
        (2 * i + 1) +
        ':a]asetpts=PTS-STARTPTS,aresample=48000,' +
        tempo +
        ',apad,atrim=duration=' +
        dur +
        '[a' +
        i +
        ']',
    )
    lines.push('[v' + i + '][a' + i + ']')
  }
  const title = opts.title
    ?.replace(/[^a-z0-9_. -]/gi, '')
    .trim()
    .slice(0, 30)
  const credit = title
    ? ",drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='" +
      title +
      "':fontsize=" +
      Math.round(h * 0.037) +
      ":fontcolor=white:shadowcolor=black:shadowx=2:shadowy=2:x=w*0.07:y=h*0.79:enable='between(t,0.25,2.0)'"
    : ''
  filters.push(
    lines.join('') + 'concat=n=' + parts.length + ':v=1:a=1[clip][sound]',
    '[clip]' +
      (opts.edit.grade ? 'eq=contrast=1.035:saturation=1.07' : 'null') +
      credit +
      ',fps=' +
      fps +
      (opts.uncut ? '' : ',fade=t=out:st=' + Math.max(0, total - 0.35) + ':d=0.35') +
      '[vout]',
    '[sound]volume=' + opts.edit.game + '[game]',
  )
  if (opts.music) {
    args.push('-ss', String(opts.edit.offset), '-i', opts.music)
    filters.push(
      '[' +
        2 * parts.length +
        ':a]aresample=48000,volume=' +
        opts.edit.music +
        ',apad,atrim=duration=' +
        total +
        ',afade=t=out:st=' +
        Math.max(0, total - 1) +
        ':d=1[bg]',
      '[game]asplit[fx][key]',
      '[bg][key]sidechaincompress=threshold=0.08:ratio=3:attack=8:release=230[duck]',
      '[fx][duck]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.96[aout]',
    )
  } else filters.push('[game]anull[aout]')
  const codec = opts.gpu
    ? ['-c:v', w === 3840 ? 'hevc_nvenc' : 'h264_nvenc', '-preset', 'p4']
    : ['-c:v', 'libx264', '-preset', 'veryfast']
  const tmp = output + '.' + randomUUID() + '.partial.mp4'
  try {
    for (const [file, content] of aux) await writeFile(join(dirname(tmp), file), content, { flag: 'wx' })
    await writeFile(tmp + '.filter', filters.join(';'))
    await run(
      join(ff, 'ffmpeg.exe'),
      [
        ...args,
        '-/filter_complex',
        tmp + '.filter',
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        ...codec,
        '-b:v',
        mb + 'M',
        '-r',
        String(fps),
        '-c:a',
        'aac',
        '-b:a',
        '256k',
        '-movflags',
        '+faststart',
        '-n',
        tmp,
      ],
      signal,
      dirname(tmp),
    )
    await verify(ff, tmp, fps, w, h, total, signal)
    await rename(tmp, output)
  } finally {
    for (const file of [tmp + '.filter', tmp, ...[...aux.keys()].map((file) => join(dirname(tmp), file))]) {
      for (let n = 0; n < 10; n++) {
        try {
          await rm(file, { force: true })
          break
        } catch {
          await new Promise((r) => setTimeout(r, 120))
        }
      }
    }
  }
}
export async function review(ff: string, file: string) {
  const { stderr } = await exec(
    join(ff, 'ffmpeg.exe'),
    [
      '-hide_banner',
      '-nostats',
      '-i',
      file,
      '-vf',
      'scale=320:-2,blackdetect=d=0.5,freezedetect=d=1.8:n=-50dB',
      '-f',
      'null',
      '-',
    ],
    { windowsHide: true },
  )
  return stderr
    .split(/\r?\n/)
    .filter((l) => l.includes('black_start') || l.includes('freeze_start'))
    .slice(0, 10)
}
export async function storyboard(ff: string, file: string, start = 0, span?: number) {
  const duration = Number(
    await run(join(ff, 'ffprobe.exe'), [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      file,
    ]),
  )
  if (!duration || !Number.isFinite(duration)) throw Error('无法读取预览长度')
  const { stdout } = await exec(
    join(ff, 'ffmpeg.exe'),
    [
      '-v',
      'error',
      '-ss',
      String(start),
      '-t',
      String(span ?? duration),
      '-i',
      file,
      '-vf',
      'crop=iw*0.76:ih*0.56:iw*0.12:ih*0.18,fps=' + 16 / (span ?? duration) + ',scale=384:180,tile=4x4',
      '-frames:v',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      '-',
    ],
    { encoding: 'buffer', windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  )
  if (!stdout.length) throw Error('视频中没有可用的画面')
  return 'data:image/jpeg;base64,' + stdout.toString('base64')
}

export async function inspectExport(ff: string, file: string) {
  const data = JSON.parse(
    await run(join(ff, 'ffprobe.exe'), ['-v', 'error', '-show_streams', '-of', 'json', file]),
  )
  const v = data.streams.find((s: any) => s.codec_type === 'video'),
    a = data.streams.find((s: any) => s.codec_type === 'audio')
  if (!v || !a) throw Error('未找到音视频轨道')
  const [n, d] = v.avg_frame_rate.split('/').map(Number)
  checkTracks(v, a, n / d, v.width, v.height, +v.duration)
  const log = await run(join(ff, 'ffmpeg.exe'), [
    '-nostdin',
    '-v',
    'error',
    '-xerror',
    '-i',
    file,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0',
    '-progress',
    'pipe:1',
    '-f',
    'null',
    '-',
  ])
  const frames = Number([...log.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1])
  if (!frames || !log.includes('progress=end') || (+v.nb_frames && frames !== +v.nb_frames))
    throw Error('解码不完整')
  return {
    frames,
    width: v.width,
    height: v.height,
    video: v.codec_name,
    pixel: v.pix_fmt,
    fps: n / d,
    seconds: +v.duration,
    audio: a.codec_name,
    audioSeconds: +a.duration,
    sampleRate: +a.sample_rate,
    channels: a.channels,
  }
}

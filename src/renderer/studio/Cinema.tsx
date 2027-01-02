import { useState, useEffect, useRef } from 'react'
import { Camera, SlidersHorizontal, Headphones, Check } from 'lucide-react'
import { cinema, climates, floors, modes, environment, standard, type Cinema } from '../../shared/cinema'
import type { EditProject, StudioState } from '../../shared/studio'
import './cinema.css'

type Props = { p: EditProject; s: StudioState; act: (command: string, v?: any) => Promise<any> }
export function CaptureSettings({ p, s, act }: Props) {
  const [look, set] = useState(() => cinema(p.look)),
    [name, setName] = useState(''),
    [expanded, toggle] = useState(false)
  const current = cinema(p.look)
  const dirty = JSON.stringify(look) !== JSON.stringify(current)
  useEffect(() => {
    set(cinema(p.look))
  }, [p.id, JSON.stringify(p.look)])
  const save = async (value: Cinema, label = '') => {
    if (await act('look', { id: p.id, rev: p.revision, look: value, name: label })) {
      set(value)
      setName('')
    }
  }
  function update(patch: Partial<Cinema>) {
    void save({ ...look, ...patch })
  }
  function slider(
    label: string,
    key: 'light' | 'wind' | 'warmth' | 'density' | 'coverage' | 'reflect' | 'fog' | 'shutter',
    min = 0,
    max = 100,
  ) {
    return (
      <label>
        {label}
        <strong>{look[key]}</strong>
        <input
          type="range"
          min={min}
          max={max}
          value={look[key]}
          onChange={(e) => set({ ...look, [key]: Number(e.target.value) })}
          onPointerUp={(e) => void save({ ...look, [key]: Number(e.currentTarget.value) })}
          onKeyUp={(e) => void save({ ...look, [key]: Number(e.currentTarget.value) })}
        />
      </label>
    )
  }
  return (
    <div className="cinemaBox">
      <div className="cinemaLine">
        <Camera size={16} />
        <strong>录制方式</strong>
        <div className="cinemaModes">
          {(Object.keys(modes) as Cinema['mode'][]).map((m) => (
            <button type="button" key={m} aria-pressed={look.mode === m} onClick={() => update({ mode: m })}>
              {modes[m]}
            </button>
          ))}
        </div>
        <label>
          <input
            type="checkbox"
            checked={look.inputs}
            onChange={(e) => update({ inputs: e.target.checked })}
          />{' '}
          导出键鼠操作
        </label>
        <button className="cinemaMore" aria-expanded={expanded} onClick={() => toggle(!expanded)}>
          <SlidersHorizontal size={15} />
          {expanded ? '收起参数' : '环境与快门'}
        </button>
      </div>
      <div className="cinemaLine">
        <label>
          天气{' '}
          <select value={look.climate} onChange={(e) => update(environment(+e.target.value))}>
            {climates.map((x, i) => (
              <option key={i} value={i}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label>
          地面{' '}
          <select
            value={look.floor}
            onChange={(e) => {
              const floor = Number(e.target.value)
              update({
                floor,
                coverage: floor ? look.coverage || 78 : 0,
                reflect: floor ? look.reflect || (floor === 1 ? 45 : 34) : 0,
              })
            }}
          >
            {floors.map((x, i) => (
              <option key={i} value={i}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label>
          运动模糊{' '}
          <select value={look.blur} onChange={(e) => update({ blur: e.target.value as Cinema['blur'] })}>
            <option value="off">关闭</option>
            <option value="auto">智能动态</option>
            <option value="manual">自定义</option>
          </select>
        </label>
        <small>{look.blur === 'off' ? '按目标帧率采集' : '额外采样 · 增加耗时和占用'}</small>
      </div>
      {look.inputs && (
        <p>第一视角显示 WASD 和鼠标按键。两轴齐全时显示渐隐轨迹，单轴用箭头表示。缺失记录不连线。</p>
      )}
      {look.mode !== 'background' && (
        <p>
          {look.mode === 'window'
            ? '逐帧采集速度受显卡和编码影响。若 CS2 暂停扬声器输出，可在下方开启监听，或在单段完成后回听原声。'
            : '预览跟随最新帧，声音不同步时自动缓冲。每个镜头录完后可立即回听原声。'}
        </p>
      )}
      {(expanded || look.blur === 'manual') && (
        <div className="cinemaSliders">
          {expanded && (
            <>
              {slider('天空亮度', 'light', 30, 140)}
              {slider('冷暖', 'warmth', -100)}
              {slider('空间雾', 'fog')}
              {slider('降水与扬尘', 'density')}
              {slider('风向 / 风速', 'wind', -100)}
              {slider('地面覆盖', 'coverage')}
              {slider('反射强度', 'reflect')}
            </>
          )}
          {look.blur === 'manual' && slider('快门强度', 'shutter')}
        </div>
      )}
      {expanded && (
        <>
          <p>
            天气会带入推荐地面，之后可独立调整。湿地仅反射可见场景，可单独调整地面覆盖和反射强度。逐段回看显示采集原片，最终效果请先生成样片。
          </p>
          <div className="cinemaLine">
            <input
              aria-label="搭配名称"
              placeholder="命名这组参数"
              maxLength={25}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button disabled={!name.trim()} onClick={() => void save(look, name)}>
              保存搭配
            </button>
            <button onClick={() => void save(standard)}>恢复默认</button>
            {dirty && (
              <button onClick={() => void save(look)}>
                <Check />
                应用更改
              </button>
            )}
          </div>
          <div className="cinemaLine">
            {s.looks?.map((x) => (
              <span key={x.name}>
                <button onClick={() => void save(x.value)}>{x.name}</button>
                <button
                  aria-label={'删除搭配 ' + x.name}
                  onClick={() => void act('removeLook', { name: x.name })}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

type Feed = {
  job: string
  index: number
  time: number
  mode: string
  status: string
  live: boolean
  image: string
  replays: { id: string; index: number }[]
}
export function Viewfinder({ s }: { s: StudioState }) {
  const [feed, set] = useState<Feed>(),
    [playing, select] = useState(''),
    [listen, setListen] = useState(false)
  const ctx = useRef<AudioContext | null>(null)
  const active = s.jobs.find((j) => j.status === '运行中')?.id
  useEffect(() => {
    let stop = false,
      timer: number,
      after = 0,
      idx = -1,
      next = 0
    async function poll() {
      try {
        const f = await window.hub.studio('monitor', { offset: after })
        if (stop) return
        set(f)
        if (idx !== f.index) {
          after = 0
          idx = f.index
        }
        if (f.offset) after = f.offset
        const audio = ctx.current
        if (audio && listen && !playing && f.audio) {
          const bytes = Uint8Array.from(atob(f.audio), (s) => s.charCodeAt(0))
          const pcm = new Int16Array(bytes.buffer),
            buf = audio.createBuffer(2, pcm.length / 2, f.rate)
          for (let c = 0; c < 2; c++) {
            const out = buf.getChannelData(c)
            for (let j = 0; j < out.length; j++) out[j] = pcm[j * 2 + c] / 32768
          }
          const sound = audio.createBufferSource()
          sound.buffer = buf
          sound.connect(audio.destination)
          next = Math.max(next, audio.currentTime)
          if (next < audio.currentTime + 0.3) {
            sound.start(next)
            next += buf.duration
          }
        }
      } catch {
      } finally {
        if (!stop && active) timer = window.setTimeout(poll, 130)
      }
    }
    void poll()
    return () => {
      stop = true
      window.clearTimeout(timer)
    }
  }, [active, listen, playing])
  useEffect(
    () => () => {
      void ctx.current?.close()
    },
    [],
  )
  if (!feed?.job || !s.jobs.some((j) => j.id === feed.job)) return null
  const replay = feed.replays.find((x) => x.id === playing)
  if (!feed.live && !feed.replays.length) return null
  return (
    <div className="cinemaBox cinemaLive">
      {replay ? (
        <video key={replay.id} controls autoPlay src={'studio-media://monitor/' + replay.id} />
      ) : feed.live && feed.image ? (
        <img alt="实时录制预览" src={'data:image/jpeg;base64,' + feed.image} />
      ) : null}
      <div>
        <strong>
          {replay
            ? '原声回看 · 第 ' + (replay.index + 1) + ' 段'
            : feed.live
              ? '第 ' +
                (feed.index + 1) +
                ' 段 · ' +
                feed.time.toFixed(1) +
                ' 秒 · ' +
                (!listen && feed.status === '同步监听' ? '原声可监听' : feed.status)
              : '本次采集原片'}
        </strong>
        <p>回看仅保留至下一任务开始或退出软件。</p>
        <div className="cinemaLine">
          {feed.live && feed.mode !== 'background' && (
            <button
              aria-pressed={listen}
              onClick={() => {
                if (!ctx.current) ctx.current = new AudioContext()
                void ctx.current.resume()
                setListen(!listen)
              }}
            >
              <Headphones size={14} />
              {listen ? '关闭监听' : '开启监听'}
            </button>
          )}
          {replay && <button onClick={() => select('')}>{feed.live ? '返回采集' : '关闭回看'}</button>}
          {feed.replays.map((x) => (
            <button key={x.id} aria-pressed={x.id === playing} onClick={() => select(x.id)}>
              第 {x.index + 1} 段
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

import {CaptureSettings,Viewfinder} from './Cinema'
import { draftName } from '../../shared/editor-name'
import { Storage } from './Storage'
import { directions, styled, type Style, estimate } from '../../shared/production'
import { useState, useEffect, useRef } from 'react'
import {
  angles,
  angleLabel,
  candidates,
  demoTime,
  mappedSeconds,
  makeClip,
  presets,
  type Edit,
  type StudioState,
  type TimelineClip,
  type Key,
} from '../../shared/studio'
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Check,
  Clapperboard,
  Download,
  FolderOpen,
  Music2,
  Plus,
  Redo2,
  RefreshCw,
  Scissors,
  Trash2,
  Undo2,
  Video,
  Film,
  Eye,
  ScanLine,
  Settings2,
  Star,
  Upload,
} from 'lucide-react'
import { Services } from './Services'
import './studio.css'
const tabs = ['录像与选手', '挑选高光', '预览与精剪', '导出与队列']
const clock = (n: number) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
const jobLabels = { preview: '样片', film: '成片', raw: '独立素材', angles: '运镜素材' } as const
export function StudioPage({
  editing,
  providers,
  notify,
  navigate,
}: {
  editing?: boolean
  providers: boolean
  notify: (s: string) => void
  navigate: (s: string) => void
}) {
  const [loadError, setLoadError] = useState('')
  const [state, setState] = useState<StudioState>(),
    [tab, go] = useState(editing ? 2 : 0),
    [all, setAll] = useState(false),
    [index, focus] = useState(0),
    [title, name] = useState(''),
    [panel, show] = useState('属性'),
    [style, setStyle] = useState<Style>('赛事精选'),
    [styleName, setStyleName] = useState(''),
    [prompt, ask] = useState(''),
    [service, choose] = useState('codex'),
    [reviewer, setReviewer] = useState('codex'),
    [filter, setFilter] = useState(''),
    [preset, quality] = useState('1440p60'),
    [wav, setWav] = useState(false),
    [view, play] = useState(''),
    [onlySelected, filterSelected] = useState(false),
    [playerQuery, setPlayerQuery] = useState(''),
    [localOnly, setLocalOnly] = useState(false),
    [rangeEnd, endAt] = useState(-1),
    [drag, setDrag] = useState(-1),
    [working, setWorking] = useState(false),
    [editorTarget, setEditorTarget] = useState<'jianying' | 'resolve'>('jianying'),
    [editorSource, setEditorSource] = useState(''),
    [editorName, setEditorName] = useState(''),
    [editorDesign, setEditorDesign] = useState<'codex' | 'preserve'>('codex'),
    [editorRequest, setEditorRequest] = useState('')
  const monitor = useRef<HTMLVideoElement>(null)
  const rev = useRef(-1)
  function update(data: any) {
    if (data?.projects && data.revision >= rev.current) {
      setLoadError('')
      rev.current = data.revision
      setState(data)
    }
  }
  async function act(command: string, value?: any) {
    try {
      const data = await window.hub.studio(command, value)
      if (command === 'state') setLoadError('')
      update(data)
      return data
    } catch (e) {
      if (command === 'state')
        setLoadError((e as Error).message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
      else notify((e as Error).message)
    }
  }
  useEffect(() => {
    let stopped = false
    let timer: number
    async function refresh() {
      if (!document.hidden) await act('state', rev.current)
      if (!stopped) timer = window.setTimeout(refresh, 1200)
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])
  const warning = loadError && (
    <div className="notice error" role="alert">
      <span>工坊同步失败 · {loadError}</span>
      <button className="button" onClick={() => void act('state')}>
        重试
      </button>
    </div>
  )
  if (!state) return warning || <div role="status">正在打开工坊…</div>
  const s = state,
    p = s.projects.find((x) => x.id === s.active)!,
    e = p.edit
  const assets = s.assets.filter((a) => p.assets.includes(a.id)),
    highlights = assets.flatMap((a) => a.highlights)
  const roster = [...new Map(assets.flatMap((a) => Object.values(a.players)).map((x) => [x.id, x])).values()]
  const pool = candidates(p, s.assets),
    picks = pool.filter(
      (h) =>
        (all || h.score >= 70) &&
        (h.label + ' ' + h.weapon + ' R' + h.round).toLowerCase().includes(filter.trim().toLowerCase()),
    )
  const locate = (c: TimelineClip) => highlights.find((h) => h.id === c.ref)!
  const asset = (id: string) => s.assets.find((a) => a.id === id)!
  const selected = Math.max(0, Math.min(index, e.clips.length - 1)),
    clip = e.clips[selected],
    h = clip && locate(clip)
  const hasCode = h && asset(h.asset).players[clip.angle === 'opponent' ? h.opponent : h.player]?.hasCrosshair
  const duration = (c: TimelineClip) => {
    const hit = locate(c),
      d =
        ((c.angle === 'opponent' ? Math.max(c.start, Math.min(c.end, hit.first)) : c.end) - c.start) /
        asset(hit.asset).rate
    return mappedSeconds(d, d, c.speed, c.ramp)
  }
  const total = e.clips.reduce((sum, c) => sum + duration(c), 0)
  const starts = e.clips.map((_, i) => e.clips.slice(0, i).reduce((t, c) => t + duration(c), 0))
  const latest = s.jobs.find(
    (j) =>
      j.project === p.id &&
      j.status === '完成' &&
      j.files.length &&
      (view ? j.id === view : (j.kind === 'preview' || j.kind === 'film') && j.revision === p.revision),
  )
  const change = (data: Partial<Edit>) => {
    play('')
    return act('edit', { edit: { ...e, ...data }, rev: p.revision, id: p.id })
  }
  function patch(part: Partial<TimelineClip>) {
    void change({ clips: e.clips.map((c, i) => (i === selected ? { ...c, ...part } : c)) })
  }
  function select(opts: object) {
    void act('select', { players: p.players, assets: p.assets, target: p.target, ...opts })
  }
  function move(from: number, to: number) {
    if (from < 0 || to < 0 || to >= e.clips.length) return
    const list = [...e.clips]
    list.splice(to, 0, ...list.splice(from, 1))
    void change({ clips: list })
    focus(to)
  }
  function keyframe(k: Key, i: number) {
    const keys = clip.keys.slice()
    keys[i] = k
    patch({ keys })
  }
  const suggested = tab === 1 ? styled(style, pool, s.assets, p) : []
  const plan = tab === 4 && e.clips.length ? estimate(p, s.assets, preset, 'film', false) : null
  const styles = (
    <select aria-label="剪辑风格" value={style} onChange={(ev) => setStyle(ev.target.value as Style)}>
      {Object.keys(directions).map((k) => (
        <option key={k}>{k}</option>
      ))}
    </select>
  )
  const saved = !!s.styles?.length && (
    <select
      aria-label="载入个人预设"
      value=""
      onChange={(ev) => {
        const item = s.styles?.find((x) => x.name === ev.target.value)
        if (!item) return
        setStyle(item.style)
        setStyleName(item.name)
        ask(item.prompt)
        void change({ game: item.game, music: item.music, grade: item.grade })
      }}
    >
      <option value="">个人预设</option>
      {s.styles.map((x) => (
        <option key={x.name}>{x.name}</option>
      ))}
    </select>
  )
  async function applySuggested(film: boolean) {
    const data = await change({ clips: suggested })
    if (!data) return
    focus(0)
    play('')
    if (film) await create('film')
    else go(2)
  }
  const wrap = (h: (typeof pool)[number]) => (
    <button
      key={h.id}
      className={'hsitem ' + (tab === 1 && e.clips.some((c) => c.ref === h.id) ? 'chosen' : '')}
      onClick={() => {
        if (tab === 1 && e.clips.some((c) => c.ref === h.id)) {
          void change({ clips: e.clips.filter((c) => c.ref !== h.id) })
          return
        }
        void change({ clips: [...e.clips, makeClip(h)] })
        focus(e.clips.length)
      }}
    >
      <strong>
        <b>{h.score}</b> {asset(h.asset).players[h.player]?.name} · R{h.round}
      </strong>
      <small>
        {h.label}　{h.weapon}
      </small>
      <small>
        {asset(h.asset).map} · {((h.end - h.start) / asset(h.asset).rate).toFixed(1)} s　
        {tab === 1 && e.clips.some((c) => c.ref === h.id) ? '✓ 已选' : '＋ 加入'}
      </small>
    </button>
  )
  async function create(kind: string) {
    if (!s.components.length) {
      go(4)
      notify('先在导出页安装录制组件')
      return
    }
    if (await act('render', { kind, preset: kind === 'preview' ? '720p30' : preset, wav })) go(4)
  }
  const exporters = (
    <fieldset className="hsrow exportSet" disabled={!e.clips.length}>
      <select aria-label="导出画质" value={preset} onChange={(e) => quality(e.target.value)}>
        {Object.keys(presets).map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      <button onClick={() => void create('preview')}>
        <Eye />
        样片
      </button>
      <button onClick={() => void create('raw')}>
        <Video />
        独立素材
      </button>
      <button onClick={() => void create('angles')}>运镜素材</button>
      <button className="primary" onClick={() => void create('film')}>
        <Film />
        导出集锦
      </button>
    </fieldset>
  )
  const editorJobs = s.jobs.filter((job) => job.status === '完成' && job.files.some((file) => /\.mp4$/i.test(file)))
  const preferredSource = editorJobs.find((job) => job.project === p.id)?.id || editorJobs[0]?.id || 'local'
  const editorSourceValue =
    editorSource === 'local' || editorJobs.some((job) => job.id === editorSource) ? editorSource : preferredSource
  const editorJob = editorJobs.find((job) => job.id === editorSourceValue)
  const editorProjectName = editorJob
    ? s.projects.find((item) => item.id === editorJob.project)?.name || p.name
    : p.name
  const editorPlaceholder =
    editorTarget === 'jianying' ? draftName(editorProjectName) : (editorProjectName + ' · 达芬奇').slice(0, 80)
  async function writeEditor() {
    const data = await act('editor', {
      target: editorTarget,
      job: editorSourceValue === 'local' ? undefined : editorSourceValue,
      name: editorName,
      design: editorDesign === 'codex',
      request: editorRequest,
    })
    if (data) {
      setEditorName('')
      if (data.status) notify(data.status)
    }
  }
  return (
    <section
      className="hs"
      onDragOver={(ev) => ev.preventDefault()}
      onDrop={(ev) => {
        ev.preventDefault()
        if (ev.dataTransfer.files.length)
          window.hub
            .dropped(Array.from(ev.dataTransfer.files))
            .then(update)
            .catch((x) => notify(x.message))
      }}
    >
      {warning}
      {providers ? (
        <Services profiles={s.profiles} act={act} />
      ) : (
        <>
          <div role="navigation" className="flowSteps" aria-label="剪辑步骤">
            {tabs.map((t, i) => {
              const stage = i === 3 ? 4 : i
              return (
                <button
                  key={t}
                  aria-current={(tab === 3 ? 2 : tab) === stage ? 'step' : undefined}
                  onClick={() => {
                    if (tab === 3) show('运镜')
                    go(stage)
                  }}
                >
                  <b>0{i + 1}</b>
                  <span>
                    {t}
                    <small>
                      {
                        [
                          assets.length + ' 份已选',
                          pool.length + ' 个候选',
                          e.clips.length + ' 个镜头',
                          s.jobs.filter((j) => j.status === '运行中').length + ' 个运行中',
                        ][i]
                      }
                    </small>
                  </span>
                </button>
              )
            })}
          </div>
          <div className="hsrow hsbar">
            <select
              aria-label="当前剪辑项目"
              value={s.active}
              onChange={(ev) => {
                play('')
                focus(0)
                void act('switch', ev.target.value)
              }}
            >
              {s.projects.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.name}
                </option>
              ))}
            </select>
            <small>
              {assets.length} 张地图　{e.clips.length} 段　{clock(total)}
            </small>
            <span className="spacer" />
            <Storage act={act} status={s.status} />
            <small className="hsstatus" title={s.status}>
              {s.status}
            </small>
            {tab === 2 && (
              <>
                <select
                  value=""
                  onChange={(ev) => {
                    if (ev.target.value) void act('restore', Number(ev.target.value) - 1)
                  }}
                >
                  <option value="">历史版本</option>
                  {p.past
                    .map((item, i) => (
                      <option value={i + 1} key={i}>
                        {i + 1} · {item.title}前
                      </option>
                    ))
                    .reverse()}
                </select>
                <button disabled={!p.past.length} onClick={() => void act('undo')}>
                  <Undo2 />
                </button>
                <button disabled={!p.future.length} onClick={() => void act('redo')}>
                  <Redo2 />
                </button>
              </>
            )}
          </div>
          {tab === 0 && (
            <>
              <div className="hsrow">
                <h2>项目录像</h2>
                <span className="spacer" />
                <input placeholder="新项目名称" value={title} onChange={(ev) => name(ev.target.value)} />
                <button
                  onClick={() => {
                    void act('new', title).then((result) => {
                      if (result) {
                        name('')
                        play('')
                        focus(0)
                      }
                    })
                  }}
                >
                  <Plus />
                  新建项目
                </button>
                <button
                  onClick={() => {
                    void act('branch', title).then((result) => {
                      if (result) {
                        name('')
                        play('')
                        focus(0)
                      }
                    })
                  }}
                >
                  复制当前版本
                </button>
              </div>
              <div className="sourceGrid">
                <div className="matchSource">
                  <div className="hsdrop">
                    <Upload />
                    <div>
                      <strong>拖入比赛录像或压缩包</strong>
                      <p>本机分析 · 支持 DEM、ZST、GZ、BZ2、ZIP、RAR、7Z</p>
                    </div>
                    <div className="sourceActions">
                      <button onClick={() => void act('import', { type: 'folder' })}>
                        <FolderOpen />
                        文件夹
                      </button>
                      <button className="primary" onClick={() => void act('import', { type: 'files' })}>
                        选择录像
                      </button>
                    </div>
                  </div>
                  <div className="hsrow">
                    <h3>已分析的录像</h3>
                    <button onClick={() => filterSelected(!onlySelected)}>
                      {onlySelected ? '显示全部' : '只看已选'}
                    </button>
                    <button onClick={() => navigate('library')}>从本地库选择</button>
                    <button onClick={() => void act('legacy')}>导入本地库</button>
                    <span className="spacer" />
                    <button onClick={() => navigate('players')}>按选手 ID 找比赛</button>{' '}
                  </div>
                  {!(onlySelected ? assets : s.assets).length && (
                    <div className="studio-empty">
                      {onlySelected
                        ? '当前项目还没有选中录像，点击「显示全部」查看所有素材。'
                        : '导入后会在本机分析选手和击杀。选择录像和选手，即可查看推荐高光。'}
                    </div>
                  )}
                  {[...(onlySelected ? assets : s.assets)]
                    .sort((x, y) => (y.date || y.fileTime || 0) - (x.date || x.fileTime || 0))
                    .map((a) => (
                      <div
                        className={'hsrow hsline match-row ' + (p.assets.includes(a.id) ? 'included' : '')}
                        key={a.id}
                      >
                        <input
                          aria-label="加入项目"
                          type="checkbox"
                          checked={p.assets.includes(a.id)}
                          onChange={() =>
                            select({
                              assets: p.assets.includes(a.id)
                                ? p.assets.filter((id) => id !== a.id)
                                : p.assets.concat(a.id),
                            })
                          }
                        />
                        <div title={a.name}>
                          <strong>{a.map}</strong>
                          <small className="matchTime">{demoTime(a)}</small>
                        </div>
                        <span>
                          {a.rounds[0]?.teamT || 'T'}　vs　{a.rounds[0]?.teamCT || 'CT'}
                        </span>
                        <small>
                          {a.pov ? '个人视角，录制受限' : '全场'} · {a.rounds.length} 回合
                        </small>
                        <span className="spacer" />
                        <b>{a.highlights.filter((x) => x.score >= 70).length} 精选</b>
                      </div>
                    ))}
                  <details className="watchPanel">
                    <summary>自动监控 · {s.watch.length} 个目录</summary>
                    <div className="hsrow">
                      <button onClick={() => void act('watch')}>
                        <Plus />
                        添加文件夹
                      </button>
                    </div>
                    <p>运行时自动分析新文件并加入录像列表。勾选后加入当前项目，原件保留在原目录。</p>
                    {s.watch.map((w) => (
                      <div className="hsrow hsline" key={w}>
                        {w}
                        <button onClick={() => void act('unwatch', w)}>取消监控</button>
                      </div>
                    ))}
                  </details>
                </div>
                <div className="cast">
                  <div className="hsrow">
                    <h2>选择选手</h2>
                    <small>星标保存我的账号 · 跨地图匹配</small>
                    <span className="spacer" />
                    <button onClick={() => select({ players: [] })}>全场</button>
                    <button disabled={!s.accounts.length} onClick={() => select({ players: s.accounts })}>
                      我的账号
                    </button>
                  </div>
                  <div className="players">
                    <input
                      placeholder="搜索昵称或 SteamID"
                      value={playerQuery}
                      onChange={(ev) => setPlayerQuery(ev.target.value)}
                    />
                    {roster
                      .filter((x) => (x.name + x.id).toLowerCase().includes(playerQuery.toLowerCase()))
                      .sort((a, b) => Number(p.players.includes(b.id)) - Number(p.players.includes(a.id)))
                      .map((x) => (
                        <div className={'hsrow ' + (p.players.includes(x.id) ? 'chosen' : '')} key={x.id}>
                          <button
                            onClick={() =>
                              select({
                                players: p.players.includes(x.id)
                                  ? p.players.filter((y) => y !== x.id)
                                  : p.players.concat(x.id),
                              })
                            }
                          >
                            {p.players.includes(x.id) && <Check />}
                            {x.name}
                          </button>
                          <span className="spacer" />
                          <small>{highlights.filter((h) => h.player === x.id && h.score >= 70).length} 精选</small>
                          <button onClick={() => void act('account', x.id)} title="设为我的选手">
                            <Star fill={s.accounts.includes(x.id) ? '#eba263' : 'none'} />
                          </button>
                        </div>
                      ))}
                  </div>
                  <button
                    className="primary onward"
                    disabled={!assets.length || !pool.length}
                    onClick={() => {
                      setFilter('')
                      go(1)
                    }}
                  >
                    查看推荐 · {pool.length} 个候选 <ChevronRight />
                  </button>
                </div>
              </div>
            </>
          )}
          {tab === 1 && (
            <>
              <div className="proposal">
                <div>
                  <small>
                    推荐方案　/　
                    {p.players.length
                      ? roster
                          .filter((x) => p.players.includes(x.id))
                          .map((x) => x.name)
                          .join('、')
                      : '全场'}
                  </small>
                  <h2>
                    {suggested.length} 个镜头　{clock(suggested.reduce((n, c) => n + duration(c), 0))}
                  </h2>
                  <span>
                    {assets.length} 张地图 · {p.audio ? p.audio.name : '游戏原声'} · 第一视角优先
                  </span>
                </div>
                <div className="spacer" />
                {styles}
                {saved}
                <button onClick={() => void act('music')}>
                  {p.audio ? p.audio.bpm + ' BPM · 换音乐' : '导入配乐'}
                </button>
                <button disabled={!suggested.length} onClick={() => void applySuggested(false)}>
                  采用并精剪
                </button>
                <button className="primary" disabled={!suggested.length} onClick={() => void applySuggested(true)}>
                  一键出片 · {preset}
                </button>
              </div>
              <div className="cutstrip">
                {suggested.map((c, i) => (
                  <button
                    key={i}
                    title={locate(c).label}
                    onClick={() => {
                      setAll(true)
                      setFilter('R' + locate(c).round)
                    }}
                  >
                    <small>
                      {i + 1}　{angleLabel[angles.indexOf(c.angle)]}
                    </small>
                    <strong>
                      {asset(locate(c).asset).map.replace('de_', '')} · R{locate(c).round}
                    </strong>
                    <span>
                      {duration(c).toFixed(1)}s　{locate(c).weapon}
                    </span>
                  </button>
                ))}
              </div>
              <div className="hsrow">
                <h3>手动选段</h3>
                <small>点击候选加入或移出时间线。采用推荐会重新编排，可撤销。</small>
                <span className="spacer" />
                <button onClick={() => go(2)} disabled={!e.clips.length}>
                  精剪已选 {e.clips.length} 段 →
                </button>
              </div>
              <div className="hsrow hsbar">
                <h3>{picks.length} 段候选</h3>
                <input placeholder="武器 / 标签 / 回合" value={filter} onChange={(ev) => setFilter(ev.target.value)} />
                <button onClick={() => setAll(!all)}>{all ? '只看精选' : '全部击杀'}</button>
                <span className="spacer" />
                目标{' '}
                <input
                  type="number"
                  key={p.id}
                  defaultValue={p.target}
                  onBlur={(ev) => select({ target: Number(ev.target.value) })}
                />
                秒
                <button
                  disabled={!picks.length}
                  onClick={() => void change({ clips: picks.slice(0, 60).map(makeClip) })}
                >
                  选入当前列表 · 最多 60 段
                </button>{' '}
              </div>
              <div className="players">{picks.map(wrap)}</div>
            </>
          )}
          {(tab === 2 || tab === 3) && (
            <>
              <div className="workbench">
                <div className="hslist">
                  <button
                    onClick={() => {
                      setAll(!all)
                    }}
                  >
                    {all ? '所有候选' : '精选片段'} · {picks.length}
                  </button>
                  {picks.map(wrap)}
                  {!picks.length && <button onClick={() => go(1)}>选择选手</button>}
                </div>
                <div className="hsmonitor">
                  {latest ? (
                    <>
                      <video
                        key={latest.id}
                        ref={monitor}
                        controls
                        onTimeUpdate={(event) => {
                          if (
                            latest.revision !== p.revision ||
                            !['film', 'preview'].includes(latest.kind) ||
                            event.currentTarget.paused
                          )
                            return
                          const i = starts.findLastIndex((t) => t <= event.currentTarget.currentTime)
                          if (i >= 0 && i !== selected) {
                            focus(i)
                            event.currentTarget
                              .closest('.hs')
                              ?.querySelector('.hsrail')
                              ?.children[i]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
                          }
                        }}
                        src={'studio-media://' + latest.id + '/0'}
                      />
                      <small>
                        {latest.revision === p.revision ? '当前版本' : '正在查看历史版本'} · {latest.preset} ·{' '}
                        {latest.id.slice(0, 8)}
                      </small>
                    </>
                  ) : (
                    <div className="hsblank">
                      <Clapperboard />
                      <strong>{h ? asset(h.asset).map + ' / R' + h.round : '没有已生成的样片'}</strong>
                      <p>{h ? h.label : '先导入 Demo 并选择选手'}</p>
                      <button disabled={!clip} onClick={() => void create('preview')}>
                        生成低清预览
                      </button>
                    </div>
                  )}
                  <div className="hsrow">
                    <button onClick={() => void act('music')}>
                      <Music2 />
                      {p.audio?.name || '导入音乐'}
                    </button>
                    {p.audio && (
                      <>
                        <small>{p.audio.bpm} BPM</small>
                        <button onClick={() => void act('detach')}>移除</button>
                      </>
                    )}
                    <span className="spacer" />
                    <button onClick={() => void change({ clips: styled(style, pool, s.assets, p) })}>重新编排</button>
                    {latest && (
                      <button disabled={!clip} onClick={() => void create('preview')}>
                        更新样片
                      </button>
                    )}
                  </div>
                </div>
                <div className="hsright">
                  <div className="hsrow">
                    {['属性', '运镜', 'AI 导演'].map((t) => (
                      <button
                        key={t}
                        className={(tab === 3 ? '运镜' : panel) === t ? 'chosen' : ''}
                        onClick={() => {
                          go(2)
                          show(t)
                        }}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  {tab === 2 && panel === 'AI 导演' ? (
                    <>
                      <select value={service} onChange={(ev) => choose(ev.target.value)}>
                        {s.profiles.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                      <button onClick={() => navigate('providers')}>
                        <Settings2 />
                        配置服务
                      </button>
                      <label>
                        <input
                          type="checkbox"
                          checked={localOnly}
                          disabled={!clip}
                          onChange={(ev) => setLocalOnly(ev.target.checked)}
                        />
                        只改选中范围
                      </label>
                      {localOnly && clip && (
                        <label>
                          第 {selected + 1} 段至
                          <select
                            value={Math.min(e.clips.length - 1, Math.max(selected, rangeEnd))}
                            onChange={(ev) => endAt(+ev.target.value)}
                          >
                            {e.clips.map(
                              (c, i) =>
                                i >= selected && (
                                  <option key={i} value={i}>
                                    第 {i + 1} 段 · R{locate(c).round}
                                  </option>
                                ),
                            )}
                          </select>
                        </label>
                      )}
                      <div className="hsrow">
                        {styles}
                        {saved}
                      </div>
                      <small>{directions[style]}</small>
                      <textarea
                        value={prompt}
                        onChange={(ev) => ask(ev.target.value)}
                        placeholder="保留残局博弈，把连续三杀放到最后…"
                      />
                      <div className="hsrow">
                        <input
                          aria-label="预设名称"
                          style={{ minWidth: 0, width: 110 }}
                          maxLength={32}
                          placeholder="预设名称"
                          value={styleName}
                          onChange={(ev) => setStyleName(ev.target.value)}
                        />
                        <button
                          disabled={!styleName.trim()}
                          title="保存当前风格、导演指令、音量和调色。同名覆盖。"
                          onClick={() => void act('saveStyle', { name: styleName, style, prompt })}
                        >
                          保存预设
                        </button>
                        {s.styles?.some((x) => x.name === styleName) && (
                          <button aria-label="删除预设" onClick={() => void act('deleteStyle', styleName)}>
                            <Trash2 />
                          </button>
                        )}
                      </div>
                      <label>
                        审片模型
                        <select value={reviewer} onChange={(ev) => setReviewer(ev.target.value)}>
                          {s.profiles
                            .filter((a) => a.vision)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={p.images}
                          onChange={(ev) => void act('images', ev.target.checked)}
                        />
                        允许本项目提交关键帧
                      </label>
                      <div className="hsrow">
                        {working ? (
                          <button onClick={() => void act('cancelAI')}>取消生成</button>
                        ) : (
                          ['生成分镜', '审片调整'].map((x, i) => (
                            <button
                              key={i}
                              className={i ? '' : 'primary'}
                              disabled={!!i && !p.images}
                              onClick={async () => {
                                setWorking(true)
                                await act('direct', {
                                  id: i ? reviewer : service,
                                  request: directions[style] + ' 本次要求优先：' + prompt,
                                  range:
                                    localOnly && clip
                                      ? [selected, Math.min(e.clips.length - 1, Math.max(selected, rangeEnd))]
                                      : undefined,
                                  review: i,
                                })
                                setWorking(false)
                              }}
                            >
                              {x}
                            </button>
                          ))
                        )}
                      </div>
                      <button
                        disabled={!p.images || working}
                        onClick={async () => {
                          setWorking(true)
                          await act('reviewLoop', {
                            id: reviewer,
                            request: directions[style] + ' 本次要求优先：' + prompt,
                            range:
                              localOnly && clip
                                ? [selected, Math.min(e.clips.length - 1, Math.max(selected, rangeEnd))]
                                : undefined,
                          })
                          setWorking(false)
                        }}
                      >
                        生成样片并审片 · 最多两轮
                      </button>
                      {p.notes.map((n, i) => (
                        <p key={i}>{n}</p>
                      ))}
                    </>
                  ) : clip && h ? (
                    tab === 3 || panel === '运镜' ? (
                      <>
                        <select
                          value={clip.angle}
                          onChange={(ev) => {
                            const angle = ev.target.value as TimelineClip['angle']
                            if (angle === 'custom' && clip.keys.length < 2) {
                              void act('seed', { index: selected })
                              return
                            }
                            patch({ angle })
                          }}
                        >
                          {angles.map((a, i) => (
                            <option key={a} value={a}>
                              {angleLabel[i]}
                            </option>
                          ))}
                        </select>
                        <button onClick={() => void act('author', { index: selected })}>在 CS2 摆机位</button>
                        <p>
                          F5 标记 · F6 播放 · F7 自由镜头 · F8 保存退出。自动运镜检查地图静态碰撞，可能回退到主视角。
                        </p>
                        {clip.keys.map((k, i) => (
                          <details key={i}>
                            <summary>
                              关键帧 {i + 1} · {k.tick}
                            </summary>
                            {(Object.keys(k) as (keyof Key)[]).map((a) => (
                              <label key={a}>
                                {a}
                                <input
                                  type="number"
                                  key={k[a]}
                                  defaultValue={k[a]}
                                  onBlur={(ev) => keyframe({ ...k, [a]: Number(ev.target.value) }, i)}
                                />
                              </label>
                            ))}
                            <button
                              disabled={clip.keys.length <= 2}
                              onClick={() => patch({ keys: clip.keys.filter((_, j) => i !== j) })}
                            >
                              移除
                            </button>
                          </details>
                        ))}
                        {clip.keys.length >= 2 && (
                          <button
                            onClick={() => {
                              const keys = clip.keys.slice()
                              const i = keys.findIndex((k, j) => j > 0 && k.tick - keys[j - 1].tick > 1)
                              if (i > 0) {
                                keys.splice(i, 0, {
                                  ...keys[i - 1],
                                  tick: Math.floor((keys[i].tick + keys[i - 1].tick) / 2),
                                })
                                patch({ keys })
                              }
                            }}
                          >
                            插入关键帧
                          </button>
                        )}
                        <div className="hsrow">
                          <button onClick={() => void act('path', { index: selected })}>导入路径</button>
                          <button
                            disabled={!clip.keys.length}
                            onClick={() => void act('path', { index: selected, save: true })}
                          >
                            保存
                          </button>
                        </div>
                      </>
                    ) : (
                      <div key={p.revision + '-' + selected} className="props">
                        <h3>
                          R{h.round} · {h.label}
                        </h3>
                        <label>
                          本段 HUD
                          <select
                            aria-label="本段 HUD"
                            value={clip.hud === undefined ? 'auto' : clip.hud ? 'show' : 'hide'}
                            onChange={(ev) =>
                              patch({
                                hud: ev.target.value === 'auto' ? undefined : ev.target.value === 'show',
                              })
                            }
                          >
                            <option value="auto">跟随项目</option>
                            <option value="show">显示</option>
                            <option value="hide">隐藏</option>
                          </select>
                        </label>
                        <small>
                          {(clip.hud ??
                          (e.hud === 'show' || (e.hud !== 'hide' && ['pov', 'opponent'].includes(clip.angle))))
                            ? '原生界面 · 击杀栏 · ' +
                              (e.crosshair === 'green'
                                ? '绿色准星'
                                : hasCode === false
                                  ? '未记录选手准星，使用绿色准星'
                                  : hasCode
                                    ? '录像选手准星'
                                    : '优先选手准星')
                            : '干净画面'}
                        </small>
                        {(['start', 'end', 'speed'] as const).map((k, i) => (
                          <label key={k}>
                            {['入点 Tick', '出点 Tick', '播放速度'][i]}
                            <input
                              type="number"
                              step={i === 2 ? 0.1 : 1}
                              defaultValue={clip[k]}
                              onBlur={(ev) => {
                                if (+ev.target.value !== clip[k]) patch({ [k]: +ev.target.value })
                              }}
                            />
                          </label>
                        ))}
                        <small>
                          范围 {h.min}–{h.max} · {duration(clip).toFixed(1)} 秒
                        </small>
                        {clip.speed !== 1 && (
                          <label>
                            平滑变速 · 两端回原速
                            <input
                              type="checkbox"
                              checked={!!clip.ramp}
                              onChange={(ev) => patch({ ramp: ev.target.checked })}
                            />
                          </label>
                        )}
                        {(['game', 'music', 'offset'] as const).map((k, i) => (
                          <label key={k}>
                            {['游戏音量', '配乐音量', '音乐起点 s'][i]}
                            <input
                              type="number"
                              step=".1"
                              defaultValue={e[k]}
                              onBlur={(ev) => {
                                if (+ev.target.value !== e[k]) void change({ [k]: +ev.target.value })
                              }}
                            />
                          </label>
                        ))}
                        <label>
                          开场选手名
                          <input
                            type="checkbox"
                            checked={e.title !== false}
                            onChange={() => void change({ title: e.title === false })}
                          />
                        </label>
                        <label>
                          轻度调色
                          <input type="checkbox" checked={e.grade} onChange={() => void change({ grade: !e.grade })} />
                        </label>
                        <button
                          disabled={clip.angle === 'custom' || h.last <= clip.start + 64 || h.last >= clip.end}
                          onClick={() => {
                            const list = e.clips.slice(),
                              cut = Math.max(clip.start + 16, h.last - Math.round(asset(h.asset).rate * 0.85))
                            list.splice(selected, 1, clip, {
                              ...clip,
                              start: cut,
                              end: Math.min(clip.end, h.last + Math.round(asset(h.asset).rate * 0.85)),
                              angle: 'side',
                              speed: 0.5,
                              ramp: true,
                            })
                            void change({ clips: list })
                          }}
                        >
                          末杀半速回放
                        </button>
                        <button
                          disabled={clip.angle === 'custom'}
                          onClick={() => {
                            const mid = Math.floor((clip.start + clip.end) / 2)
                            const list = e.clips.slice()
                            list.splice(selected, 1, { ...clip, end: mid }, { ...clip, start: mid })
                            void change({ clips: list })
                          }}
                        >
                          <Scissors />
                          从中间切分
                        </button>
                        <button onClick={() => void change({ clips: e.clips.filter((_, i) => i !== selected) })}>
                          <Trash2 />
                          移除
                        </button>
                      </div>
                    )
                  ) : (
                    <p>请先在时间线选择片段。</p>
                  )}
                </div>
              </div>
              <div className="timeline">
                <div className="hsrow">
                  时间线 · {clock(total)}
                  <span className="spacer" />
                  <button onClick={() => move(selected, selected - 1)}>前移</button>
                  <button onClick={() => move(selected, selected + 1)}>后移</button>
                  <button onClick={() => void change({ clips: [] })}>清空</button>
                </div>
                <div className="hsrail">
                  {e.clips.map((c, i) => (
                    <button
                      draggable
                      key={i}
                      onDragStart={() => setDrag(i)}
                      onDragOver={(ev) => ev.preventDefault()}
                      onDrop={(ev) => {
                        ev.stopPropagation()
                        move(drag, i)
                        setDrag(-1)
                      }}
                      onClick={() => {
                        focus(i)
                        endAt(-1)
                        if (
                          monitor.current &&
                          latest?.revision === p.revision &&
                          ['film', 'preview'].includes(latest.kind)
                        )
                          monitor.current.currentTime = starts[i]
                      }}
                      title={clock(starts[i]) + ' · ' + asset(locate(c).asset).map + ' · ' + locate(c).label}
                      className={i === selected ? 'current' : ''}
                      style={{ flexGrow: duration(c) }}
                    >
                      <strong>
                        {i + 1} · R{locate(c).round}　{duration(c).toFixed(1)}s
                      </strong>
                      <small>
                        {angleLabel[angles.indexOf(c.angle)]} · {c.speed}×
                      </small>
                    </button>
                  ))}
                </div>
                {p.audio && (
                  <div className="wave">
                    {p.audio.peaks.map((x, i) => (
                      <i key={i} style={{ height: Math.max(3, x) + '%' }} />
                    ))}
                  </div>
                )}
              </div>
              <div className="hsrow">
                <div className="hud-options">
                  <label>
                    项目 HUD
                    <select
                      aria-label="项目 HUD"
                      value={e.hud ?? 'auto'}
                      onChange={(ev) => void change({ hud: ev.target.value as Edit['hud'] })}
                    >
                      <option value="auto">仅第一视角</option>
                      <option value="show">全部显示</option>
                      <option value="hide">全部隐藏</option>
                    </select>
                  </label>
                  <label>
                    准星
                    <select
                      aria-label="准星"
                      value={e.crosshair ?? 'player'}
                      onChange={(ev) => void change({ crosshair: ev.target.value as Edit['crosshair'] })}
                    >
                      <option value="player">优先选手</option>
                      <option value="green">绿色十字</option>
                    </select>
                  </label>
                </div>
                <label>
                  <input type="checkbox" checked={wav} onChange={() => setWav(!wav)} /> 素材另存 WAV
                </label>
                <span className="spacer" />
                <button className="primary" disabled={!clip} onClick={() => go(4)}>
                  下一步 · 导出 <ChevronRight />
                </button>
              </div>
            </>
          )}
          {tab === 4 && (
            <>
              <div className="hsrow">
                <h2>导出当前时间线</h2>
              </div>
              <CaptureSettings key={p.id} p={p} s={s} act={act}/>
              <Viewfinder s={s}/>
              <div className="proposal">
                <div>
                  <strong>
                    {p.name}　·　{clock(total)}
                  </strong>
                  <p>{e.clips.length ? '样片固定 720p30，独立素材只录第一视角。' : '请先挑选高光并生成时间线。'}</p>
                  <label>
                    <input type="checkbox" checked={wav} onChange={() => setWav(!wav)} />
                    素材另存 WAV
                  </label>
                </div>
                {exporters}
              </div>
              <div className="hsrow">
                <h2>交给剪辑软件</h2>
                <small>写入可继续编辑的工程，不代替最终导出</small>
              </div>
              <div className="proposal editorBox">
                <div className="hsrow">
                  <label>
                    剪辑软件
                    <select
                      aria-label="剪辑软件"
                      value={editorTarget}
                      onChange={(event) => setEditorTarget(event.target.value as 'jianying' | 'resolve')}
                    >
                      <option value="jianying">剪映 · AI 剪辑</option>
                      <option value="resolve">达芬奇 · AI 剪辑</option>
                    </select>
                  </label>
                  <label>
                    剪辑来源
                    <select
                      aria-label="剪辑来源"
                      value={editorSourceValue}
                      onChange={(event) => setEditorSource(event.target.value)}
                    >
                      {editorJobs.map((job) => (
                        <option key={job.id} value={job.id}>
                          {s.projects.find((item) => item.id === job.project)?.name || '其他项目'} ·{' '}
                          {jobLabels[job.kind]} · {job.preset}
                          {job.created ? ' · ' + new Date(job.created).toLocaleString() : ''}
                        </option>
                      ))}
                      <option value="local">本地 MP4…</option>
                    </select>
                  </label>
                  <label>
                    剪辑方案
                    <select
                      aria-label="剪辑方案"
                      value={editorDesign}
                      onChange={(event) => setEditorDesign(event.target.value as 'codex' | 'preserve')}
                    >
                      <option value="codex">Codex 设计剪辑</option>
                      <option value="preserve">保留现有顺序</option>
                    </select>
                  </label>
                </div>
                <div className="hsrow">
                  <label>
                    工程名称
                    <input
                      aria-label="剪辑工程名称"
                      value={editorName}
                      maxLength={editorTarget === 'jianying' ? 64 : 80}
                      placeholder={editorPlaceholder}
                      onChange={(event) => setEditorName(event.target.value)}
                    />
                  </label>
                  <label>
                    补充要求
                    <input
                      aria-label="剪辑补充要求"
                      value={editorRequest}
                      maxLength={300}
                      disabled={editorDesign === 'preserve'}
                      placeholder={editorDesign === 'preserve' ? '仅 Codex 设计时使用' : '可选：保留残局、节奏更快…'}
                      onChange={(event) => setEditorRequest(event.target.value)}
                    />
                  </label>
                  <span className="spacer" />
                  <button className="primary" disabled={s.editing} onClick={() => void writeEditor()}>
                    <Film />
                    {s.editing ? '正在处理…' : '写入可编辑工程'}
                  </button>
                </div>
                {editorTarget === 'jianying' && (
                  <div className="hsrow">
                    <small>草稿名预览　{draftName(editorProjectName, editorName)}　·　重名自动编号</small>
                    {s.lastDraft && (
                      <button disabled={s.editing} onClick={() => void act('reopenDraft')}>
                        打开上次草稿「{s.lastDraft}」
                      </button>
                    )}
                  </div>
                )}
                {s.status && (
                  <p role="status" style={{ overflowWrap: 'anywhere' }}>
                    {s.status}
                  </p>
                )}
                <p>
                  {editorTarget === 'jianying'
                    ? '剪映：在默认本地草稿库新建独立草稿，素材副本保存在工坊 Editor 目录。'
                    : '达芬奇：在当前打开的工程中新建时间线，请先在「工作区 → 脚本」运行 resolve_mcp_bridge。'}
                  {editorDesign === 'codex'
                    ? ' Codex 设计会消耗订阅额度；写入前会显示片段顺序、每段时长和总时长，由你确认。'
                    : ' 保留现有顺序不会调用 Codex，写入前仍会显示片段顺序和时长供确认。'}
                </p>
              </div>
              <div className="hsrow">
                <h2>录制队列</h2>
                <button
                  disabled={!s.jobs.some((j) => !['运行中', '等待'].includes(j.status))}
                  onClick={() => void act('clearJobs', {})}
                >
                  清理已结束记录
                </button>
                <span className="spacer" />
                <button onClick={() => void act('pause')}>{s.paused ? '继续队列' : '暂停队列'}</button>
              </div>
              <div className="hsline hsrow">
                <Video />{' '}
                {s.components[0] ||
                  (s.componentsPreparing ? '正在准备内置录制组件…' : '录制组件尚未就绪')}
                {!s.components.length && !s.componentsPreparing && (
                  <button className="primary" onClick={() => void act('install')}>
                    <Download />
                    {s.componentsBundled ? '重新准备内置组件' : '下载并校验组件'}
                  </button>
                )}
                {s.components.length > 0 && (
                  <button
                    title="从在线组件清单检查并更新 HLAE / FFmpeg；需要联网"
                    disabled={
                      s.componentsPreparing ||
                      s.componentsUpdating ||
                      s.jobs.some((j) => ['等待', '运行中'].includes(j.status))
                    }
                    onClick={() => void act('updateComponents')}
                  >
                    <RefreshCw />
                    {s.componentsUpdating ? '正在更新录制组件…' : '更新录制组件'}
                  </button>
                )}
              </div>
              {s.componentsError && !s.components.length && (
                <p role="status" style={{ color: '#daa19b', overflowWrap: 'anywhere' }}>
                  {s.componentsError}
                </p>
              )}
              <div className="hsline hsrow">
                <FolderOpen />
                {s.output}
                <button onClick={() => void act('output')}>修改</button>
              </div>
              {plan && (
                <p>
                  成片预估 · 缓存峰值 {(plan.cache / 1024 ** 3).toFixed(2)} GiB　输出{' '}
                  {(plan.output / 1024 ** 3).toFixed(2)} GiB　复用已有镜头可降低占用
                </p>
              )}
              <p>仅用于离线 Demo。录制期间请保持游戏窗口可用，不要加入比赛。队列支持重试与取消。</p>
              {s.jobs.map((j) => (
                <div className="hsline" key={j.id}>
                  <div className="hsrow">
                    <b>{j.status}</b>
                    <small>{j.created ? new Date(j.created).toLocaleString() : j.id.slice(0, 8)}</small> {j.preset} ·{' '}
                    {j.kind === 'angles'
                      ? '运镜素材'
                      : j.kind === 'raw'
                        ? '独立素材'
                        : j.kind === 'film'
                          ? '成片'
                          : '样片'}{' '}
                    <span className="spacer" />
                    {j.files.length > 0 && (
                      <>
                        <button onClick={() => void act('job', { id: j.id, op: 'show' })}>打开目录</button>
                        {j.project === p.id && j.status === '完成' && (
                          <button
                            onClick={() => {
                              play(j.id)
                              go(2)
                            }}
                          >
                            查看
                          </button>
                        )}
                      </>
                    )}
                    {!['等待', '运行中'].includes(j.status) && (
                      <button onClick={() => void act('clearJobs', { id: j.id })}>移除记录</button>
                    )}
                    {j.status !== '完成' && (
                      <button
                        onClick={() =>
                          void act('job', {
                            id: j.id,
                            op: ['等待', '运行中'].includes(j.status) ? 'cancel' : 'retry',
                          })
                        }
                      >
                        {['等待', '运行中'].includes(j.status) ? '取消' : '重试'}
                      </button>
                    )}
                  </div>
                  <p>{j.message}</p>
                  {j.notes?.map(n=><small style={{display:'block'}} key={n}>{n}</small>)}
                  <progress max={1} value={j.progress} />
                </div>
              ))}
            </>
          )}
        </>
      )}
    </section>
  )
}

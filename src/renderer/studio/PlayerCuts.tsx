import { demoTime } from '../../shared/studio'
import { useState, useRef, useEffect } from 'react'
import {
  Search,
  Download,
  Check,
  FolderOpen,
  Clapperboard,
  UserRound,
  ArrowRight,
  Unlink2,
  RefreshCw,
} from 'lucide-react'
import { localPlayers, nickname, quarter, steamID, type Pro } from '../../shared/players'
import type { AppState, Match } from '../../shared/types'
import type { StudioState, DemoAsset } from '../../shared/studio'
const hub = window.hub
// Per-window state only. Returning from downloads must not trigger another network query.
let recent:
  | {
      q: string
      term: string
      alias: string
      pros: Pro[]
      active?: Pro
      local: string
      rows: Match[]
      checked: string[]
      target: number
      day: string
    }
  | undefined
const day = (n: number) => new Date(n + 28800000).toISOString().slice(0, 10)
export function PlayerCuts({
  app,
  open,
  studio,
  notify,
}: {
  app: AppState
  open: (m: Match) => void
  studio: () => void
  notify: (s: string) => void
}) {
  const prev = recent?.day === quarter().end ? recent : undefined
  const [data, set] = useState<StudioState>(),
    [q, query] = useState(prev?.q || ''),
    [term, search] = useState(prev?.term || ''),
    [alias, name] = useState(prev?.alias || ''),
    [pros, options] = useState<Pro[]>(prev?.pros || []),
    [active, select] = useState<Pro | undefined>(prev?.active),
    [local, choose] = useState(prev?.local || ''),
    [rows, results] = useState<Match[]>(prev?.rows || []),
    [checked, mark] = useState<string[]>(prev?.checked || []),
    [target, seconds] = useState(prev?.target || 75),
    [pending, wait] = useState(''),
    [err, error] = useState(''),
    [busy, working] = useState(0),
    [searched, done] = useState(false)
  useEffect(() => {
    recent = { q, term, alias, pros, active, local, rows, checked, target, day: quarter().end }
  }, [q, term, alias, pros, active, local, rows, checked, target])
  const revision = useRef(-1),
    gen = useRef(0)
  function apply(s: StudioState) {
    if (s && s.revision >= revision.current) {
      revision.current = s.revision
      set(s)
    }
  }
  useEffect(() => {
    const load = () =>
      hub
        .studio('state', revision.current)
        .then(apply)
        .catch((e) => error(e.message))
    void load()
    const t = setInterval(load, 1500)
    return () => clearInterval(t)
  }, [])
  const range = quarter(),
    fixed = steamID(term),
    assets = data?.assets || []
  const linked = active
    ? Object.keys(data?.profileLinks || {}).find((id) => data?.profileLinks?.[id]?.id === active.id)
    : undefined
  const candidates = localPlayers(assets, fixed || linked || active?.name || term)
  const current = candidates.find((x) => x.id === local)
  const link = data?.profileLinks?.[fixed || local]
  const unknown = current?.assets.filter((a) => !a.date) || [],
    known = current?.assets.filter((a) => a.date) || []
  const picked = current?.assets.filter((a) => checked.includes(a.id)) || []
  const hs = picked.flatMap((a) => a.highlights.filter((h) => h.player === local))
  function pick(id: string, focus?: Pro) {
    choose(id)
    const row = localPlayers(assets, id)[0]
    mark(row?.assets.filter((a) => a.date && !a.pov).map((a) => a.id) || [])
    if (!focus && row) name(row.names[0])
  }
  function problem(e: unknown) {
    return (e as Error).message.replace(/^Error invoking remote method .*?Error: /, '')
  }
  async function history(pro: Pro) {
    const n = ++gen.current
    select(pro)
    results([])
    error('')
    wait('正在读取近三个月的比赛…')
    if (!fixed) {
      const choices = localPlayers(assets, pro.name)
      const matched = Object.keys(data?.profileLinks || {}).find(
        (id) => data?.profileLinks?.[id]?.id === pro.id,
      )
      pick(
        matched ||
          (choices.length === 1 && choices[0].names.some((n) => nickname(n) === nickname(pro.name))
            ? choices[0].id
            : ''),
        pro,
      )
    }
    try {
      const r = await hub.studio('playerHistory', pro.id)
      if (n === gen.current) results(r)
    } catch (e) {
      if (n === gen.current) error(problem(e))
    } finally {
      if (n === gen.current) wait('')
    }
  }
  async function lookup(text: string, onlineOnly = false) {
    const v = text.trim()
    if (!v) return
    const n = ++gen.current
    options([])
    select(undefined)
    results([])
    error('')
    wait('')
    done(false)
    if (!onlineOnly) {
      search(v)
      name('')
      const found = localPlayers(assets, v)
      const id = steamID(v)
      pick(id || (found.length === 1 ? found[0].id : ''))
      if (id) {
        const p = data?.profileLinks?.[id]
        if (p) {
          options([p])
          await history(p)
        }
        return
      }
    }
    if (v.length < 2) {
      error('在线查找至少需要两个字符')
      return
    }
    wait('正在搜索 HLTV 档案…')
    try {
      const r: Pro[] = await hub.studio('pros', v)
      if (n !== gen.current) return
      options(r)
      done(true)
      if (r.length === 1 && !onlineOnly) await history(r[0])
    } catch (e) {
      if (n === gen.current) error(problem(e))
    } finally {
      if (n === gen.current) wait('')
    }
  }
  async function download(m: Match) {
    working(m.id)
    try {
      const existing = app.downloads.find((t) => t.matchId === m.id && t.state !== 'cancelled')
      if (existing?.state === 'completed' && !existing.files.some((f) => !f.missing)) {
        notify('录像文件已移动，请在下载管理中清理失效记录后重新下载')
        return
      }
      if (!existing) {
        const detail = await hub.detail(m.id)
        results((r) => r.map((x) => (x.id === m.id ? detail : x)))
        if (!detail.demos?.length) {
          notify('这场比赛暂未提供 Demo')
          return
        }
        const updated = await hub.download(m.id, 0)
        if (!updated.downloads.some((t) => t.matchId === m.id && t.state !== 'cancelled')) return
      } else if (existing.state === 'failed' || existing.state === 'paused')
        await hub.task(existing.id, existing.state === 'failed' ? 'retry' : 'resume')
      apply(await hub.studio('watchMatch', m.id))
      notify('下载完成后会自动分析，请在本地名单中核对选手')
    } catch (e) {
      notify(problem(e))
    } finally {
      working(0)
    }
  }
  async function assemble() {
    try {
      await hub.studio('personal', { assets: picked.map((a) => a.id), player: local, target })
      studio()
    } catch (e) {
      notify(problem(e))
    }
  }
  function assetRow(a: DemoAsset) {
    const list = a.highlights.filter((h) => h.player === local).sort((a, b) => b.score - a.score)
    return (
      <label className="cut-map" key={a.id}>
        <input
          type="checkbox"
          disabled={a.pov || !list.length}
          checked={checked.includes(a.id)}
          onChange={(e) => mark(e.target.checked ? [...checked, a.id] : checked.filter((x) => x !== a.id))}
        />
        <span>
          <b>
            {a.map.replace(/^de_/, '')} · {a.players[local].name}
          </b>
          <small>
            {demoTime(a)}　{a.rounds[0]?.teamT || 'T'} / {a.rounds[0]?.teamCT || 'CT'}
          </small>
          <small title={a.name}>{a.name}</small>
        </span>
        <span>
          {a.pov ? '仅个人视角' : list.filter((h) => h.score >= 70).length + ' 精选'}
          <small>{list.length ? 'R' + list[0].round + ' · ' + list[0].score + ' 分' : '无击杀'}</small>
        </span>
      </label>
    )
  }
  return (
    <section className="cut">
      <div className="page-heading">
        <div>
          <h1>选手剪辑</h1>
          <p>按 ID 找比赛，从已核验的录像里剪出个人高光。</p>
        </div>
        <div className="cut-import">
          <button
            className="button"
            onClick={async () => {
              try {
                apply(await hub.studio('legacy', { catalog: true }))
              } catch (e) {
                notify(problem(e))
              }
            }}
          >
            导入 1.5 本地库
          </button>
          <button
            className="button"
            onClick={async () => {
              try {
                apply(await hub.studio('import', { type: 'files' }))
              } catch (e) {
                notify(problem(e))
              }
            }}
          >
            <FolderOpen size={16} />
            导入录像
          </button>
        </div>
      </div>
      <form
        className="id-bar lens"
        onSubmit={(e) => {
          e.preventDefault()
          void lookup(q)
        }}
      >
        <Search size={21} />
        <input
          aria-label="选手 ID"
          value={q}
          onChange={(e) => query(e.target.value)}
          placeholder="游戏昵称、SteamID64 或 Steam 数字主页链接"
          maxLength={200}
        />
        <button className="button primary" disabled={!q.trim()}>
          查找选手 <ArrowRight size={16} />
        </button>
      </form>
      {fixed && (
        <div className="id-link">
          <span>本地核验　{fixed}</span>
          <input
            placeholder="输入 HLTV 比赛昵称"
            value={alias}
            onChange={(e) => name(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void lookup(alias, true)
            }}
          />
          <button className="button" onClick={() => void lookup(alias, true)}>
            查找档案
          </button>
        </div>
      )}
      {pros.length > 0 && (
        <div className="pro-strip">
          {pros.map((p) => (
            <button
              className={active?.id === p.id ? 'picked' : ''}
              key={p.id}
              onClick={() => void history(p)}
            >
              <strong>
                {p.name} <small>#{p.id}</small>
              </strong>
              <small>{[p.team, p.real].filter(Boolean).join(' · ') || 'HLTV'}</small>
            </button>
          ))}
        </div>
      )}
      {searched && !pros.length && <p>没有匹配的公开档案。可以更换昵称或使用本地结果。</p>}
      {pending && <p className="loading-line">{pending}</p>}
      {err && <p role="alert">{err}</p>}
      <div className="cut-layout">
        <section className="cut-sheet">
          <header>
            <h2>{active ? active.name + ' 的比赛' : '公开比赛'}</h2>
            <small>
              {range.start} — {range.end}
            </small>
            {active && (
              <button title="重新查询" onClick={() => void history(active)}>
                <RefreshCw size={15} />
              </button>
            )}
          </header>
          {!rows.length ? (
            <div className="cut-empty">
              <Clapperboard size={30} />
              <h3>
                {active
                  ? pending
                    ? '正在查询比赛'
                    : err
                      ? '暂时无法读取'
                      : '近三个月暂无比赛'
                  : pros.length
                    ? '选择上方选手档案'
                    : '按选手查找比赛'}
              </h3>
              <p>
                {active
                  ? '仅列出 HLTV 已收录的公开比赛。'
                  : '通过比赛昵称查找 HLTV 档案，同名选手可按战队和姓名区分。'}
              </p>
            </div>
          ) : (
            rows.map((m) => {
              const t = app.downloads.find((t) => t.matchId === m.id && t.state !== 'cancelled'),
                queued = t && ['downloading', 'queued', 'extracting'].includes(t.state),
                analyzing = data?.pendingMatches?.includes(m.id),
                ready = assets.some((a) => a.matchId === m.id)
              const label = ready
                ? '已分析'
                : queued
                  ? '下载中'
                  : analyzing
                    ? '分析中'
                    : t?.state === 'completed'
                      ? '分析录像'
                      : t?.state === 'failed'
                        ? '重试'
                        : t?.state === 'paused'
                          ? '继续'
                          : m.demoStatus === 'unavailable'
                            ? '暂无录像'
                            : '下载'
              return (
                <div key={m.id} className="game-row">
                  <button onClick={() => open(m)}>
                    <small>{day(m.date).slice(5).replace('-', ' / ')}</small>
                    <span>
                      <strong>
                        {m.team1.logo && (
                          <img
                            loading="lazy"
                            src={m.team1.logo}
                            alt=""
                            onError={(e) => (e.currentTarget.hidden = true)}
                          />
                        )}
                        {m.team1.name}　{m.score1} – {m.score2}　{m.team2.name}
                        {m.team2.logo && (
                          <img
                            loading="lazy"
                            src={m.team2.logo}
                            alt=""
                            onError={(e) => (e.currentTarget.hidden = true)}
                          />
                        )}
                      </strong>
                      <small>
                        {m.event.name} · {m.format}
                      </small>
                    </span>
                  </button>
                  <button
                    className="button"
                    disabled={!!busy || ready || !!queued || analyzing || m.demoStatus === 'unavailable'}
                    onClick={() => void download(m)}
                  >
                    {ready ? <Check size={14} /> : <Download size={14} />} {busy === m.id ? '查询中' : label}
                  </button>
                </div>
              )
            })
          )}
        </section>
        <section className="cut-sheet">
          <header>
            <h2>本地选手</h2>
            <small>{assets.length} 份已分析录像</small>
          </header>
          {!term &&
            data?.accounts.map((id) => (
              <button
                key={id}
                className="local-person"
                onClick={() => {
                  query(id)
                  void lookup(id)
                }}
              >
                ★　{localPlayers(assets, id)[0]?.names[0] || id}
              </button>
            ))}
          {!candidates.length && (
            <div className="cut-empty">
              <UserRound size={29} />
              <h3>{term ? '尚未命中本地选手' : '选择本地身份'}</h3>
              <p>
                {fixed ? '仅显示 SteamID 一致的录像。' : '本地按昵称模糊搜索，最终以 SteamID64 核对身份。'}
              </p>
            </div>
          )}
          {candidates.map((r) => (
            <button
              key={r.id}
              className={'local-person ' + (local === r.id ? 'picked' : '')}
              onClick={() => pick(r.id)}
            >
              <span>
                <b>{r.names.join(' / ')}</b>
                <small>{r.id}</small>
              </span>
              <small>{r.count} 精选</small>
            </button>
          ))}
          {active && (fixed || local) && (
            <button
              className="link-action"
              onClick={async () => {
                try {
                  apply(
                    await hub.studio('linkProfile', {
                      player: fixed || local,
                      profile: link?.id === active.id ? null : active,
                    }),
                  )
                } catch (e) {
                  notify(problem(e))
                }
              }}
            >
              {link?.id === active.id ? (
                <>
                  <Unlink2 size={14} />
                  解除档案关联
                </>
              ) : (
                '将此 SteamID 关联到 ' + active.name + ' #' + active.id
              )}
            </button>
          )}
          {current && (
            <>
              {known.map(assetRow)}
              {unknown.length > 0 && (
                <>
                  <h4>日期不明 · 手动选入</h4>
                  {unknown.map(assetRow)}
                </>
              )}
              {hs.length > 0 && (
                <details className="picks">
                  <summary>查看命中高光</summary>
                  {hs
                    .slice()
                    .sort((a, b) => b.score - a.score)
                    .map((h) => (
                      <small key={h.id}>
                        {picked.find((a) => a.id === h.asset)?.map}　R{h.round}　{h.label}　{h.score} 分
                      </small>
                    ))}
                </details>
              )}
              <div className="cut-final">
                <span>
                  已选 {picked.length} 份 · {hs.length} 段候选
                </span>
                <label>
                  目标{' '}
                  <input
                    type="number"
                    min="5"
                    max="1800"
                    value={target}
                    onChange={(e) => seconds(Number(e.target.value))}
                  />{' '}
                  秒
                </label>
                <button className="button primary" onClick={() => void assemble()} disabled={!hs.length}>
                  <Clapperboard size={16} />
                  新建项目并编排
                </button>
              </div>
            </>
          )}
          {data?.status && <p className="cut-status">{data.status}</p>}
        </section>
      </div>
    </section>
  )
}

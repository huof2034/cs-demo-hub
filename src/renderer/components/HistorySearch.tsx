import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, CircleAlert, LoaderCircle, Search, Trophy, Users } from 'lucide-react'
import type { HistoryKind, Match, Team } from '../../shared/types'

type Props = {
  teams: Team[]
  initialQuery: string
  renderMatch: (match: Match) => ReactNode
  logo: (team: Team) => ReactNode
  message: (error: string) => string
}

export function HistorySearch({ teams, initialQuery, renderMatch, logo, message }: Props) {
  const [kind, setKind] = useState<HistoryKind>('team')
  const [query, setQuery] = useState(initialQuery)
  const [choices, setChoices] = useState<Team[]>()
  const [suggestions, suggest] = useState<Team[]>([])
  const [target, setTarget] = useState<Team>()
  const [matches, setMatches] = useState<Match[]>([])
  const [offline, setOffline] = useState(false)
  const [page, setPage] = useState(0)
  const [more, setMore] = useState(false)
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const label = kind === 'team' ? '战队' : '赛事'
  useEffect(() => {
    let live = true
    suggest([])
    const timer = window.setTimeout(() => {
      if (query.trim() && !target && !choices)
        void window.hub
          .suggest(kind === 'team' ? 'teams' : 'events', query)
          .then((items) => {
            if (live) suggest(items)
          })
          .catch(() => {})
    }, 140)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [query, kind, target, choices])
  const options = choices ?? (query.trim() ? suggestions : kind === 'team' ? teams : [])
  const shown = matches.filter((m) =>
    [m.team1.name, m.team2.name, m.event.name].join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
  )
  function reset() {
    seq.current++
    setOffline(false)
    setChoices(undefined)
    setTarget(undefined)
    setMatches([])
    setFilter('')
    setPage(0)
    setMore(false)
    setBusy(false)
    setError('')
  }
  async function request<T>(load: () => Promise<T>, accept: (result: T) => void) {
    const token = ++seq.current
    setBusy(true)
    setError('')
    try {
      const result = await load()
      if (seq.current === token) accept(result)
    } catch (e) {
      if (seq.current === token) setError(message((e as Error).message))
    } finally {
      if (seq.current === token) setBusy(false)
    }
  }
  function localSearch() {
    reset()
    if (query.trim().length < 2) {
      setError('请输入至少两个字符')
      return
    }
    void request(
      () => window.hub.cachedMatches(kind, query.trim()),
      (rows) => {
        setMatches(rows)
        setOffline(true)
        setTarget({ id: 0, name: '本地缓存 · ' + query.trim() })
      },
    )
  }
  function openWebsite() {
    void window.hub
      .openResults(target?.id ? kind : undefined, target?.id || undefined)
      .catch((e) => setError(message(e.message)))
  }
  function search() {
    reset()
    if (query.trim().length < 2) {
      setError('请输入至少两个字符')
      return
    }
    void request(() => window.hub.historyTargets(kind, query.trim()), setChoices)
  }
  function load(item: Team, next = 1) {
    if (next === 1) {
      setMatches([])
      setPage(0)
      setMore(false)
      setTarget(item)
      setFilter('')
    }
    void request(
      () => window.hub.historyMatches(kind, item.id, next),
      (result) => {
        const combined = new Map((next === 1 ? [] : matches).map((m) => [m.id, m]))
        const count = combined.size
        result.matches.forEach((m) => combined.set(m.id, m))
        setMatches([...combined.values()])
        setMore(result.hasMore && combined.size > count)
        setPage(next)
      },
    )
  }
  const back = () => {
    seq.current++
    setBusy(false)
    setTarget(undefined)
    setMatches([])
    setError('')
  }
  return (
    <section className="archive-search">
      <div className="page-heading">
        <div>
          <h1>历史比赛</h1>
          <p>按战队或赛事查找 HLTV 的 CS2 赛果，打开比赛查看地图和 Demo。</p>
        </div>
      </div>
      <form
        className="archive-bar lens"
        onSubmit={(e) => {
          e.preventDefault()
          search()
        }}
      >
        <div className="segmented">
          {(['team', 'event'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              className={kind === k ? 'selected' : ''}
              onClick={() => {
                if (k !== kind) {
                  reset()
                  setKind(k)
                }
              }}
            >
              {k === 'team' ? (
                <>
                  <Users size={15} />
                  战队
                </>
              ) : (
                <>
                  <Trophy size={15} />
                  赛事
                </>
              )}
            </button>
          ))}
        </div>
        <div className="search-field">
          <Search size={16} />
          <input
            autoFocus
            aria-label={'搜索' + label}
            maxLength={100}
            placeholder={kind === 'team' ? '输入战队名称，如 Falcons' : '输入赛事名称，如 IEM Cologne'}
            value={query}
            onChange={(e) => {
              reset()
              setQuery(e.target.value)
            }}
          />
        </div>
        <button className="button primary" disabled={busy || !query.trim()}>
          {busy ? <LoaderCircle className="spin" size={15} /> : <Search size={15} />}搜索 HLTV
        </button>
        <button type="button" className="button" onClick={localSearch} disabled={query.trim().length < 2}>
          查本地缓存
        </button>
      </form>
      <div className="archive-help">
        <span>
          {offline
            ? '仅显示本机曾读取的比赛，获取新详情与下载仍需联网。'
            : '网站验证遇到问题时，可在常用窗口查看赛果或查本地缓存。'}
        </span>
        <button className="text-button" onClick={openWebsite}>
          在浏览器中查看赛果
          <ArrowRight size={14} />
        </button>
      </div>
      {error && (
        <div className="notice error" role="alert">
          <CircleAlert size={17} />
          <span>{error}</span>
          <button className="button" onClick={() => (target ? load(target, page + 1) : search())}>
            重试
          </button>
        </div>
      )}
      {target ? (
        <>
          <div className="section-heading archive-title">
            <h2>
              <button className="button" aria-label="返回搜索结果" onClick={back}>
                <ArrowLeft size={16} />
              </button>
              {!offline && logo(target)}
              {target.name}
              <span className="number">{shown.length}</span>
            </h2>
            <div className="search-field">
              <Search size={15} />
              <input
                aria-label="筛选已加载的比赛"
                placeholder="筛选已加载的对手或赛事"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </div>
          </div>
          {shown.length > 0 ? (
            <div className="match-grid">{shown.map(renderMatch)}</div>
          ) : (
            !busy &&
            !error && (
              <div className="inline-empty">
                {matches.length
                  ? '没有匹配的结果，请修改筛选词。'
                  : offline
                    ? '本地缓存中没有相关比赛。'
                    : 'HLTV 暂无这项比赛的 CS2 赛果。'}
              </div>
            )
          )}
          {busy ? (
            <p className="list-foot" role="status">
              正在读取第 {page + 1} 页…
            </p>
          ) : more ? (
            <div className="archive-more">
              <button className="button" onClick={() => load(target, page + 1)}>
                加载更早比赛
                <ArrowRight size={14} />
              </button>
            </div>
          ) : (
            !!matches.length && <p className="list-foot">已加载 {matches.length} 场 · 北京时间</p>
          )}
        </>
      ) : busy ? (
        <p className="list-foot" role="status">
          正在搜索 HLTV…
        </p>
      ) : choices || options.length > 0 ? (
        <>
          <div className="section-heading">
            <h2>
              {choices ? '选择' + label : query.trim() ? '本机记录 · 选择后联网查询' : '关注的战队'}
              <span className="number">{options.length}</span>
            </h2>
          </div>
          {choices?.length === 0 ? (
            <div className="inline-empty">没有找到相关{label}，请检查拼写或缩短关键词。</div>
          ) : (
            <div className="archive-options">
              {options.map((t) => (
                <button key={t.id} onClick={() => load(t)}>
                  {logo(t)}
                  <strong>{t.name}</strong>
                  <small>#{t.id}</small>
                  <ChevronRight size={16} />
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        !error && (
          <div className="inline-empty">
            输入{label}名后按 Enter 搜索，再选择对应的{label}查看历史比赛。
          </div>
        )
      )}
    </section>
  )
}

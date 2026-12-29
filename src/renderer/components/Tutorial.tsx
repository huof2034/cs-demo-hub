import { BookOpen, Clapperboard, Download, ListVideo, Play, ShieldCheck, Sparkles, X } from 'lucide-react'
import type { ReactNode } from 'react'

export function Tutorial({ version, onClose }: { version: string; onClose: () => void }): ReactNode {
  const cards: Array<{ icon: ReactNode; title: string; text: ReactNode }> = [
    {
      icon: <Download size={16} />,
      title: '找比赛、下载 Demo',
      text: (
        <>
          在「比赛首页」查看最近 7 天，或在「历史比赛」「赛事」查更早的赛果。关注队伍后，它们的比赛会优先显示。打开比赛可以查看地图、比分和 Demo；下载完成后在「本地 Demo 库」播放、收藏或交给工坊。
        </>
      ),
    },
    {
      icon: <ShieldCheck size={16} />,
      title: 'HLTV 验证',
      text: (
        <>
          读取默认在隐藏的内置浏览器中进行，不需要安装浏览器扩展。只有网站要求验证时才显示验证窗口；请按提示完成验证，<b>不要刷新或关闭窗口</b>。内容加载后窗口会自动隐藏，后续会复用这个会话。
        </>
      ),
    },
    {
      icon: <Play size={16} />,
      title: '在 CS2 中回放',
      text: (
        <>
          先退出 CS2，再在比赛详情或本地库点击「播放」。回放会关闭 VAC，<b>看完请退出并重新启动 CS2，再进入匹配</b>。如果 CS2 已经在运行，软件不会强制结束游戏，会提供可复制的 <code>playdemo</code> 命令。
        </>
      ),
    },
    {
      icon: <Clapperboard size={16} />,
      title: '高光工坊',
      text: (
        <>
          安装包已内置 HLAE 和 FFmpeg，首次启动软件会自动准备录制组件，无需再下载。以后游戏更新时，可在导出页点击「更新录制组件」检查新版；按「录像与选手 → 挑选高光 → 预览与精剪 → 导出与队列」制作高光。录制前请关闭 CS2、保持 Steam 登录，并且只在离线 Demo 中使用。
        </>
      ),
    },
  ]

  return (
    <div className="modal-overlay tutorial-overlay" onClick={onClose}>
      <div
        className="modal tutorial-modal"
        role="dialog"
        aria-modal="true"
        aria-label="使用教程"
        onClick={(event) => event.stopPropagation()}
      >
        <button className="modal-close" aria-label="关闭教程" onClick={onClose}>
          <X size={22} />
        </button>
        <span className="eyebrow">CS DEMO HUB · v{version}</span>
        <h2>
          <BookOpen size={24} />
          使用教程
        </h2>
        <p className="modal-description">几分钟了解比赛查询、Demo 回放和高光工坊。</p>
        <div className="tutorial-grid">
          {cards.map((card) => (
            <section className="tutorial-card" key={card.title}>
              <h3>
                {card.icon}
                {card.title}
              </h3>
              <p>{card.text}</p>
            </section>
          ))}
        </div>
        <div className="tutorial-note">
          <Sparkles size={16} />
          <span>
            高光工坊中的 AI 服务、剪映和达芬奇交接都是可选项，不使用也可完成本地剪辑和导出。设置的 Steam、CS2 和 Demo 保存路径可以在「设置」中修改。
          </span>
        </div>
        <div className="tutorial-actions">
          <small>首次打开或更新后会自动显示一次；之后可从右上角「使用教程」再次打开。</small>
          <button className="button primary" onClick={onClose}>
            开始使用
          </button>
        </div>
      </div>
    </div>
  )
}

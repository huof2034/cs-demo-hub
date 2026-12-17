import { useEffect, useRef, useState } from 'react'
import { Clapperboard, ShieldCheck, X } from 'lucide-react'
import type { StudioPrompt } from '../../shared/types'

export function StudioDialog() {
  const [prompt, set] = useState<StudioPrompt | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => window.hub.onPrompt(set), [])
  useEffect(() => {
    if (prompt) dialog.current?.showModal()
    else dialog.current?.close()
  }, [prompt])
  const accept = (ok: boolean) => {
    if (prompt) window.hub.replyPrompt(prompt.id, ok)
  }
  const offline = !prompt?.message.startsWith('清理') && /录制|回放|摄影机|导出高光|生成低清/.test(prompt?.message || '')
  return (
    <dialog
      ref={dialog}
      className="studio-dialog"
      aria-labelledby="studio-question"
      onCancel={(e) => {
        e.preventDefault()
        accept(false)
      }}
    >
      {prompt && (
        <>
          <header>
            {offline ? <Clapperboard /> : <ShieldCheck />}
            {offline ? '录制与导出' : '高光工坊'}
            <button aria-label="关闭" onClick={() => accept(false)}>
              <X size={17} />
            </button>
          </header>
          <h2 id="studio-question">{prompt.message}</h2>
          <div>
            {prompt.detail.split('\n').map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
          <footer>
            <button onClick={() => accept(false)}>取消</button>
            <button className="accept" onClick={() => accept(true)}>
              {offline ? '确认开始' : /移除/.test(prompt.message) ? '移除记录' : '确认'}
            </button>
          </footer>
        </>
      )}
    </dialog>
  )
}

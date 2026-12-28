import { useState } from 'react'
import { Check, Globe2, LoaderCircle } from 'lucide-react'
import type { AppState, BrowserMode } from '../../shared/types'

const labels: Record<BrowserMode, string> = {
  native: '软件内置（推荐）',
  chrome: 'Google Chrome',
  edge: 'Microsoft Edge',
}

export function BrowserSettings({ state, notify }: { state: AppState; notify: (s: string) => void }) {
  const [switching, setSwitching] = useState(false)
  const mode: BrowserMode = state.settings.browserMode ?? 'native'
  const path = state.settings.browserPath
  const locked = switching || (state.verification && !!state.activity && !state.activity.includes('尚未完成'))
  async function change(action: () => Promise<AppState>) {
    setSwitching(true)
    try {
      const result = await action()
      const next = result.settings.browserMode ?? 'native'
      if (next !== mode)
        notify('已切换至 ' + labels[next])
      else if (result.settings.browserPath !== path)
        notify('已更新浏览器路径')
    } catch (e) {
      notify((e as Error).message)
    } finally {
      setSwitching(false)
    }
  }
  return (
    <div className="setting-row browser-choice">
      <div>
        <strong>
          <Globe2 size={15} /> HLTV 访问方式
        </strong>
        <p>
          {locked
            ? switching
              ? '等待当前请求结束…'
              : '请先完成或关闭验证窗口。'
            : '软件内置 Chromium 使用独立持久会话，无需安装浏览器扩展；只有需要网站验证时才显示窗口，验证成功后自动隐藏。'}
        </p>
        <div className="browser-buttons">
          {(['native', 'chrome', 'edge'] as const).map((kind) => {
            const selected = mode === kind
            const available = kind === 'native' || !!state.browsers[kind]
            return (
              <button
                className="button"
                key={kind}
                disabled={locked || !available}
                aria-pressed={selected}
                title={
                  kind === 'native'
                    ? '使用软件自带 Chromium，独立保存 HLTV 验证状态'
                    : state.browsers[kind] || '未检测到，可手动选择 chrome.exe 或 msedge.exe'
                }
                onClick={() => {
                  if (!selected) void change(() => window.hub.setBrowserMode(kind))
                }}
              >
                {selected && <Check size={15} />}
                {labels[kind]}
                {kind !== 'native' && !state.browsers[kind] && ' · 未检测到'}
              </button>
            )
          })}
        </div>
        <p title={path}>
          {mode === 'native'
            ? '使用软件内置 Chromium 与独立持久会话'
            : path || '未找到浏览器，请安装或手动选择 chrome.exe 或 msedge.exe'}
        </p>
      </div>
      <button
        className="button"
        disabled={locked}
        onClick={() => void change(() => window.hub.choosePath('browserPath'))}
      >
        {switching && <LoaderCircle size={15} className="spin" />}选择路径
      </button>
    </div>
  )
}

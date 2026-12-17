import { useState } from 'react'
import { HardDrive, ChevronDown } from 'lucide-react'
import type { inventory } from '../../main/studio/storage'
type Report = Awaited<ReturnType<typeof inventory>>['summary']
const format = (n: number) => (n / 1024 ** 3).toFixed(2) + ' GiB'
export function Storage({
  act,
  status,
}: {
  act: (command: string, value?: unknown) => Promise<any>
  status: string
}) {
  const [report, set] = useState<Report>(),
    [waiting, busy] = useState(false),
    [limit, cap] = useState('0'),
    [keep, protect] = useState(false)
  async function run(op: string, part?: string) {
    busy(true)
    try {
      const data: Report | undefined = await act('storage', { op, part, limit: Number(limit), keep })
      if (data) {
        set(data)
        cap(String(data.limit))
        protect(data.keep)
      }
    } finally {
      busy(false)
    }
  }
  const total = report ? report.assetSize + report.takeSize : 0
  return (
    <div className="storageDesk">
      <button disabled={waiting} onClick={() => (report ? set(undefined) : void run('inspect'))}>
        <HardDrive /> {waiting ? '正在处理…' : '存储管理'} <ChevronDown />
      </button>
      {report && (
        <section aria-label="工坊存储管理">
          <div className="hsrow">
            <h2>工坊存储</h2>
            <span className="spacer" />
            <small>托管文件合计</small>
            <strong>{format(total)}</strong>
          </div>
          <div className="storageMeter">
            <i style={{ width: (100 * report.assetSize) / (total || 1) + '%' }} />
          </div>
          <fieldset disabled={waiting}>
            {(['assets', 'takes'] as const).map((k) => (
              <div className="storageLine" key={k}>
                <b>{k === 'assets' ? '素材与索引' : '录制缓存'}</b>
                <div>
                  <span>
                    {report[k]}\\{k}
                  </span>
                  <small>所在磁盘可用 {format(k === 'assets' ? report.freeAssets : report.freeTakes)}</small>
                </div>
                <strong>{format(k === 'assets' ? report.assetSize : report.takeSize)}</strong>
                <button onClick={() => void run('move', k)}>迁移</button>
              </div>
            ))}
            <div className="hsrow">
              <button onClick={() => void run('move', 'both')}>一起迁移</button>
              <button onClick={() => void run('inspect')}>刷新</button>
              <span className="spacer" />
              <button disabled={!report.unused} onClick={() => void run('clean')}>
                清理未引用缓存 · {format(report.unused)}
              </button>
            </div>
            <details>
              <summary>项目占用 · {report.projects.length} 个项目</summary>
              <p>同一素材可以被多个项目使用。下列各行含共享文件，不含导出成片和外部原件。</p>
              {report.projects.map((p, i) => (
                <div className="hsrow" key={i}>
                  <span>{p.name}</span>
                  <span className="spacer" />
                  <small>
                    素材 {format(p.assets)}　录制 {format(p.takes)}
                  </small>
                </div>
              ))}
            </details>
            <label>
              <input type="checkbox" checked={keep} onChange={(e) => protect(e.target.checked)} />{' '}
              项目引用的比赛，保留本地库原件
            </label>
            <div className="hsrow">
              <label>
                缓存软上限{' '}
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={1}
                  value={limit}
                  onChange={(e) => cap(e.target.value)}
                />{' '}
                GiB
              </label>
              <span className="spacer" />
              <button className="primary" onClick={() => void run('set')}>
                保存策略
              </button>
            </div>
            <small>
              {report.shared
                ? '与 Beta 共用缓存，迁移至独立目录后可清理。'
                : '0 表示不限。队列结束后优先清理最旧的未引用缓存，保留历史版本和任务所需的镜头。'}
            </small>
          </fieldset>
          <p role="status">{waiting ? status || '正在检查文件…' : status}</p>
          <button disabled={waiting} onClick={() => set(undefined)}>
            收起
          </button>
        </section>
      )}
    </div>
  )
}

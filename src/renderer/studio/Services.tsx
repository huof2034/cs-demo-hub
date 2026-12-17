import { useState } from 'react'
import { Check, Plus, Trash2, KeyRound, Radio } from 'lucide-react'
import type { AIProfile } from '../../shared/studio'
const seed: AIProfile = {
  name: '',
  id: '',
  protocol: 'chat',
  url: '',
  model: '',
  max: 4000,
  timeout: 120,
  vision: false,
}
const templates: Record<string, string> = {
  DeepSeek: 'https://api.deepseek.com/v1',
  Qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  Ollama: 'http://127.0.0.1:11434/v1',
  'LM Studio': 'http://127.0.0.1:1234/v1',
  OpenAI: 'https://api.openai.com/v1',
}
export function Services({
  profiles,
  act,
}: {
  profiles: AIProfile[]
  act: (c: string, v?: any) => Promise<any>
}) {
  const [item, set] = useState(profiles[0]),
    [key, secret] = useState(''),
    [status, msg] = useState(''),
    [models, options] = useState<string[]>([])
  function select(p: AIProfile) {
    set(p)
    secret('')
    msg('')
    options([])
  }
  const change = (v: Partial<AIProfile>) => set({ ...item, ...v })
  const sub = item.protocol === 'codex'
  return (
    <div className="service">
      <div className="hsrow">
        <h1>AI 服务</h1>
        <button className="primary" onClick={() => select(seed)}>
          <Plus />
          添加服务
        </button>
      </div>
      <p>本地编排无需联网。使用 AI 时只调用你选择的服务，失败后不会自动换用其他模型。</p>
      <div className="service-grid">
        <div>
          {profiles.map((a) => (
            <button
              key={a.id}
              onClick={() => select(a)}
              className={'hsitem ' + (a.id === item.id ? 'chosen' : '')}
            >
              <strong>{a.name}</strong>
              <small>{a.model || '跟随订阅默认模型'}</small>
            </button>
          ))}
        </div>
        <div className="hsform">
          <h2>{item.name || '新增模型服务'}</h2>
          {!sub && (
            <>
              <div className="hsrow">
                {!item.id &&
                  Object.entries(templates).map(([name, url]) => (
                    <button
                      key={name}
                      onClick={() =>
                        select({ ...seed, name, url, protocol: name === 'OpenAI' ? 'responses' : 'chat' })
                      }
                    >
                      {name}
                    </button>
                  ))}
              </div>
              <label>
                服务名称
                <input value={item.name} onChange={(e) => change({ name: e.target.value })} />
              </label>
              <label>
                协议
                <select
                  disabled={!!item.id}
                  value={item.protocol}
                  onChange={(e) => change({ protocol: e.target.value as AIProfile['protocol'] })}
                >
                  <option value="chat">OpenAI 兼容 · Chat Completions</option>
                  <option value="responses">OpenAI Responses</option>
                </select>
              </label>
              <label>
                服务根地址
                <input
                  value={item.url}
                  onChange={(e) => change({ url: e.target.value })}
                  placeholder="https://…/v1"
                />
              </label>
              <label>
                <span>
                  <KeyRound /> API Key
                </span>
                <input
                  type="password"
                  autoComplete="off"
                  placeholder={item.secret ? '已加密保存 · 留空保留，换地址时清除' : '本地服务可留空'}
                  value={key}
                  onChange={(e) => secret(e.target.value)}
                />
              </label>
            </>
          )}
          <label>
            模型
            <input
              value={item.model}
              onChange={(e) => change({ model: e.target.value })}
              list="studio-models"
              placeholder={sub ? '自动选择订阅默认模型' : '输入模型 ID'}
            />
            <datalist id="studio-models">
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </datalist>
          </label>
          {item.protocol !== 'chat' && (
            <label>
              推理强度
              <select value={item.effort || ''} onChange={(e) => change({ effort: e.target.value })}>
                {['', 'low', 'medium', 'high'].map((x) => (
                  <option key={x} value={x}>
                    {x || '默认'}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!sub &&
            (
              [
                ['contextLimit', '上下文上限'],
                ['timeout', '超时秒数'],
                ['max', '最大输出 tokens'],
                ['priceIn', '每百万输入 $'],
                ['priceOut', '每百万输出 $'],
                ['budget', '单次预算 $'],
              ] as const
            ).map(([k, label]) => (
              <label key={k}>
                {label}
                <input
                  type="number"
                  value={item[k] ?? ''}
                  onChange={(e) => change({ [k]: e.target.value ? Number(e.target.value) : undefined })}
                />
              </label>
            ))}
          <label>
            允许视觉模型
            <input
              type="checkbox"
              checked={item.vision}
              onChange={(e) => change({ vision: e.target.checked })}
            />
          </label>
          <p>
            {sub
              ? '通过本机 Codex CLI 登录 ChatGPT，消耗订阅额度。'
              : '一次生成只发一次请求。调用前再次确认服务、内容与费用。'}
            关键帧另需项目授权。默认不传音频或原始 Demo。
          </p>
          <div className="hsrow">
            <button
              onClick={async () => {
                msg('检测中…')
                const x = await act(sub ? 'codex' : 'test', { profile: item, key })
                if (!x) return msg('未完成检测')
                options(x.models.map((m: any) => m.id))
                msg(
                  sub
                    ? 'ChatGPT 已连接 · ' +
                        x.models.length +
                        ' 个模型 · 额度已用 ' +
                        (x.primary?.usedPercent ?? '—') +
                        '%' +
                        (x.primary?.resetsAt
                          ? ' · ' + new Date(x.primary.resetsAt * 1000).toLocaleString() + ' 重置'
                          : '')
                    : '模型列表已读取 · ' + x.models.length + ' 个模型，生成能力须实测',
                )
              }}
            >
              <Radio />
              检测连接
            </button>
            <button
              className="primary"
              onClick={async () => {
                const s = await act('profile', { profile: item, key })
                if (s) {
                  select(s.profiles.at(-1))
                  msg('配置已保存')
                }
              }}
            >
              <Check />
              保存
            </button>
            {!sub && item.id && (
              <button
                onClick={async () => {
                  if (await act('removeProfile', item.id)) select(profiles[0])
                }}
              >
                <Trash2 />
                移除
              </button>
            )}
          </div>
          <p>{status}</p>
        </div>
      </div>
    </div>
  )
}

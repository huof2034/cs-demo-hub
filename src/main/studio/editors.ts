import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { join, basename } from 'node:path'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { copyFile, mkdir, writeFile, readFile, unlink, rmdir } from 'node:fs/promises'
import { z } from 'zod'
import { codex } from '../ai/codex'
import { run } from './media'
import {
  alignDraftCuts,
  applyDecision,
  decision,
  planForJianying,
  type Cut,
  type EditorSource,
} from './editor-plan'
import type { RecordingJob } from '../../shared/studio'
import { draftName, draftNameError } from '../../shared/editor-name'
export type { EditorSource } from './editor-plan'

const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
const mcp = join(local, 'Codex', 'mcp')
const drafts =
  process.env.CSDH_JIANYING_DRAFT_ROOT ||
  join(local, 'JianyingPro', 'User Data', 'Projects', 'com.lveditor.draft')
const node = join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs', 'node.exe')
const services = {
  draft: { command: join(mcp, 'jianying-draft-mcp', '.venv', 'Scripts', 'jianying-draft-mcp.exe'), args: [] },
  official: {
    command: node,
    args: [
      join(mcp, 'jianying-official', 'node_modules', '@capcut', 'jianying-mcp', 'bin', 'jianying-mcp.cjs'),
    ],
  },
  resolve: { command: node, args: [join(mcp, 'davinci-resolve-lua-mcp', 'server', 'index.js')] },
}
const labels: Record<keyof typeof services, string> = {
  draft: '剪映草稿',
  official: '剪映官方',
  resolve: '达芬奇',
}
const allowed: Record<keyof typeof services, string[]> = {
  draft: ['probe_media', 'validate_draft_plan', 'create_draft', 'install_draft', 'get_capabilities'],
  official: ['list_projects', 'open_project'],
  resolve: ['resolve_status', 'get_project_info', 'list_timelines', 'run_lua'],
}
type Call = (name: string, args?: Record<string, unknown>) => Promise<any>
export type EditorTarget = 'jianying' | 'resolve'

export function editorNameError(name: string): string | undefined {
  if (!name || name !== name.trim()) return '工程名称不能为空，也不能以空格开头或结尾'
  if (name.length > 80) return '工程名称请控制在 80 个字符内'
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) return '工程名称不能包含 \\ / : * ? " < > | 或控制字符'
  if (name === '.' || name === '..' || /[. ]$/.test(name)) return '工程名称不能以点或空格结尾'
  return
}

export function nextDraftName(
  project: string,
  requested: string,
  taken = (name: string) => existsSync(join(drafts, name)),
) {
  for (let i = 1; i <= 1000; i++) {
    const name = draftName(project, requested, i)
    const problem = draftNameError(name)
    if (problem) throw Error(problem)
    if (!taken(name)) return name
  }
  throw Error('已有太多同名草稿，请修改工程名称')
}

export function checkJianyingTarget(name: string): void {
  const problem = draftNameError(name)
  if (problem) throw Error(problem)
  if (![services.draft.command, ...services.draft.args].every(existsSync))
    throw Error('本机缺少剪映草稿 MCP，请先安装 jianying-draft-mcp')
  if (!existsSync(join(drafts, 'root_meta_info.json'))) throw Error('请先打开剪映，确认已启用默认本地草稿库')
  if (existsSync(join(drafts, name))) throw Error('剪映中已有同名草稿「' + name + '」，请修改工程名称')
}

export function usedSources(sources: EditorSource[], cuts: Cut[]) {
  for (const c of cuts) {
    if (!sources[c.source] || c.start < 0 || c.end > sources[c.source].frames || c.start >= c.end)
      throw Error('剪辑片段超出素材范围，未写入工程')
  }
  const used = [...new Set(cuts.map((c) => c.source))].sort((a, b) => a - b)
  const remap = new Map(used.map((value, index) => [value, index]))
  return {
    sources: used.map((index) => sources[index]),
    cuts: cuts.map((cut) => ({ ...cut, source: remap.get(cut.source)! })),
  }
}

function luaString(value: string): string {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) throw Error('不能写入包含换行符的文本')
  return JSON.stringify(value)
}

async function connect<T>(
  kind: keyof typeof services,
  root: string,
  action: (call: Call) => Promise<T>,
): Promise<T> {
  const options = services[kind]
  if (![options.command, ...options.args].every((path) => existsSync(path)))
    throw Error('缺少本机 MCP 或 Node.js 组件 · ' + labels[kind])
  const client = new Client({ name: 'cs-demo-hub', version: '2.3.1' })
  const env: Record<string, string> = {
    PYTHONUTF8: '1',
    JIANYING_ASSET_ROOT: join(root, 'Media'),
    JIANYING_WORKSPACE: join(root, 'Workspace'),
    JIANYING_DRAFT_ROOT: drafts,
    RLB_AUTO_INSTALL: 'false',
    RLB_STATE_DIR: join(homedir(), '.davinci-resolve-lua-mcp').replaceAll('\\', '/'),
  }
  for (const key of [
    'LOCALAPPDATA',
    'APPDATA',
    'ProgramFiles',
    'ProgramData',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'TEMP',
    'TMP',
    'SYSTEMROOT',
    'PATH',
    'COMSPEC',
    'USERNAME',
    'PATHEXT',
  ])
    if (process.env[key]) env[key] = process.env[key]!
  const transport = new StdioClientTransport({ ...options, env, stderr: 'ignore' })
  try {
    try {
      await client.connect(transport)
    } catch (error) {
      throw Error('无法启动' + labels[kind] + ' MCP：' + (error as Error).message)
    }
    const tools = (await client.listTools()).tools
    return await action(async (name, args = {}) => {
      if (!allowed[kind].includes(name) || !tools.some((tool) => tool.name === name))
        throw Error('MCP 工具不可用 · ' + name)
      const response = await client.callTool({ name, arguments: args }, undefined, {
        timeout: kind === 'draft' ? 300000 : 60000,
      })
      let data: any = response.structuredContent || (response.content as any[])?.[0]?.text
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data)
        } catch {}
      }
      if (response.isError || data?.ok === false || data?.error) {
        const reason = String(
          data?.error?.message || data?.error?.code || data?.error || data?.message || data,
        ).slice(0, 300)
        const error = Error(name + ' · ' + reason) as Error & { code?: string }
        error.code = String(data?.code || data?.error?.code || '')
        throw error
      }
      return data?.result ?? data
    })
  } finally {
    await client.close().catch(() => {})
  }
}

export function jobVideos(job: RecordingJob) {
  const files = job.files.filter((file) => /\.mp4$/i.test(file))
  if (job.kind === 'film' || job.kind === 'preview') return files.slice(-1)
  const map = new Map<number, string>()
  for (const file of files) {
    const index = Number(basename(file).match(/-(\d+)-R\d+\.mp4$/i)?.[1])
    if (!index) throw Error('无法匹配录制顺序，请手动选择 MP4')
    map.set(index, file)
  }
  return [...map.keys()].sort((a, b) => a - b).map((index) => map.get(index)!)
}

export async function probeVideos(ff: string, input: string[]): Promise<EditorSource[]> {
  const files = [...new Set(input.map((file) => file.trim()).filter(Boolean))]
  if (!files.length || files.length > 100) throw Error('请选择 1–100 个已录制的 MP4')
  const sources: EditorSource[] = []
  for (const path of files) {
    if (!/\.mp4$/i.test(path)) throw Error('仅可导入 MP4')
    if (!existsSync(path)) throw Error('找不到素材：' + basename(path))
    let parsed: any
    try {
      parsed = JSON.parse(
        await run(join(ff, 'ffprobe.exe'), [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height,nb_frames,avg_frame_rate,r_frame_rate',
          '-of',
          'json',
          path,
        ]),
      )
    } catch {
      throw Error('无法读取素材：' + basename(path))
    }
    const v = parsed.streams?.[0]
    const [a, b] = String(v?.avg_frame_rate).split('/').map(Number)
    const fps = a / b
    if (
      ![24, 25, 30, 50, 60].includes(fps) ||
      v?.r_frame_rate !== v?.avg_frame_rate ||
      !Number.isSafeInteger(+v?.nb_frames) ||
      +v.nb_frames < 1
    )
      throw Error('请选择恒定帧率的 24、25、30、50 或 60 FPS 素材')
    if (
      sources.length &&
      (sources[0].fps !== fps || sources[0].width !== v.width || sources[0].height !== v.height)
    )
      throw Error('请选择相同帧率和分辨率的素材')
    sources.push({ path, fps, width: v.width, height: v.height, frames: +v.nb_frames })
  }
  return sources
}

export async function directCuts(original: Cut[], fps: number, request: string, signal?: AbortSignal) {
  const prompt =
    '为 CS2 高光规划可编辑时间线。只根据给定元数据选择、排序、裁剪。index 为原片段从 0 起的下标，可重复。trimIn 和 trimOut 是两端各去掉的非负整数帧数，默认 0。无事件信息时保留完整动作，不猜测画面。' +
    JSON.stringify({
      fps,
      request,
      clips: original.map(({ start, end, ...meta }, index) => ({
        ...meta,
        index,
        frames: end - start,
      })),
    })
  const result = await codex({ model: '', images: [], schema: z.toJSONSchema(decision), prompt }, signal)
  if (typeof result !== 'string') throw Error('Codex 未返回剪辑方案')
  let parsed: unknown
  try {
    parsed = JSON.parse(result)
  } catch {
    throw Error('Codex 返回的剪辑方案不是有效 JSON')
  }
  return applyDecision(original, parsed)
}

export async function installDraft(
  root: string,
  name: string,
  originalSources: EditorSource[],
  originalCuts: Cut[],
) {
  const problem = draftNameError(name)
  if (problem) throw Error(problem)
  if (!existsSync(join(drafts, 'root_meta_info.json'))) throw Error('请先打开剪映，确认已启用默认本地草稿库')
  if (existsSync(join(drafts, name))) throw Error('已有同名草稿「' + name + '」，请更换名称')
  const { sources, cuts } = usedSources(originalSources, originalCuts)
  const id = randomUUID()
  const mediaFolder = join(root, 'Media', id)
  const files = sources.map((_, index) => id + '/' + (index + 1) + '.mp4')
  const planPath = join(mediaFolder, 'plan.json')
  const planRelative = id + '/plan.json'
  const copied: string[] = []
  await mkdir(mediaFolder, { recursive: true })
  await mkdir(join(root, 'Workspace'), { recursive: true })
  try {
    for (const [index, source] of sources.entries()) {
      const target = join(root, 'Media', files[index])
      await copyFile(source.path, target, constants.COPYFILE_EXCL)
      copied.push(target)
    }
    const adjusted = await connect('draft', root, async (call) => {
      const durations: number[] = []
      for (const relative_path of files) {
        const facts = await call('probe_media', { relative_path })
        durations.push(facts.duration_us)
      }
      const { aligned, adjusted } = alignDraftCuts(sources, cuts, durations)
      const plan = planForJianying(name, sources, aligned, files)
      await writeFile(planPath, JSON.stringify(plan), { flag: 'wx' })
      copied.push(planPath)
      await call('validate_draft_plan', { plan_path: planRelative })
      await call('create_draft', { plan_path: planRelative, request_id: id })
      await call('install_draft', { request_id: id, name })
      return adjusted
    })
    const saved = JSON.parse(await readFile(join(drafts, name, 'draft_content.json'), 'utf8'))
    if (saved.tracks?.find((track: any) => track.type === 'video')?.segments?.length !== cuts.length)
      throw Error('草稿已写入，但片段数量与计划不一致，请在剪映中检查')
    return { adjusted }
  } catch (error) {
    if (!existsSync(join(drafts, name))) {
      for (const file of copied) await unlink(file).catch(() => {})
      await rmdir(mediaFolder).catch(() => {})
    }
    throw error
  }
}

export function findDraft(list: any, name: string): any {
  const matches = (list?.projects || []).filter((item: any) => item?.draft_name === name)
  if (matches.length !== 1 || !matches[0].project_id) return
  return matches[0]
}

export async function openDraft(name: string) {
  return connect('official', '', async (call) => {
    let match
    for (const delay of [0, 600, 1500]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
      const list = await call('list_projects', { kind: 'editor', query: name })
      match = findDraft(list, name)
      if (match) break
    }
    if (!match) throw Error('剪映还没有唯一匹配的草稿，请返回剪映首页或重启剪映后再试')
    const opened = await call('open_project', { kind: 'editor', projectId: match.project_id })
    if (opened?.confirmationRequired || opened?.requiresConfirmation || opened?.switchToken)
      throw Error('请先在剪映内保存并关闭当前工程，再试一次')
    if (opened?.ready === false) throw Error('剪映没有打开草稿，请返回剪映首页后再试')
    return opened
  })
}

export async function tryOpenDraft(
  name: string,
): Promise<{ opened: boolean; needLogin?: boolean; message: string }> {
  try {
    await openDraft(name)
    return { opened: true, message: '已打开剪映草稿' }
  } catch (error) {
    const failure = error as Error & { code?: string }
    return {
      opened: false,
      needLogin: failure.code === 'login_required' || /请先登录剪映/.test(failure.message),
      message: failure.message.replace(/^open_project · /, ''),
    }
  }
}

export type ResolveProject = {
  name: string
  timelineCount: number
  timelines: string[]
  frameRate?: number
  width?: number
  height?: number
}

export async function resolveProjectInfo(): Promise<ResolveProject> {
  return connect('resolve', '', async (call) => {
    const status = await call('resolve_status')
    if (!status?.alive)
      throw Error(
        '达芬奇 MCP 未连接。请打开达芬奇工程，在「工作区 → 脚本」中运行 resolve_mcp_bridge，再重试' +
          (status?.reason ? '（' + status.reason + '）' : ''),
      )
    const info = await call('get_project_info')
    const timelines = await call('list_timelines')
    return {
      name: info?.name || '未命名工程',
      timelineCount: Number(timelines?.timeline_count ?? info?.timeline_count ?? 0),
      timelines: (timelines?.timelines || []).map((timeline: any) => String(timeline?.name || '')),
      frameRate: Number(info?.frame_rate) || undefined,
      width: Number(info?.width) || undefined,
      height: Number(info?.height) || undefined,
    }
  })
}

function resolveScript(name: string, sources: EditorSource[], cuts: Cut[]): string {
  const paths = sources.map((source) => luaString(source.path)).join(', ')
  const clips = cuts
    .map(
      (cut) =>
        'clips[#clips + 1] = { mediaPoolItem = imported[' +
        (cut.source + 1) +
        '], startFrame = ' +
        cut.start +
        ', endFrame = ' +
        cut.end +
        ' }',
    )
    .join('\n')
  return [
    'local pm = resolve:GetProjectManager()',
    'local p = pm:GetCurrentProject()',
    'if not p then error("没有打开的达芬奇工程") end',
    'local mp = p:GetMediaPool()',
    'local name = ' + luaString(name),
    'local projectName = p:GetName()',
    'for i = 1, p:GetTimelineCount() do',
    '  if p:GetTimelineByIndex(i):GetName() == name then error("当前工程已存在同名时间线：" .. name) end',
    'end',
    'local count = p:GetTimelineCount()',
    'local settings = p:GetSettings()',
    'if count == 0 then',
    '  if not p:SetSettings({ timelineFrameRate = ' +
      luaString(String(sources[0].fps)) +
      ', timelineResolutionWidth = ' +
      luaString(String(sources[0].width)) +
      ', timelineResolutionHeight = ' +
      luaString(String(sources[0].height)) +
      ' }) then error("无法把空白工程设置为素材帧率和分辨率") end',
    '  settings = p:GetSettings()',
    'end',
    'if tonumber(settings.timelineFrameRate) ~= ' +
      sources[0].fps +
      ' then error("当前工程帧率为 " .. tostring(settings.timelineFrameRate) .. "，素材为 ' +
      sources[0].fps +
      ' fps；请使用空白工程或一致帧率的工程") end',
    'local paths = { ' + paths + ' }',
    'local imported = mp:ImportMedia(paths)',
    'if type(imported) ~= "table" or #imported ~= #paths then error("素材导入失败") end',
    'local tl = mp:CreateEmptyTimeline(name)',
    'if not tl then error("创建时间线失败") end',
    'p:SetCurrentTimeline(tl)',
    'local clips = {}',
    clips,
    'local items = mp:AppendToTimeline(clips)',
    'if type(items) ~= "table" or #items ~= #clips then error("写入时间线失败") end',
    'local video = tl:GetItemListInTrack("video", 1)',
    'if not video or #video ~= #clips then error("时间线视频片段数量不一致") end',
    'pm:SaveProject()',
    'local finish = tl:GetEndFrame()',
    'return { project = projectName, timeline = tl:GetName(), clips = #items, video = #video, finishFrame = finish }',
  ].join('\n')
}

export async function installResolve(name: string, originalSources: EditorSource[], originalCuts: Cut[]) {
  const problem = editorNameError(name)
  if (problem) throw Error(problem)
  const { sources, cuts } = usedSources(originalSources, originalCuts)
  return connect('resolve', '', async (call) => {
    const result = await call('run_lua', {
      code: resolveScript(name, sources, cuts),
      timeout_s: 90,
    })
    if (!result || result.clips === undefined) throw Error('达芬奇没有返回时间线结果')
    return result as { project: string; timeline: string; clips: number; video: number; finishFrame: number }
  })
}

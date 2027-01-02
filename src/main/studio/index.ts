import { Monitor } from './monitor'
import { replay } from './replay'
import { cinema, modes, climates, floors } from '../../shared/cinema'
import { hudLabel } from '../../shared/hud'
import { personalProject, steamID } from '../../shared/players'
import { app, dialog, safeStorage, shell, net, protocol } from 'electron'
import { config, inventory, migrate, prune, sizeLabel, space, GiB, type StorageConfig } from './storage'
import { estimate, diagnose, directions } from '../../shared/production'
import { randomUUID } from 'node:crypto'
import { join, resolve, parse, extname, basename, dirname } from 'node:path'
import { stat, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import type { Store } from '../db'
import { ingest, sources } from './import'
import { isWithin } from '../archive'
import {
  installed,
  installedVersions,
  componentVersion,
  provision,
  provisionBundled,
  provisionRemote,
  bundledReady,
  fetchComponentManifest,
} from './components'
import { compareComponentVersions } from '../../shared/component-channel'
import { render, type Asset } from './jobs'
import { music, storyboard, inspectExport } from './media'
import { validate, profileSchema, endpoint, context, sanitize, directorScope, direct } from '../ai/director'
import { codex } from '../ai/codex'
import {
  presets,
  candidates,
  assemble,
  makeClip,
  angles,
  angleLabel,
  type Edit,
  type AIProfile,
  type StudioState,
  type EditProject,
  type RecordingJob,
} from '../../shared/studio'
import { capture } from './record'
import { planCamera } from './camera'
import { gameRunning, ensureSteam } from '../game'
import { openBridge } from '../mcp/bridge'
import {
  checkJianyingTarget,
  nextDraftName,
  directCuts,
  editorNameError,
  installDraft,
  installResolve,
  jobVideos,
  probeVideos,
  resolveProjectInfo,
  tryOpenDraft,
  type EditorTarget,
} from './editors'
import { segments, type Cut, type EditorSource } from './editor-plan'
const initial = (): EditProject => ({
  id: randomUUID(),
  name: '我的集锦',
  assets: [],
  players: [],
  edit: { clips: [], game: 1, music: 0.35, offset: 0, grade: true },
  past: [],
  future: [],
  notes: [],
  images: false,
  target: 75,
  revision: 0,
})
const pick = async (kind: string, extensions: string[] = []) =>
  (
    await dialog.showOpenDialog({
      properties:
        kind === 'dir'
          ? ['openDirectory', 'createDirectory']
          : kind === 'files'
            ? ['openFile', 'multiSelections']
            : ['openFile'],
      filters: extensions.length ? [{ name: 'Studio', extensions }] : [],
    })
  ).filePaths
export class Studio {
  componentBase = process.env.CS_DEMO_STUDIO_TOOLS
    ? dirname(process.env.CS_DEMO_STUDIO_TOOLS)
    : join(process.env.LOCALAPPDATA || app.getPath('userData'), 'CSDH-Studio')
  baselineTools = process.env.CS_DEMO_STUDIO_TOOLS || join(this.componentBase, componentVersion)
  tools = this.baselineTools
  activeVersion = componentVersion
  defaultRoot = join(
    process.env.CS_DEMO_TEST_DATA || process.env.LOCALAPPDATA || app.getPath('userData'),
    'CSDH-Studio',
  )
  scripts = app.isPackaged ? join(process.resourcesPath, 'studio') : resolve('resources/studio')
  bundledDir = join(this.scripts, 'components')
  storage: StorageConfig
  maintaining = false
  get root() {
    return this.storage.takes
  }
  get sharedCache() {
    return (
      this.root.toLowerCase() === this.defaultRoot.toLowerCase() &&
      !process.env.CS_DEMO_TEST_DATA &&
      existsSync(join(app.getPath('appData'), 'CS Demo Hub Beta', 'hub.sqlite'))
    )
  }
  monitor = new Monitor()
  data: StudioState
  assets: Asset[]
  importing = false
  busy = false
  installing = false
  preparing = false
  componentsUpdating = false
  componentsError = ''
  editorBusy = false
  paused = false
  disposed = false
  abort?: AbortController
  ai?: AbortController
  scan?: NodeJS.Timeout
  bridge?: ReturnType<typeof openBridge>
  seen = new Map<string, string>()
  constructor(
    private db: Store,
    private confirm: (message: string, detail: string) => Promise<boolean>,
    private log: (e: unknown) => void,
  ) {
    if (!process.env.CS_DEMO_STUDIO_TOOLS) {
      const versions = installedVersions(this.componentBase)
      const latest = versions.at(-1)
      const canPrepare =
        bundledReady(this.bundledDir) &&
        (!process.env.CS_DEMO_TEST_DATA || process.env.CS_DEMO_COMPONENTS === '1')
      if (latest && !(canPrepare && compareComponentVersions(componentVersion, latest.version) > 0)) {
        this.tools = latest.root
        this.activeVersion = latest.version
      }
    }
    this.storage = config(db, this.defaultRoot)
    const p = initial()
    this.data = db.get<StudioState>('studio', 'state') ?? {
      projects: [p],
      assets: [],
      active: p.id,
      accounts: [],
      output: join(app.getPath('videos'), 'CS Demo Hub'),
      profiles: [
        {
          id: 'codex',
          protocol: 'codex',
          model: '',
          name: 'Codex 订阅',
          url: '',
          timeout: 150,
          max: 4000,
          vision: true,
        },
      ],
      watch: [],
      jobs: [],
      components: [],
      status: '',
      revision: 0,
    }
    this.assets = db.all<Asset>('studioAsset')
    void Promise.all(
      this.assets
        .filter((a) => !a.fileTime)
        .map(async (a) => {
          const file = await stat(a.source).catch(() => null)
          if (file && !this.disposed) {
            a.fileTime = file.mtimeMs
            this.db.put('studioAsset', a.id, a)
          }
        }),
    ).then(() => {
      if (!this.disposed) this.save()
    })
    for (const j of this.data.jobs)
      if (['运行中', '等待'].includes(j.status)) {
        j.status = '中断'
        j.message = '上次未完成，可重试'
      }
    this.data.status = ''
    protocol.handle('studio-media', (request) => {
      const u = new URL(request.url)
      const file =
        u.hostname === 'monitor'
          ? this.monitor.resolve(u.pathname.slice(1))
          : this.data.jobs.find((j) => j.id === u.hostname)?.files[Number(u.pathname.slice(1))]
      if (!file || extname(file) !== '.mp4') return new Response(null, { status: 404 })
      const range = request.headers.get('range')
      return net.fetch(pathToFileURL(file).href, { headers: range ? { range } : {} })
    })
    this.scan = setInterval(() => void this.rescan(), 12000)
    void this.rescan()
    this.bridge = openBridge((name, args) => this.tool(name, args))
    if (
      !installed(this.tools) &&
      bundledReady(this.bundledDir) &&
      (!process.env.CS_DEMO_TEST_DATA || process.env.CS_DEMO_COMPONENTS === '1')
    ) {
      void this.prepareComponents()
    }
  }
  private async prepareComponents() {
    if (this.preparing || this.installing || installed(this.tools) || !bundledReady(this.bundledDir)) return
    this.preparing = true
    try {
      await provisionBundled(this.tools, this.bundledDir, (text) => this.save(text))
      this.componentsError = ''
      this.save('内置录制组件已就绪')
    } catch (error) {
      this.componentsError = (error as Error).message
      this.log(error)
    } finally {
      this.preparing = false
    }
  }
  get project() {
    return this.data.projects.find((x) => x.id === this.data.active)!
  }
  get ff() {
    return join(this.tools, 'ff', 'ffmpeg.exe')
  }
  save(status?: string) {
    if (this.disposed) return
    if (status !== undefined) this.data.status = status
    this.data.revision++
    this.db.put('studio', 'state', this.data)
  }
  state() {
    const assets = this.assets.map(({ source, index, ...a }) => a)
    const ready = installed(this.tools)
    return {
      ...this.data,
      paused: this.paused,
      editing: this.editorBusy,
      assets,
      components: ready && !this.componentsUpdating ? [this.activeVersion] : [],
      componentsPreparing: this.preparing || this.installing,
      componentsUpdating: this.componentsUpdating,
      componentsBundled: bundledReady(this.bundledDir),
      componentsError: ready ? '' : this.componentsError,
    }
  }
  close() {
    void this.monitor.close()
    this.disposed = true
    clearInterval(this.scan)
    this.bridge?.close()
    this.abort?.abort()
    this.ai?.abort()
  }
  inProject(matchId: number) {
    return this.assets.some(
      (a) => a.matchId === matchId && this.data.projects.some((p) => p.assets.includes(a.id)),
    )
  }
  protected(path: string) {
    return (
      this.importing ||
      this.maintaining ||
      this.assets.some((a) => resolve(a.source).toLowerCase() === resolve(path).toLowerCase())
    )
  }
  commit(edit: Edit, title: string, p = this.project) {
    const next = validate(
      edit,
      this.assets.flatMap((a) => (p.assets.includes(a.id) ? a.highlights : [])),
    )
    p.past = [...p.past.slice(-29), { title, edit: p.edit }]
    p.edit = next
    p.future = []
    p.revision++
    this.save(title)
  }
  async rescan() {
    if (
      this.maintaining ||
      this.importing ||
      (!this.data.watch.length && !this.data.pendingMatches?.length) ||
      this.disposed
    )
      return
    this.importing = true
    try {
      for (const id of [...(this.data.pendingMatches || [])]) {
        const tasks = this.db.tasks.filter((t) => t.matchId === id && t.state !== 'cancelled')
        if (tasks.some((t) => ['queued', 'downloading', 'extracting', 'paused'].includes(t.state))) continue
        try {
          const files = tasks
            .flatMap((t) => t.files)
            .filter((f) => existsSync(f.path))
            .map((f) => f.path)
          if (files.length) await this.add(files, true, true)
        } catch (e) {
          this.save(String(e))
        }
        this.data.pendingMatches = this.data.pendingMatches?.filter((n) => n !== id)
        this.save()
      }
      for (const folder of this.data.watch) {
        try {
          for await (const file of sources(folder)) {
            if (
              isWithin(join(this.storage.assets, 'assets'), file) ||
              isWithin(join(this.root, 'takes'), file)
            )
              continue
            if (this.disposed) return
            const s = await stat(file),
              stamp = s.size + '-' + s.mtimeMs
            if (!s.size || Date.now() - s.mtimeMs < 10000) continue
            if (this.seen.get(file) !== stamp) {
              this.seen.set(file, stamp)
              continue
            }
            if (this.db.get<string>('scan', file) === stamp) continue
            try {
              await this.add([file], true)
              this.db.put('scan', file, stamp)
            } catch (e) {
              this.save(String(e))
              this.seen.delete(file)
            }
          }
        } catch {
          this.save('监控目录不可用 ' + folder)
        }
      }
    } finally {
      this.importing = false
    }
  }
  async add(paths: string[], watch = false, protect = false) {
    const p = this.project,
      ids = new Set<string>(),
      errors: string[] = []
    for (const path of paths) {
      for await (const file of sources(path)) {
        if (this.disposed) return
        this.save('正在解析 ' + parse(file).base)
        try {
          const found = await ingest(
            file,
            this.storage.assets,
            join(this.scripts, 'parser.exe'),
            protect || this.db.tasks.some((t) => t.files.some((f) => resolve(f.path) === resolve(file))),
            (id) => this.assets.find((a) => a.id === id),
            (a) => {
              this.assets = this.assets.filter((x) => x.id !== a.id).concat(a)
              this.db.put('studioAsset', a.id, a)
            },
          )
          const source = this.db.tasks.find((t) => t.files.some((f) => resolve(f.path) === resolve(file)))
          const known = source ? this.db.match(source.matchId) : undefined
          for (const id of found) {
            ids.add(id)
            const a = this.assets.find((x) => x.id === id)
            if (a && known) {
              a.matchId = known.id
              a.date = known.date
              this.db.put('studioAsset', id, a)
            }
          }
        } catch (e) {
          errors.push(String(e))
        }
      }
    }
    if (!watch) {
      p.revision++
      p.assets = [...new Set([...p.assets, ...ids])]
      if (!p.players.length)
        p.players = this.data.accounts.filter((id) =>
          this.assets.some((a) => p.assets.includes(a.id) && a.players[id]),
        )
    }
    this.save(
      '已识别 ' +
        ids.size +
        ' 份录像' +
        (errors.length ? '，失败 ' + errors.length + ' · ' + errors[0].slice(-200) : ''),
    )
    if (errors.length && !ids.size) throw Error(this.data.status)
  }
  async queue(kind: RecordingJob['kind'], preset: string, wav = false) {
    if (this.editorBusy) throw Error('请等待剪辑软件工程写入完成')
    if (this.installing || this.preparing) throw Error('录制组件正在准备，请稍候')
    const p = structuredClone(this.project)
    if (
      !['preview', 'raw', 'film', 'angles'].includes(kind) ||
      !Object.hasOwn(presets, preset) ||
      !p.edit.clips.length
    )
      throw Error('请先设置时间线和画质')
    if (!installed(this.tools)) throw Error('请先在导出与队列安装组件')
    if (
      p.edit.clips.some(
        (c) =>
          c.angle === 'opponent' &&
          c.start >= this.assets.flatMap((a) => a.highlights).find((h) => h.id === c.ref)!.first,
      )
    )
      throw Error('对手视角必须从第一次击杀之前开始，请调整入点或切换选手视角')
    const look = cinema(p.look)
    const plan = estimate(p, this.assets, preset, kind, wav)
    const [freeCache, freeOut] = await Promise.all([space(this.root), space(this.data.output)])
    const common = parse(this.root).root.toLowerCase() === parse(this.data.output).root.toLowerCase()
    const warn = freeCache < plan.cache + GiB + (common ? plan.output : 0) || freeOut < plan.output + GiB
    if (p.edit.clips.some((c) => c.angle === 'custom' && !c.keys.length)) throw Error('请设置自定义路径')
    if (
      !(await this.confirm(
        {
          film: '导出高光集锦？',
          raw: '录制独立第一视角？',
          angles: '录制运镜素材？',
          preview: '生成低清样片？',
        }[kind],
        p.name +
          ' · ' +
          p.edit.clips.length +
          ' 段 · ' +
          preset +
          '\n' +
          modes[look.mode] +
          ' · ' +
          climates[look.climate] +
          ' · ' +
          floors[look.floor] +
          (look.inputs ? ' · 键鼠记录' : '') +
          '\n' +
          hudLabel(p.edit) +
          '\n预计缓存峰值 ' +
          sizeLabel(plan.cache) +
          '（可用 ' +
          sizeLabel(freeCache) +
          '） · 导出 ' +
          sizeLabel(plan.output) +
          '（可用 ' +
          sizeLabel(freeOut) +
          '）' +
          (warn ? '\n空间可能不足，复用缓存后将再次检查。' : '') +
          '\n' +
          this.data.output +
          '\n优先复用已校验的片段。需要补录时才启动离线 CS2，期间请勿匹配。结束后自动退出本次回放。',
      ))
    )
      return
    if (this.disposed || p.id !== this.project.id || p.revision !== this.project.revision)
      throw Error('项目已变化，请重新确认')
    const job: RecordingJob = {
      captureVersion: 2,
      id: randomUUID(),
      project: p.id,
      kind,
      preset,
      status: '等待',
      message: p.name,
      created: Date.now(),
      revision: p.revision,
      files: [],
      progress: 0,
      wav,
    }
    this.db.put('snapshot', job.id, { p, song: this.db.get('music', p.id), dest: this.data.output })
    this.data.jobs.unshift(job)
    this.save()
    void this.pump()
    return job
  }
  async pump() {
    if (this.maintaining || this.busy || this.paused || this.disposed || this.installing || this.preparing)
      return
    const j = this.data.jobs
      .slice()
      .reverse()
      .find((x) => x.status === '等待')
    if (!j) return
    this.busy = true
    this.abort = new AbortController()
    j.status = '运行中'
    this.save()
    try {
      const { p, song, dest } = this.db.get<{ p: EditProject; song?: string; dest: string }>(
        'snapshot',
        j.id,
      )!
      await this.monitor.reset(j.id, this.root).catch(() => {})
      j.message = await render(
        j,
        p,
        this.assets,
        this.db.settings,
        this.root,
        this.tools,
        this.scripts,
        dest,
        song,
        this.abort.signal,
        (s) => {
          j.message = s
          this.save()
        },
        this.monitor,
      )
      j.status = '完成'
    } catch (e) {
      j.status = this.abort.signal.aborted ? '取消' : '失败'
      if (j.status === '失败') this.log(new Error('录制 ' + j.id + ' · ' + j.message + ' · ' + String(e)))
      j.message = this.abort.signal.aborted
        ? '已取消，重试时保留通过校验的片段'
        : j.message.slice(0, 110) + ' · ' + String(e).slice(-360) + ' · ' + diagnose(String(e))
    } finally {
      if (this.storage.limit && !this.sharedCache && !this.data.jobs.some((x) => x.status === '等待')) {
        try {
          await prune(await inventory(this.db, this.storage, this.assets, false), this.storage.limit * GiB)
        } catch (e) {
          this.log(e)
        }
      }
      this.busy = false
      this.abort = undefined
      this.save(j.message)
      void this.pump()
    }
  }
  async director(v: any) {
    if (this.ai) throw Error('已有模型任务运行中')
    const p = this.project,
      revision = p.revision
    const profile = this.data.profiles.find((x) => x.id === v.id)
    if (!profile) throw Error('请选择模型服务')
    const scope = directorScope(p, this.assets, candidates(p, this.assets), v.range)
    const pool = scope.pool
    if (!pool.length) throw Error('尚无高光')
    const ctx = context(
      scope.view,
      this.assets,
      pool,
      (v.range ? '只返回所选镜头的替代分镜，保留所选范围内原本的关键击杀。' : '') +
        (v.review ? '根据已授权分镜图，检查遮挡与节奏，仅修改有问题的片段。' : '') +
        String(v.request || '自动编排'),
    )
    const images: string[] = []
    if (v.review) {
      if (!p.images) throw Error('请先为项目授权关键帧')
      const j = this.data.jobs.find(
        (j) => j.project === p.id && j.status === '完成' && ['preview', 'film'].includes(j.kind),
      )
      if (!j || this.db.get<{ p: EditProject }>('snapshot', j.id)?.p.revision !== revision)
        throw Error('请先为当前时间线生成新样片')
      if (
        !(await this.confirm(
          '发送当前项目的预览关键帧？',
          '服务 ' + profile.name + '。视频中可能包含游戏画面和昵称，不发送音频。',
        ))
      )
        return
      images.push(
        await storyboard(
          join(this.tools, 'ff'),
          j.files[0],
          scope.view.edit.offset - p.edit.offset,
          v.range ? scope.view.target : undefined,
        ),
      )
    }
    let secret = ''
    if (profile.protocol !== 'codex') {
      const bound =
        profile.priceIn && profile.priceOut && !images.length
          ? ((Buffer.byteLength(ctx) + 8000) * profile.priceIn) / 1e6 + (profile.max * profile.priceOut) / 1e6
          : 0
      if (profile.budget && (!bound || bound > profile.budget)) throw Error('估价不可用或超出预算，已停止')
      if (
        !(await this.confirm(
          '确认发起一次可能收费的模型请求？',
          profile.name +
            ' · ' +
            profile.model +
            '\n' +
            endpoint(profile) +
            '\n去标识事件、指令、节拍' +
            (images.length ? '、关键帧' : '') +
            '。最大输出 ' +
            profile.max +
            ' tokens。' +
            (bound ? '估算上限 $' + bound.toFixed(4) : '费用未知，按服务商实际计费。'),
        ))
      )
        return
      const key = this.db.get<string>('vault', profile.id)
      if (key) secret = safeStorage.decryptString(Buffer.from(key, 'base64'))
    }
    if (
      this.ai ||
      p.revision !== revision ||
      this.project !== p ||
      !this.data.profiles.includes(profile) ||
      (images.length && !p.images)
    )
      throw Error('项目已更改')
    this.ai = new AbortController()
    this.save('模型正在编排…')
    try {
      const plan = await direct(profile, secret, ctx, images, this.ai.signal)
      if (p.revision !== revision || this.project !== p) throw Error('时间线已变化，模型结果未应用')
      const next = scope.apply(plan)
      const edited =
        JSON.stringify(
          validate(
            p.edit,
            this.assets.flatMap((a) => a.highlights),
          ),
        ) !== JSON.stringify(next)
      if (edited) this.commit(next, 'AI · ' + profile.name)
      p.notes.unshift(plan.reason)
      this.save(edited ? '分镜已应用，可撤销' : '审阅完成，保留当前时间线')
      return edited
    } catch (e) {
      this.save('模型任务未完成')
      throw e
    } finally {
      this.ai = undefined
    }
  }
  private editorSummary(
    target: EditorTarget,
    name: string,
    resolveName: string | undefined,
    sources: EditorSource[],
    cuts: Cut[],
    source: string,
    design: boolean,
    request: string,
  ) {
    const fps = sources[0].fps
    const total = cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0) / fps
    const rows = cuts.slice(0, 20).map((cut, index) => {
      const label = cut.angle
        ? angleLabel[angles.indexOf(cut.angle as (typeof angles)[number])] || cut.angle
        : ''
      const meta = [
        cut.round ? 'R' + cut.round : '',
        cut.kills ? cut.kills + ' 杀' : '',
        label,
        sources.length > 1 ? basename(sources[cut.source].path) : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return index + 1 + '. ' + ((cut.end - cut.start) / fps).toFixed(1) + ' 秒' + (meta ? ' · ' + meta : '')
    })
    return [
      target === 'jianying'
        ? '新建剪映草稿「' + name + '」'
        : '在当前达芬奇工程「' + (resolveName || '未命名工程') + '」中新建时间线「' + name + '」',
      '来源：' + source,
      '方案：' + (design ? 'Codex 设计剪辑' : '保留现有顺序（不调用 Codex）'),
      ...(design && request ? ['要求：' + request.slice(0, 200)] : []),
      '结果：' + cuts.length + ' 段 · ' + total.toFixed(1) + ' 秒',
      ...(target === 'jianying' ? ['如素材时长向下取整，越界片段的末尾将缩短 1 帧。'] : []),
      ...rows,
      ...(cuts.length > 20 ? ['…其余 ' + (cuts.length - 20) + ' 段'] : []),
    ].join('\n')
  }

  private async createEditor(v: any) {
    const target = v?.target as EditorTarget
    if (target !== 'jianying' && target !== 'resolve') throw Error('无效的剪辑软件')
    if (this.editorBusy) throw Error('已有剪辑软件任务进行中')
    if (this.ai) throw Error('已有模型任务运行中')
    if (this.busy || this.data.jobs.some((job) => ['等待', '运行中'].includes(job.status)))
      throw Error('请等待录制队列结束后再创建剪辑工程')
    if (!installed(this.tools)) throw Error('请先在导出与队列安装录制组件')
    const design = v.design !== false
    const request = typeof v.request === 'string' ? v.request.trim().slice(0, 1200) : ''
    const jobId = typeof v.job === 'string' ? v.job : ''
    const job = jobId ? this.data.jobs.find((item) => item.id === jobId) : undefined
    const snapshot = job ? this.db.get<{ p: EditProject }>('snapshot', job.id) : undefined
    if (jobId) {
      if (!job || job.status !== '完成') throw Error('请选择已完成的录制任务')
      if (!snapshot?.p) throw Error('录制快照已被清理，请选择本地 MP4')
    }
    const project = snapshot?.p ?? this.project
    const requested = typeof v.name === 'string' ? v.name.trim() : ''
    const name =
      target === 'jianying'
        ? nextDraftName(project.name, requested)
        : requested || (project.name + ' · 达芬奇').slice(0, 80)
    const nameProblem = editorNameError(name)
    if (nameProblem) throw Error(nameProblem)
    this.editorBusy = true
    this.save('准备剪辑工程')
    try {
      let resolveInfo: Awaited<ReturnType<typeof resolveProjectInfo>> | undefined
      if (target === 'jianying') checkJianyingTarget(name)
      else {
        resolveInfo = await resolveProjectInfo()
        if (resolveInfo.timelines.includes(name))
          throw Error('当前达芬奇工程已存在同名时间线「' + name + '」')
      }
      let files: string[]
      if (job) files = jobVideos(job)
      else {
        files = await pick('files', ['mp4'])
        if (!files.length) {
          this.save('已取消选择素材')
          return
        }
      }
      if (!files.length) throw Error('录制任务没有 MP4 文件')
      this.save('正在读取素材信息')
      const sources = await probeVideos(join(this.tools, 'ff'), files)
      const baseCuts = job && snapshot ? segments(sources, job, snapshot.p, this.assets) : segments(sources)
      if (!baseCuts.length) throw Error('没有可写入的剪辑片段')
      let cuts: Cut[] = baseCuts
      if (design) {
        if (this.ai) throw Error('已有模型任务运行中')
        this.ai = new AbortController()
        this.save('Codex 正在规划剪辑…')
        try {
          cuts = await directCuts(
            baseCuts,
            sources[0].fps,
            sanitize(
              request,
              this.assets.flatMap((asset) => Object.values(asset.players).map((player) => player.name)),
            ) || '优先保留完整的击杀动作和残局，按节奏排列，删除无用等待。',
            this.ai.signal,
          )
        } finally {
          this.ai = undefined
        }
      }
      const kinds: Record<RecordingJob['kind'], string> = {
        preview: '样片',
        film: '成片',
        raw: '独立素材',
        angles: '运镜素材',
      }
      const sourceLabel = job
        ? '录制任务「' + snapshot!.p.name + '」· ' + kinds[job.kind] + ' · ' + job.preset
        : '本地 MP4 ×' + sources.length
      const detail = this.editorSummary(
        target,
        name,
        resolveInfo?.name,
        sources,
        cuts,
        sourceLabel,
        design,
        request,
      )
      if (!(await this.confirm(target === 'jianying' ? '写入剪映草稿？' : '写入达芬奇时间线？', detail))) {
        this.save('已取消写入剪辑工程')
        return
      }
      this.save(target === 'jianying' ? '正在写入剪映草稿' : '正在写入达芬奇时间线')
      if (target === 'jianying') {
        const { adjusted } = await installDraft(join(this.root, 'Editor'), name, sources, cuts)
        this.data.lastDraft = name
        this.save('已写入剪映草稿「' + name + '」，正在尝试打开')
        const opened = await tryOpenDraft(name)
        this.save(
          (opened.opened
            ? '已创建并打开剪映草稿「' + name + '」'
            : '已创建剪映草稿「' + name + '」，未自动打开：' + opened.message.slice(0, 160)) +
            (adjusted ? ' · 按剪映时长对齐，' + adjusted + ' 段末尾各缩短 1 帧' : ''),
        )
      } else {
        const result = await installResolve(name, sources, cuts)
        this.save(
          '已在达芬奇工程「' +
            result.project +
            '」创建时间线「' +
            result.timeline +
            '」，共 ' +
            result.clips +
            ' 段',
        )
      }
    } catch (error) {
      this.save('剪辑操作未完成 · ' + (error as Error).message.slice(0, 280))
      throw error
    } finally {
      this.ai = undefined
      this.editorBusy = false
      this.save()
    }
  }

  async call(command: string, v: any = {}): Promise<any> {
    const s = this.data,
      p = this.project
    if (this.maintaining && command !== 'state') throw Error('存储操作中，请稍候')
    if (this.editorBusy && !['state', 'editor', 'cancelAI'].includes(command))
      throw Error('剪辑软件工程处理中，请稍候')
    switch (command) {
      case 'monitor':
        return this.monitor.snapshot(v.offset)
      case 'look': {
        if (p.revision !== v.rev || p.id !== v.id) throw Error('项目已变化，请重试')
        const next = cinema(v.look)
        p.look = next
        p.revision++
        if (v.name && typeof v.name === 'string') {
          const name = v.name.trim().slice(0, 25)
          if (name)
            s.looks = [{ name, value: next }, ...(s.looks ?? []).filter((x) => x.name !== name)].slice(0, 30)
        }
        break
      }
      case 'removeLook':
        s.looks = s.looks?.filter((x) => x.name !== v.name)
        break
      case 'replay': {
        if (this.busy || !installed(this.tools)) throw Error('需要工坊组件就绪且没有录制任务')
        const file = this.db.tasks.flatMap((t) => t.files).find((f) => f.id === v.id)
        if (!file || !existsSync(file.path)) throw Error('录像已移动')
        if (
          !(await this.confirm(
            '进入专业复盘？',
            '专用离线 CS2 中按 F9 切换键鼠显示。按键代表游戏动作，无法确认物理键位。缺失数据留空。退出游戏即可结束复盘。',
          ))
        )
          break
        if ((await gameRunning()) || this.busy) throw Error('请先退出已有 CS2')
        this.busy = true
        this.abort = new AbortController()
        try {
          await replay(
            file.path,
            this.db.settings,
            this.scripts,
            this.root,
            this.tools,
            this.abort.signal,
            (msg) => this.save(msg),
          )
        } finally {
          this.busy = false
          this.abort = undefined
          this.save('复盘已结束')
          void this.pump()
        }
        break
      }
      case 'saveStyle': {
        const name = String(v.name || '')
          .trim()
          .slice(0, 32)
        if (
          !name ||
          typeof v.style !== 'string' ||
          !Object.hasOwn(directions, v.style) ||
          typeof v.prompt !== 'string'
        )
          throw Error('请填写预设名并选择风格')
        const { game, music, grade } = p.edit
        s.styles = [
          { name, style: v.style, prompt: v.prompt.slice(0, 1200), game, music, grade },
          ...(s.styles || []).filter((x) => x.name !== name),
        ].slice(0, 40)
        break
      }
      case 'deleteStyle':
        s.styles = s.styles?.filter((x) => x.name !== v)
        break
      case 'storage': {
        if (
          this.importing ||
          this.busy ||
          this.editorBusy ||
          this.ai ||
          this.installing ||
          s.jobs.some((j) => j.status === '等待')
        )
          throw Error('请等待导入、模型、剪辑软件及录制任务结束后再管理存储')
        this.maintaining = true
        try {
          const inspect = () => inventory(this.db, this.storage, this.assets, this.sharedCache)
          if (v.op === 'move') {
            const [dir] = await pick('dir')
            if (
              dir &&
              (await this.confirm(
                '迁移工坊存储？',
                dir + '\n仅迁移所选的托管素材或录制缓存。逐文件校验后切换，保留旧副本。外部原件和成片不变。',
              ))
            ) {
              const result = await migrate(this.db, this.storage, this.assets, dir, v.part, (text) => {
                s.status = text
                s.revision++
              })
              this.assets = result.updated
              this.storage = result.next
              this.save('迁移完成，已校验 ' + result.verified.length + ' 个文件。')
            }
          } else if (v.op === 'clean') {
            const report = await inspect()
            if (
              report.unused.length &&
              (await this.confirm(
                '清理未引用录制缓存？',
                '预计释放 ' +
                  sizeLabel(report.summary.unused) +
                  '。保留项目、历史版本、队列引用、录像与成片。',
              ))
            ) {
              this.save('已清理 ' + sizeLabel(await prune(report)))
            }
          } else if (v.op === 'set') {
            if (!Number.isInteger(v.limit) || v.limit < 0 || v.limit > 10000)
              throw Error('请填写 0 至 10000 的整数')
            this.storage = { ...this.storage, limit: v.limit, keep: !!v.keep }
            this.db.put('storage', 'main', this.storage)
            this.save('存储策略已保存')
          }
          return (await inspect()).summary
        } finally {
          this.maintaining = false
        }
      }
      case 'state':
        return v === s.revision ? null : this.state()
      case 'watchMatch': {
        const id = Number(v)
        if (!this.db.tasks.some((t) => t.matchId === id)) throw Error('未找到下载任务')
        s.pendingMatches = [...new Set([...(s.pendingMatches || []), id])]
        this.save()
        void this.rescan()
        break
      }
      case 'linkProfile': {
        if (!steamID(v.player) || v.player !== steamID(v.player)) throw Error('无效的 SteamID')
        s.profileLinks ??= {}
        if (!v.profile) delete s.profileLinks[v.player]
        else {
          const { id, name, team, real } = v.profile
          if (!Number.isSafeInteger(id) || id <= 0 || typeof name !== 'string') throw Error('无效的档案')
          s.profileLinks[v.player] = {
            id,
            name: name.slice(0, 100),
            team: String(team || '').slice(0, 80),
            real: String(real || '').slice(0, 80),
          }
        }
        break
      }
      case 'personal': {
        const x = personalProject(initial(), this.assets, v.player, v.assets, v.target)
        if (this.assets.some((a) => x.assets.includes(a.id) && (!existsSync(a.source) || a.pov)))
          throw Error('素材缺失或为受限个人录像，无法自动录制')
        x.edit = validate(x.edit, candidates(x, this.assets))
        s.projects.unshift(x)
        s.active = x.id
        this.save('已根据选手 ID 编排 ' + x.edit.clips.length + ' 段')
        break
      }
      case 'legacy': {
        if (this.importing) throw Error('正在导入')
        const paths = this.db.tasks
          .filter((t) => t.state === 'completed')
          .flatMap((t) => t.files.map((f) => f.path))
          .filter((file) => /\.dem$/i.test(file) && existsSync(file))
        if (!paths.length) throw Error('本地库没有可用录像')
        if (
          !(await this.confirm(
            '将 ' + paths.length + (v.catalog ? ' 份录像导入选手素材库？' : ' 份录像导入当前项目？'),
            '在素材库中建立独立副本，本地库原件保持不变。',
          ))
        )
          return
        this.importing = true
        try {
          await this.add(paths, !!v.catalog, true)
        } finally {
          this.importing = false
        }
        break
      }
      case 'import': {
        if (this.importing) throw Error('正在导入，请稍候')
        const list =
          v.type === 'library'
            ? this.db.tasks
                .flatMap((t) => t.files)
                .filter((f) => v.ids.includes(f.id))
                .map((f) => f.path)
            : v.type === 'drop'
              ? v.paths
              : await pick(v.type === 'folder' ? 'dir' : 'files', [
                  'dem',
                  'rar',
                  'zip',
                  '7z',
                  'gz',
                  'bz2',
                  'zst',
                ])
        if (!list.length) break
        this.importing = true
        try {
          await this.add(list, false, v.type === 'library')
        } finally {
          this.importing = false
        }
        break
      }
      case 'branch': {
        const copy = structuredClone(p)
        copy.id = randomUUID()
        copy.name = String(v || p.name + ' · 副本').slice(0, 80)
        copy.images = false
        const song = this.db.get<string>('music', p.id)
        if (song) this.db.put('music', copy.id, song)
        s.projects.unshift(copy)
        s.active = copy.id
        break
      }
      case 'restore': {
        const entry = p.past[v]
        if (!entry) throw Error('未找到历史版本')
        this.commit(entry.edit, '恢复版本')
        break
      }
      case 'new': {
        const x = initial()
        x.name = String(v || '新集锦').slice(0, 80)
        s.projects.unshift(x)
        s.active = x.id
        break
      }
      case 'switch':
        if (s.projects.some((x) => x.id === v)) s.active = v
        break
      case 'watch': {
        const [dir] = await pick('dir')
        if (dir && parse(dir).root !== dir && !s.watch.includes(dir)) s.watch.push(dir)
        break
      }
      case 'unwatch':
        s.watch = s.watch.filter((d) => d !== v)
        break
      case 'output': {
        const [d] = await pick('dir')
        if (d) s.output = d
        break
      }
      case 'install':
        if (!this.installing && !this.preparing) {
          this.installing = true
          this.componentsError = ''
          try {
            await provision(this.baselineTools, (x) => this.save(x), this.bundledDir)
            this.tools = this.baselineTools
            this.activeVersion = componentVersion
            this.save('录制组件就绪')
          } catch (error) {
            this.componentsError = (error as Error).message
            throw error
          } finally {
            this.installing = false
          }
        }
        break
      case 'updateComponents':
        if (this.installing || this.preparing || this.componentsUpdating)
          throw Error('录制组件正在处理中，请稍候')
        if (!installed(this.tools)) throw Error('请先准备录制组件')
        if (this.busy || s.jobs.some((j) => ['等待', '运行中'].includes(j.status)))
          throw Error('请等待录制队列结束再更新录制组件')
        if (this.importing) throw Error('请等待录像导入结束再更新录制组件')
        this.installing = true
        this.componentsUpdating = true
        this.componentsError = ''
        try {
          this.save('正在检查录制组件更新…')
          const remote = await fetchComponentManifest()
          if (compareComponentVersions(remote.version, this.activeVersion) <= 0) {
            this.save('录制组件已是最新版本：' + this.activeVersion)
          } else {
            const target = join(this.componentBase, remote.version)
            this.save('发现新录制组件 ' + remote.version + '，正在更新…')
            if (!installed(target)) await provisionRemote(target, remote, (x) => this.save(x))
            this.tools = target
            this.activeVersion = remote.version
            this.save('录制组件已更新到 ' + remote.version)
          }
        } catch (error) {
          this.save('更新录制组件失败：' + (error as Error).message)
          throw error
        } finally {
          this.componentsUpdating = false
          this.installing = false
        }
        break
      case 'account':
        if (typeof v === 'string' && /^\d{15,20}$/.test(v))
          s.accounts = s.accounts.includes(v) ? s.accounts.filter((id) => id !== v) : [...s.accounts, v]
        break
      case 'select': {
        const ids = this.assets.filter((a) => v.assets.includes(a.id)).map((a) => a.id)
        const players = Array.from(new Set<string>(v.players)).filter((id) =>
          this.assets.some((a) => ids.includes(a.id) && a.players[id]),
        )
        if (v.players.length && !players.length && ids.length && v.assets.length === p.assets.length)
          throw Error('所选账号不在这些录像里，请重新选人')
        const available = new Set(candidates({ ...p, players, assets: ids }, this.assets).map((h) => h.id))
        const keep = p.edit.clips.filter((c) => available.has(c.ref))
        if (keep.length < p.edit.clips.length) {
          const rev = p.revision
          if (
            !(await this.confirm(
              '更新选手与录像范围？',
              '当前时间线有 ' +
                (p.edit.clips.length - keep.length) +
                ' 段不在新范围内。将保存完整项目副本，再从当前时间线移除这些片段。',
            ))
          )
            return this.state()
          if (p !== this.project || p.revision !== rev) throw Error('项目已变化')
          const copy = structuredClone(p)
          copy.id = randomUUID()
          copy.name = p.name + ' · 换选前'
          copy.images = false
          const song = this.db.get('music', p.id)
          if (song) this.db.put('music', copy.id, song)
          s.projects.push(copy)
          p.past = []
          p.future = []
          p.edit.clips = keep
        }
        p.assets = ids
        p.players = players
        p.target = Math.max(5, Math.min(1800, Number(v.target) || 75))
        p.revision++
        break
      }
      case 'images':
        p.images = !!v
        break
      case 'music': {
        if (!installed(this.tools)) throw Error('请先安装录制组件')
        const [path] = await pick('music', ['mp3', 'm4a', 'wav', 'flac', 'ogg'])
        if (path) {
          p.audio = await music(this.ff, path)
          this.db.put('music', p.id, path)
          p.revision++
        }
        break
      }
      case 'detach':
        delete p.audio
        this.db.remove('music', p.id)
        p.revision++
        break
      case 'edit':
        if (v.rev !== p.revision || v.id !== p.id) throw Error('项目已变化，请重试')
        this.commit(v.edit, '手动修改')
        break
      case 'assemble':
        this.commit(
          {
            ...p.edit,
            clips: assemble(candidates(p, this.assets), this.assets, p.target, p.audio, p.edit.offset),
          },
          '本地编排',
        )
        break
      case 'undo':
        if (p.past.length) {
          const entry = p.past.at(-1)!
          validate(entry.edit, candidates({ ...p, players: [] }, this.assets))
          p.future.push(p.edit)
          p.edit = p.past.pop()!.edit
          p.revision++
        }
        break
      case 'redo':
        if (p.future.length) {
          const edit = p.future.pop()!
          p.past.push({ title: '重做', edit: p.edit })
          p.edit = validate(edit, candidates({ ...p, players: [] }, this.assets))
          p.revision++
        }
        break
      case 'render':
        if (!(await this.queue(v.kind, v.preset, !!v.wav))) return
        break
      case 'pause':
        this.paused = !this.paused
        this.save(this.paused ? '队列已暂停，当前任务完成后生效' : '继续队列')
        void this.pump()
        break
      case 'clearJobs': {
        const done = s.jobs.filter(
          (j) => ['完成', '失败', '取消', '中断'].includes(j.status) && (!v.id || v.id === j.id),
        )
        if (!done.length) break
        if (
          !(await this.confirm(
            '移除 ' + done.length + ' 条任务记录？',
            '保留已导出的视频、音频、Demo 和录制缓存。移除后无法从队列查看或重试这些任务。',
          ))
        )
          return
        const remove = done.filter((j) => !['等待', '运行中'].includes(j.status))
        s.jobs = s.jobs.filter((j) => !remove.includes(j))
        this.save('已移除 ' + remove.length + ' 条记录')
        for (const j of remove) this.db.remove('snapshot', j.id)
        break
      }
      case 'job': {
        const j = s.jobs.find((j) => j.id === v.id)
        if (!j) break
        if (v.op === 'show' && j.files.length) shell.showItemInFolder(j.files[0])
        if (v.op === 'cancel') {
          if (j.status === '运行中') this.abort?.abort()
          else if (j.status === '等待') j.status = '取消'
        }
        if (
          v.op === 'retry' &&
          ['取消', '失败', '中断'].includes(j.status) &&
          (await this.confirm('重试专用回放录制？', '仅录制未缓存的镜头'))
        ) {
          if (!s.jobs.includes(j)) break
          j.status = '等待'
          j.progress = 0
          void this.pump()
        }
        break
      }
      case 'reopenDraft': {
        const name = this.data.lastDraft
        if (!name) throw Error('还没有已创建的草稿')
        this.editorBusy = true
        try {
          this.save('正在打开剪映草稿「' + name + '」')
          const result = await tryOpenDraft(name)
          this.save('草稿「' + name + '」 · ' + result.message.slice(0, 180))
        } finally {
          this.editorBusy = false
        }
        break
      }
      case 'editor':
        await this.createEditor(v)
        break
      case 'test': {
        const a = profileSchema.parse(v.profile)
        const saved = s.profiles.find((x) => x.id === a.id && x.url === a.url)
        const token = saved && this.db.get<string>('vault', saved.id)
        const key = v.key || (token ? safeStorage.decryptString(Buffer.from(token, 'base64')) : '')
        const url = endpoint(a)
        if (!(await this.confirm('请求服务的模型列表？', url + ' · 只请求模型列表，不提交项目。'))) return
        const res = await fetch(url + '/models', {
          headers: key ? { Authorization: 'Bearer ' + key } : {},
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        })
        if (!res.ok) throw Error('连接失败 ' + res.status)
        const data: any = await res.json()
        return { models: data.data.map((m: any) => ({ id: String(m.id) })) }
      }
      case 'author': {
        if (this.busy || !installed(this.tools)) throw Error('请先安装组件并等待队列空闲')
        const revision = p.revision
        const c = p.edit.clips[v.index],
          h = this.assets.flatMap((a) => a.highlights).find((h) => h.id === c.ref)!
        const a = this.assets.find((a) => a.id === h.asset)!
        if (
          !(await this.confirm(
            '在 CS2 里设置摄影机？',
            '进入独立离线回放后 F5 标记机位，F6 播放或暂停，F7 切换自由镜头，F8 保存退出。至少设置两个不同时间的机位。',
          ))
        )
          break
        if (this.busy || (await gameRunning())) throw Error('请先退出已有 CS2')
        const cfg = this.db.settings
        const points = new Map()
        this.busy = true
        this.abort = new AbortController()
        try {
          const target = planCamera(JSON.parse(await readFile(a.index, 'utf8')), h, { ...c, angle: 'pov' })
          await ensureSteam(cfg.steamPath)
          await capture(
            {
              source: a.source,
              game: cfg.gamePath,
              home: join(this.root, 'movie'),
              hlae: join(this.tools, 'hlae'),
              output: join(this.root, 'camera'),
              script: join(this.scripts, 'session.js'),
              width: 1280,
              height: 720,
              rate: a.rate,
              fps: 60,
              author: true,
              clips: [target],
            },
            (m) => {
              if (m.type === 'point') {
                points.set(m.key.tick, m.key)
                this.save('已添加 ' + points.size + ' 个机位')
              }
            },
            this.abort.signal,
          )
          if (points.size < 2 || revision !== p.revision)
            throw Error('需要至少两个不同时刻的机位，且录制中不要编辑时间线')
          const edit = structuredClone(p.edit)
          edit.clips[v.index].keys = Array.from(points.values()).sort((a, b) => a.tick - b.tick)
          edit.clips[v.index].angle = 'custom'
          this.commit(edit, 'CS2 摄影机路径', p)
        } finally {
          this.busy = false
          this.abort = undefined
          void this.pump()
        }
        break
      }
      case 'seed': {
        const c = p.edit.clips[v.index],
          h = this.assets.flatMap((a) => a.highlights).find((h) => h.id === c.ref)!
        const a = this.assets.find((a) => a.id === h.asset)!
        const track = JSON.parse(await readFile(a.index, 'utf8')).tracks[h.player] as number[][]
        if (!track?.length) throw Error('选手的轨迹不可用')
        const edit = structuredClone(p.edit)
        edit.clips[v.index].angle = 'custom'
        edit.clips[v.index].keys = [c.start, c.end].map((tick) => {
          const v = track.find((v) => v[0] >= tick) || track.at(-1)!
          return { tick, x: v[1], y: v[2], z: v[3] + 76, rX: v[5], rY: v[4], rZ: 0, fov: 85 }
        })
        this.commit(edit, '初始化摄影机')
        break
      }
      case 'codex': {
        const x = await codex()
        if (typeof x !== 'string') return x
        break
      }
      case 'profile': {
        const a = profileSchema.parse(v.profile)
        if (a.protocol !== 'codex') {
          endpoint(a)
          if (!a.model) throw Error('请填写模型名称')
        }
        const old = s.profiles.find((x) => x.id === a.id)
        if (old && old.protocol !== a.protocol) throw Error('新增服务时请使用新配置')
        if (!old) a.id = randomUUID()
        if (old?.url !== a.url) this.db.remove('vault', a.id)
        if (v.key && a.protocol !== 'codex') {
          if (!safeStorage.isEncryptionAvailable()) throw Error('系统加密不可用')
          this.db.put('vault', a.id, safeStorage.encryptString(v.key).toString('base64'))
        }
        s.profiles = s.profiles
          .filter((x) => x.id !== a.id)
          .concat({ ...a, secret: !!this.db.get('vault', a.id) })
        break
      }
      case 'removeProfile':
        if (v !== 'codex') {
          s.profiles = s.profiles.filter((a) => a.id !== v)
          this.db.remove('vault', v)
        }
        break
      case 'reviewLoop': {
        const profile = s.profiles.find((a) => a.id === v.id)
        if (!profile?.vision || !p.images) throw Error('请先选择视觉模型并授权关键帧')
        if (this.paused) throw Error('请先继续录制队列')
        let range = v.range
        for (let round = 0; round < 3; round++) {
          if (this.disposed || this.project !== p || !p.images || !s.profiles.includes(profile)) break
          const rev = p.revision
          const job = await this.queue('preview', '720p30')
          if (!job) break
          while (!this.disposed && ['等待', '运行中'].includes(job.status))
            await new Promise((resolve) => setTimeout(resolve, 1200))
          if (
            job.status !== '完成' ||
            this.project !== p ||
            p.revision !== rev ||
            !p.images ||
            !s.profiles.includes(profile)
          )
            break
          if (round === 2) {
            this.save('两轮审片完成，修改后的样片已生成')
            return this.state()
          }
          const length = p.edit.clips.length
          if (!(await this.director({ ...v, range, review: true }))) break
          if (range) range = [range[0], range[1] + p.edit.clips.length - length]
        }
        break
      }
      case 'direct':
        await this.director(v)
        break
      case 'cancelAI':
        this.ai?.abort()
        break
      case 'path': {
        const c = p.edit.clips[v.index]
        if (!c) break
        if (v.save) {
          const file = await dialog.showSaveDialog({ defaultPath: 'camera.json' })
          if (file.filePath) await writeFile(file.filePath, JSON.stringify(c.keys))
        } else {
          const [file] = await pick('file', ['json'])
          if (file) {
            const edit = structuredClone(p.edit)
            edit.clips[v.index].keys = JSON.parse(await readFile(file, 'utf8'))
            edit.clips[v.index].angle = 'custom'
            this.commit(edit, '导入摄影机')
          }
        }
        break
      }
      default:
        throw Error('未知工坊操作')
    }
    this.save()
    return this.state()
  }
  async tool(name: string, args: any) {
    if (this.maintaining) throw Error('存储操作中')
    if (this.editorBusy) throw Error('剪辑软件工程处理中')
    const p = this.project,
      list = candidates(p, this.assets),
      rev = p.revision
    const full = candidates({ ...p, players: [] }, this.assets)
    const roster = [...new Set(full.map((h) => h.player))]
    if (name === 'get_players')
      return roster.map((id, index) => ({
        index,
        highlights: full.filter((h) => h.player === id && h.score >= 70).length,
        selected: p.players.includes(id),
      }))
    if (name === 'preview_frames') {
      const j = this.data.jobs.find(
        (j) => j.project === p.id && j.status === '完成' && ['preview', 'film'].includes(j.kind),
      )
      if (
        !p.images ||
        !j ||
        this.db.get<{ p: EditProject }>('snapshot', j.id)?.p.revision !== rev ||
        !(await this.confirm(
          '允许 MCP 获取项目分镜图？',
          '当前项目将向外部客户端提供一张裁切后的分镜图，可能含游戏昵称。',
        ))
      )
        throw Error('未授权')
      const frame = await storyboard(join(this.tools, 'ff'), j.files[0])
      if (!p.images || this.project !== p || p.revision !== rev) throw Error('项目已变化')
      return frame
    }
    if (name === 'list_demos')
      return this.assets.map((a, i) => ({
        i,
        map: a.map,
        rounds: a.rounds.length,
        highlights: a.highlights.length,
      }))
    if (name === 'matches')
      return this.db.recent.map((m) => ({
        id: m.id,
        event: m.event.name,
        teams: [m.team1.name, m.team2.name],
      }))
    if (name === 'get_highlights') return JSON.parse(context(p, this.assets, list.slice(0, 150), ''))
    if (name === 'inspect_export') {
      const j = this.data.jobs.find((j) => j.status === '完成' && j.id === args.job)
      const file = j?.files[args.file]
      if (!j || !file || extname(file).toLowerCase() !== '.mp4') throw Error('无效输出')
      return inspectExport(join(this.tools, 'ff'), file)
    }
    if (name === 'get_jobs')
      return this.data.jobs.map((j) => ({
        id: j.id,
        count: j.files.length,
        status: j.status,
        progress: j.progress,
        kind: j.kind,
      }))
    if (name === 'render') {
      const before = this.data.jobs[0]?.id
      await this.queue(args.kind, args.kind === 'preview' ? '720p30' : '1440p60')
      return { queued: before !== this.data.jobs[0]?.id }
    }
    if (!(await this.confirm('允许 MCP 修改当前项目？', name + ' · ' + p.name))) throw Error('未批准')
    if (this.project !== p || p.revision !== rev) throw Error('项目已变化')
    if (name === 'select_players') {
      const players = args.players.map((n: number) => roster[n])
      if (players.some((x: string) => !x)) throw Error('选手不存在')
      await this.call('select', { assets: p.assets, players, target: args.target ?? p.target })
      return { selected: players.length }
    }
    if (name === 'save_version') {
      await this.call('branch', args.name)
      return { saved: true }
    }
    if (name === 'mix_audio') {
      this.commit({ ...p.edit, music: args.music, game: args.game, offset: args.offset }, 'MCP 混音')
      return { changed: true }
    }
    if (name === 'create_project') {
      await this.call('new', args.name)
      return { created: true }
    }
    if (name === 'add_demo') {
      const a = this.assets[args.index]
      if (!a) throw Error('录像不存在')
      p.assets = [...new Set([...p.assets, a.id])]
      p.revision++
      this.save()
      return { added: true }
    }
    if (name === 'assemble') {
      await this.call('assemble')
      return { clips: p.edit.clips.length }
    }
    if (name === 'edit_timeline') {
      const pool = list.slice(0, 150)
      this.commit(
        {
          ...p.edit,
          clips: args.cuts.map((x: any) => {
            const h = pool[x.index]
            if (!h) throw Error('片段不存在')
            return {
              ...makeClip(h),
              start: x.start ?? h.start,
              end: x.end ?? h.end,
              speed: x.speed ?? 1,
              angle: x.angle ?? 'pov',
              keys: x.keys ?? [],
            }
          }),
        },
        'MCP 修改',
      )
      return { clips: p.edit.clips.length }
    }
    throw Error('工具不可用')
  }
}

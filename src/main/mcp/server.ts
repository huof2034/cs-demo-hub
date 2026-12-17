import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { request } from './bridge'
import { angles } from '../../shared/studio'
const server = new McpServer({ name: 'cs-demo-hub', version: '2.0.0' })
const tools: Record<string, [string, z.ZodRawShape]> = {
  list_demos: ['列出已分析的本地录像（不含路径）', {}],
  matches: ['最近比赛、赛事及队伍', {}],
  get_players: ['当前项目的匿名选手编号及精选片段数量', {}],
  select_players: [
    '使用 get_players 的编号，空数组表示全场',
    {
      players: z.array(z.number().int().nonnegative()).max(100),
      target: z.number().min(5).max(1800).optional(),
    },
  ],
  save_version: ['将当前时间线另存为项目并切换到副本', { name: z.string().min(1).max(80) }],
  mix_audio: [
    '调整原声、已导入音乐的音量与起点（秒）',
    { game: z.number().min(0).max(2), music: z.number().min(0).max(2), offset: z.number().min(0).max(1800) },
  ],
  preview_frames: ['请求用户授权后提取当前样片分镜图', {}],
  inspect_export: [
    '检查已完成任务中的 MP4 视频和音频，逐帧解码，不传输文件',
    { job: z.string().min(1).max(80), file: z.number().int().nonnegative().default(0) },
  ],
  get_jobs: ['获取录制状态', {}],
  get_highlights: ['读取当前项目选手代号、片段、相对秒数和分镜', {}],
  create_project: ['新建项目', { name: z.string().max(80) }],
  add_demo: ['从 list_demos 返回的序号加入当前项目', { index: z.number().int().nonnegative() }],
  assemble: ['按本地评分编排当前项目', {}],
  edit_timeline: [
    '替换时间线。index 为 get_highlights 中的 i，起止点可选，单位绝对 tick',
    {
      cuts: z
        .array(
          z.object({
            index: z.number().int(),
            start: z.number().optional(),
            end: z.number().optional(),
            speed: z.number().optional(),
            angle: z.enum(angles).optional(),
            keys: z.array(z.record(z.string(), z.number())).optional(),
          }),
        )
        .max(60),
    },
  ],
  render: ['请求用户批准录制与导出', { kind: z.enum(['preview', 'film', 'raw', 'angles']) }],
}
for (const [name, [description, inputSchema]] of Object.entries(tools))
  server.registerTool(name, { description, inputSchema }, async (args) => {
    const result = await request(name, args)
    if (name === 'preview_frames')
      return {
        content: [{ type: 'image' as const, mimeType: 'image/jpeg', data: JSON.parse(result).split(',')[1] }],
      }
    return { content: [{ type: 'text' as const, text: result }] }
  })
void server.connect(new StdioServerTransport())

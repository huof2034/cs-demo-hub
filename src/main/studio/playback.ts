import { open } from 'node:fs/promises'

// Some Perfect World SourceTV streams freeze the observer camera with client
// prediction while ticks, weapon animations and sound continue normally.
// Match the server signature even after extraction/renaming. The archive name
// is a fallback for older imports where the header is not available.
export function serverPlayback(header: Buffer, name: string): boolean {
  const archive = /^92\d{17}_\d+\.((dem\.)?(zip|gz|bz2|zst|rar|7z)|dem)$/i.test(name)
  if (header.length < 16) return archive
  if (header.toString('ascii', 0, 7) !== 'PBDEMS2') return false
  const text = header.subarray(16, 512).toString('utf8')
  if (!text.includes('SourceTV Demo')) return false
  if (/\/data\/cs2-linux-server\/cs2\/game\/csgo|perfect[ _-]*world|完美世界/i.test(text)) return true
  if (/\/data\/cs2\/game\/csgo|\/srcds\/srv\/game\/csgo/i.test(text)) return false
  return archive
}

export async function useServerPlayback(asset: { source: string; name: string }) {
  const handle = await open(asset.source, 'r').catch(() => undefined)
  if (!handle) return serverPlayback(Buffer.alloc(0), asset.name)
  try {
    const data = Buffer.alloc(512)
    const { bytesRead } = await handle.read(data, 0, data.length, 0)
    return serverPlayback(data.subarray(0, bytesRead), asset.name)
  } finally {
    await handle.close()
  }
}

// Do not mistake holding an angle for a frozen view. Only reject a stationary
// camera when the actual player moved considerably in the middle of the shot.
export function expectsTravel(track: number[][], start: number, end: number, rate: number) {
  let anchor: number[] | undefined
  for (const pos of track) {
    if (pos[0] < start + rate * 0.25) continue
    if (pos[0] > end - rate * 0.25) break
    anchor ??= pos
    if (Math.hypot(pos[1] - anchor[1], pos[2] - anchor[2]) >= 80) return true
  }
  return false
}

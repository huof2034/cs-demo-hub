// Small RAR 4 "store" fixture assembled from our own synthetic CS2-header bytes.
function crc32(data: Buffer): number { let crc = 0xffffffff; for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0) } return (crc ^ 0xffffffff) >>> 0 }
function header(body: Buffer): Buffer { const crc = Buffer.alloc(2); crc.writeUInt16LE(crc32(body) & 0xffff); return Buffer.concat([crc, body]) }
export function rarFixture(name: string, data: Buffer): Buffer {
  const filename = Buffer.from(name, 'utf8')
  const main = Buffer.alloc(11); main[0] = 0x73; main.writeUInt16LE(13, 3)
  const file = Buffer.alloc(30 + filename.length); file[0] = 0x74; file.writeUInt16LE(0x8000, 1); file.writeUInt16LE(file.length + 2, 3); file.writeUInt32LE(data.length, 5); file.writeUInt32LE(data.length, 9); file[13] = 2; file.writeUInt32LE(crc32(data), 14); file[22] = 20; file[23] = 0x30; file.writeUInt16LE(filename.length, 24); file.writeUInt32LE(0x20, 26); filename.copy(file, 30)
  const end = Buffer.from([0x7b, 0, 0, 7, 0])
  return Buffer.concat([Buffer.from('526172211a0700', 'hex'), header(main), header(file), data, header(end)])
}

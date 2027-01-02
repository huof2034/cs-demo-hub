// One 1920x1080 design grid for the transparent live window and libass.
export const caps = [
  ['M1', 0, 0, 76, 34, 18],
  ['M2', 82, 0, 76, 34, 18],
  ['E', 10, 44, 37, 32, 16],
  ['W', 54, 40, 50, 40, 24],
  ['R', 111, 44, 37, 32, 16],
  ['A', 0, 86, 50, 40, 24],
  ['S', 54, 86, 50, 40, 24],
  ['D', 108, 86, 50, 40, 24],
  ['SHIFT', 0, 132, 51, 29, 13],
  ['CTRL', 55, 132, 43, 29, 13],
  ['SPACE', 102, 132, 56, 29, 13],
] as const
type Segment = { x: number; y: number; u: number; v: number; age: number }
export type Stroke = { lines: Segment[]; arrow?: { dx: number; dy: number; age: number } }
export type Hud = { pressed?: string[]; stroke: Stroke }
type Shape = { path: string; color: string; opacity: number }
type Label = { x: number; y: number; size: number; text: string; active: boolean }
const accent = 'FFC277'
export const size = [338, 161] as const
export function draw(hud: Hud) {
  const shapes: Shape[] = [],
    labels: Label[] = []
  function add(path: string, color: string, opacity = 1) {
    shapes.push({ path, color, opacity })
  }
  function rect(x: number, y: number, w: number, h: number, r: number, color: string, alpha = 1) {
    const b = x + w,
      d = y + h
    add(
      'M ' +
        (x + r) +
        ' ' +
        y +
        ' L ' +
        (b - r) +
        ' ' +
        y +
        ' C ' +
        b +
        ' ' +
        y +
        ' ' +
        b +
        ' ' +
        y +
        ' ' +
        b +
        ' ' +
        (y + r) +
        ' L ' +
        b +
        ' ' +
        (d - r) +
        ' C ' +
        b +
        ' ' +
        d +
        ' ' +
        b +
        ' ' +
        d +
        ' ' +
        (b - r) +
        ' ' +
        d +
        ' L ' +
        (x + r) +
        ' ' +
        d +
        ' C ' +
        x +
        ' ' +
        d +
        ' ' +
        x +
        ' ' +
        d +
        ' ' +
        x +
        ' ' +
        (d - r) +
        ' L ' +
        x +
        ' ' +
        (y + r) +
        ' C ' +
        x +
        ' ' +
        y +
        ' ' +
        x +
        ' ' +
        y +
        ' ' +
        (x + r) +
        ' ' +
        y,
      color,
      alpha,
    )
  }
  const line = (x: number, y: number, u: number, v: number, width: number, color: string, alpha: number) => {
    const radius = width / (2 * Math.max(0.01, Math.hypot(u - x, v - y)))
    const a = (v - y) * radius,
      b = (x - u) * radius
    const xy = (x: number, y: number) => Math.round(x) + ' ' + Math.round(y)
    add(
      'M ' +
        xy(x + a, y + b) +
        ' L ' +
        xy(u + a, v + b) +
        ' ' +
        xy(u - a, v - b) +
        ' ' +
        xy(x - a, y - b) +
        ' ' +
        xy(x + a, y + b),
      color,
      alpha,
    )
  }
  if (hud.pressed)
    for (const [label, x, y, w, h, s] of caps) {
      const active = hud.pressed.includes(label)
      // One translucent layer: two overlapping fills compound their opacity.
      rect(x, y, w, h, 7, active ? accent : '090E17', active ? 0.95 : 0.2)
      line(x + 6, y + 1, x + w - 6, y + 1, 1, 'FFFFFF', active ? 0.72 : 0.22)
      labels.push({ text: label, x: x + w / 2, y: y + h / 2, size: s, active })
    }
  const left = 177,
    cx = 257,
    cy = 80
  if (hud.stroke.lines.length || hud.stroke.arrow || hud.pressed) {
    rect(left, 0, 161, 161, 12, '090E17', 0.2)
    for (const s of [-1, 1]) {
      line(cx + 6 * s, cy, cx + 68 * s, cy, 1, 'DBE5F4', 0.24)
      line(cx, cy + 6 * s, cx, cy + 68 * s, 1, 'DBE5F4', 0.24)
    }
    rect(cx - 2, cy - 2, 4, 4, 2, 'DFE8F2', 0.6)
    const ink = '09101B'
    // Draw the entire outline first so adjacent segments meet without seams.
    for (const { x, y, u, v, age } of hud.stroke.lines) {
      line(cx + x, cy + y, cx + u, cy + v, 4 + 2 * age, ink, age * 0.75)
    }
    for (const { x, y, u, v, age } of hud.stroke.lines) {
      line(cx + x, cy + y, cx + u, cy + v, 2 + 2 * age, accent, age * 0.95)
    }
    const tip = hud.stroke.lines.at(-1)
    if (tip) {
      rect(cx + Math.round(tip.u) - 4, cy + Math.round(tip.v) - 4, 8, 8, 4, ink, tip.age * 0.8)
      rect(cx + Math.round(tip.u) - 3, cy + Math.round(tip.v) - 3, 6, 6, 3, 'FFFFFF', tip.age)
    }
    if (hud.stroke.arrow) {
      const { dx, dy, age } = hud.stroke.arrow
      const x = cx + dx * 64,
        y = cy + dy * 64
      line(cx + dx * 43, cy + dy * 43, x, y, 5, ink, age * 0.75)
      for (const k of [-1, 1])
        line(x - 8 * dx + 7 * k * dy, y - 8 * dy + 7 * k * dx, x, y, 5, ink, age * 0.75)
      line(cx + dx * 43, cy + dy * 43, x, y, 3, 'FFFFFF', age)
      for (const k of [-1, 1]) line(x - 8 * dx + 7 * k * dy, y - 8 * dy + 7 * k * dx, x, y, 3, 'FFFFFF', age)
    }
  }
  return { shapes, labels }
}
export function svg(hud: Hud) {
  const { shapes, labels } = draw(hud)
  return (
    '<svg viewBox="0 0 ' +
    size.join(' ') +
    '" xmlns="http://www.w3.org/2000/svg">' +
    shapes
      .map((s) => '<path d="' + s.path + '" fill="#' + s.color + '" opacity="' + s.opacity + '"/>')
      .join('') +
    labels
      .map(
        (l) =>
          '<text x="' +
          l.x +
          '" y="' +
          (l.y + l.size * 0.34) +
          '" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="' +
          l.size +
          '" ' +
          (l.active
            ? ''
            : 'paint-order="stroke" stroke="#09101B" stroke-opacity=".85" stroke-width="2.5" stroke-linejoin="round" ') +
          'fill="' +
          (l.active ? '#141820' : '#F4F6F9') +
          '">' +
          l.text +
          '</text>',
      )
      .join('') +
    '</svg>'
  )
}
export function assParts(hud: Hud) {
  const { shapes, labels } = draw(hud)
  const output: string[] = []
  const x = 46,
    y = 694
  for (const s of shapes) {
    const color = s.color.slice(4) + s.color.slice(2, 4) + s.color.slice(0, 2)
    const alpha = Math.round((1 - s.opacity) * 255)
      .toString(16)
      .padStart(2, '0')
    const path = s.path.replaceAll('M', 'm').replaceAll('L', 'l').replaceAll('C', 'b')
    output.push('{\\an7\\pos(' + x + ',' + y + ')\\1c&H' + color + '&\\1a&H' + alpha + '&\\p1}' + path)
  }
  for (const l of labels)
    output.push(
      '{\\an5\\pos(' +
        (x + l.x) +
        ',' +
        (y + l.y - 1) +
        ')\\1c&H' +
        (l.active ? '201814' : 'F9F6F4') +
        '&\\fs' +
        Math.round(l.size * 1.13) +
        (l.active ? '' : '\\bord1.25\\3c&H1B1009&\\3a&H26&') +
        '}' +
        l.text,
    )
  return output
}

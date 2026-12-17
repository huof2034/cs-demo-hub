import { useLayoutEffect, useMemo } from 'react'
// Encode the normal of a rounded lens into the red and green channels.
// Only the backdrop is displaced. Text and logos remain pixel aligned.
function normals() {
  const c = document.createElement('canvas')
  const w = (c.width = 320),
    h = (c.height = 84),
    ctx = c.getContext('2d')!,
    pixels = ctx.createImageData(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x - w / 2,
        dy = y - h / 2
      const nx = Math.sign(dx) * Math.max(0, Math.abs(dx) - w / 2 + h / 2)
      const d = Math.hypot(nx, dy) || 1,
        u = Math.min(1, Math.max(0, (h / 2 - d) / 19))
      const gain = ((1 - u) ** 2 * 125) / d,
        i = (y * w + x) * 4
      pixels.data.set([128 - nx * gain, 128 - dy * gain, 128, 255], i)
    }
  ctx.putImageData(pixels, 0, 0)
  return c.toDataURL()
}
export function Glass({ page }: { page: string }) {
  const lens = useMemo(normals, [])
  useLayoutEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0,
      shine = 0
    const positions = new Map<Element, DOMRect>()
    function align() {
      for (const bar of document.querySelectorAll<HTMLElement>('.sidebar nav,.hsnav,.segmented')) {
        let slider = bar.querySelector<HTMLElement>(':scope > .glass-thumb')
        const button = bar.querySelector<HTMLElement>(':scope > button:is(.active,.selected)')
        if (!button) {
          slider?.remove()
          positions.delete(bar)
          continue
        }
        if (!slider) {
          slider = document.createElement('span')
          slider.className = 'glass-thumb'
          slider.ariaHidden = 'true'
          bar.prepend(slider)
        }
        const rect = new DOMRect(button.offsetLeft, button.offsetTop, button.offsetWidth, button.offsetHeight)
        const prev = positions.get(bar)
        if (
          prev &&
          prev.x === rect.x &&
          prev.y === rect.y &&
          prev.width === rect.width &&
          prev.height === rect.height
        )
          continue
        positions.set(bar, rect)
        Object.assign(slider.style, {
          width: rect.width + 'px',
          height: rect.height + 'px',
          transform: 'translate3d(' + rect.x + 'px,' + rect.y + 'px,0)',
        })
        if (prev && !motion.matches) {
          const dx = prev.x - rect.x,
            dy = prev.y - rect.y
          slider.getAnimations().forEach((a) => a.cancel())
          slider.animate(
            [
              {
                transform:
                  'translate(' + prev.x + 'px,' + prev.y + 'px) scaleX(' + prev.width / rect.width + ')',
              },
              {
                transform:
                  'translate(' +
                  (rect.x + dx * 0.4) +
                  'px,' +
                  (rect.y + dy * 0.4) +
                  'px) scale(' +
                  (dy ? 0.94 : 1.17) +
                  ',' +
                  (dy ? 1.24 : 0.94) +
                  ')',
                offset: 0.34,
              },
              {
                transform:
                  'translate(' +
                  (rect.x - dx * 0.035) +
                  'px,' +
                  (rect.y - dy * 0.035) +
                  'px) scale(1.025,.965)',
                offset: 0.72,
              },
              { transform: slider.style.transform },
            ],
            { duration: 415, easing: 'cubic-bezier(.28,.64,.31,1)' },
          )
        }
      }
      for (const b of positions.keys()) if (!b.isConnected) positions.delete(b)
    }
    const queue = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(align)
    }
    const observer = new MutationObserver(queue)
    observer.observe(document.getElementById('root')!, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    })
    const move = (e: PointerEvent) => {
      if (motion.matches) return
      const t = (e.target as Element).closest<HTMLElement>(
        '.lens,.sidebar,.cut-sheet,.modal,.hsnav,.segmented,.button,.match-card,.event-card',
      )
      if (!t) return
      cancelAnimationFrame(shine)
      shine = requestAnimationFrame(() => {
        const r = t.getBoundingClientRect()
        t.style.setProperty('--px', e.clientX - r.x + 'px')
        t.style.setProperty('--py', e.clientY - r.y + 'px')
      })
    }
    align()
    window.addEventListener('resize', queue)
    window.addEventListener('pointermove', move, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', queue)
      window.removeEventListener('pointermove', move)
      cancelAnimationFrame(frame)
      cancelAnimationFrame(shine)
    }
  }, [])
  return (
    <>
      <div className="glass-canvas" aria-hidden="true" data-page={page}>
        <i />
        <i />
        <i />
      </div>
      <svg height="0" width="0" aria-hidden="true" style={{ position: 'absolute' }}>
        <defs>
          <filter id="fluid" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feImage href={lens} preserveAspectRatio="none" width="100%" height="100%" result="map" />
            <feDisplacementMap
              in="SourceGraphic"
              in2="map"
              scale="16"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
    </>
  )
}

package main

import "math"

type reflection struct {
	u, v, weight, water float64
}
type cameraFrame struct {
	x, y, sp, cp, sy, cy, sr, cr, f float64
}

func cameraFor(p []float64) (cameraFrame, bool) {
	if len(p) != 7 || p[6] < 8 || p[6] > 165 {
		return cameraFrame{}, false
	}
	rad := math.Pi / 180
	sp, cp := math.Sincos(p[3] * rad)
	sy, cy := math.Sincos(p[4] * rad)
	sr, cr := math.Sincos(p[5] * rad)
	return cameraFrame{p[0], p[1], sp, cp, sy, cy, sr, cr, 120 / math.Tan(p[6]*rad/2)}, true
}
func smooth(a, b, x float64) float64 {
	v := clamp01((x - a) / (b - a))
	return v * v * (3 - 2*v)
}
func valueNoise(x, y float64) float64 {
	ix, iy := math.Floor(x), math.Floor(y)
	u, v := smooth(0, 1, x-ix), smooth(0, 1, y-iy)
	hash := func(a, b float64) float64 {
		n := uint32(int32(a))*1597334677 ^ uint32(int32(b))*3812015801
		n = (n ^ (n >> 16)) * 2246822519
		return float64(n^(n>>13)) / 4294967295
	}
	return ((1-u)*hash(ix, iy)+u*hash(ix+1, iy))*(1-v) + ((1-u)*hash(ix, iy+1)+u*hash(ix+1, iy+1))*v
}

// The depth stream uses pyramidal linear distance along the optical axis.
// Trace the mirror ray in the depth buffer; reject off-screen and occluded
// samples instead of substituting a vertically flipped pixel from the HUD.
func trace(d []float64, x, y, z, down float64, cam cameraFrame) (float64, float64, float64) {
	nx, ny, nz := cam.sr*cam.cp, cam.cr*cam.cp, cam.sp
	vx, vy, vz := x-160-2*cam.f*nx*down, y-90-2*cam.f*ny*down, 1-2*nz*down
	dx, dy := vx-(x-160)*vz, vy-(y-90)*vz
	length := math.Hypot(dx, dy)
	if length < 3 {
		return 0, 0, 0
	}
	dx /= length
	dy /= length
	// Reciprocal depth is linear in projected ray travel.
	prev := 0.
	for s := 1.7; s < 165; s += min(4., 1+s*.045) {
		px, py := x+dx*s, y+dy*s
		inv := 1 - s*vz/length
		if vz > 0 && inv < z/3250 {
			// Do not skip the last few pixels where distant walls and the sky meet.
			s = (1 - z/3250) * length / vz
			inv = z / 3250
			px, py = x+dx*s, y+dy*s
		}
		if px < 2 || px >= 318 || py < 2 || py >= 178 || inv <= 0 {
			return 0, 0, 0
		}
		scene := d[int(py)*320+int(px)]
		if scene < 22 {
			return 0, 0, 0
		}
		if scene*inv <= z || inv <= z/3250 {
			if scene < z*.91 {
				return 0, 0, 0
			}
			lo, hi := prev, s
			for k := 0; k < 6; k++ {
				mid := (lo + hi) * .5
				if d[int(y+dy*mid)*320+int(x+dx*mid)]*(1-mid*vz/length) < z {
					hi = mid
				} else {
					lo = mid
				}
			}
			px = x + dx*hi
			py = y + dy*hi
			hit := d[int(py)*320+int(px)]
			ratio := hit * (1 - hi*vz/length) / z
			if hit < 22 || hit < z*.91 {
				return 0, 0, 0
			}
			edge := min(px, 320-px, py, 180-py)
			confidence := smooth(.77, .985, ratio) * smooth(1, 12, edge) * smooth(.5, 4, hi)
			return px, py, confidence
		}
		prev = s
	}
	return 0, 0, 0
}
func puddles(c fxSettings, num int, depth []float64, world []byte, m []fxPixel) {
	if num >= len(c.Poses) || len(world) == 0 {
		return
	}
	cam, ok := cameraFor(c.Poses[num])
	if !ok {
		return
	}
	// FFmpeg range conversion puts the zero-distance plane around 4788.
	for i, v := range depth {
		depth[i] = max(0., v-(4788.-4104.)/18.7)
	}
	for iy := 3; iy < 177; iy++ {
		for ix := 3; ix < 317; ix++ {
			base := iy*1280 + ix*2
			if m[base].ground+m[base+1].ground+m[base+640].ground+m[base+641].ground == 0 {
				continue
			}
			q := iy*320 + ix
			z := depth[q]
			x, y := float64(ix)+.5, float64(iy)+.5
			a, b := (x-160)/cam.f, (y-90)/cam.f
			down := cam.sp + cam.cp*(cam.sr*a+cam.cr*b)
			if z < 26 || down < .022 || z*down < 8 {
				continue
			}
			slope := (depth[q-640] - depth[q+640]) * cam.f * down / (4 * z)
			planar := 1 - smooth(.17, .48, math.Abs(slope-cam.cr*cam.cp))
			if planar < .01 {
				continue
			}
			forward := z * (cam.cp - cam.sp*(cam.sr*a+cam.cr*b))
			side := z * (cam.cr*a - cam.sr*b)
			wx, wy := cam.x+cam.cy*forward+cam.sy*side, cam.y+cam.sy*forward-cam.cy*side
			grain := valueNoise(wx*.19, wy*.19)
			noise := .57*valueNoise(wx/64, wy/52) + .29*valueNoise(wx/19, wy/23) + .14*grain
			pool := smooth(.41, .69, noise+.0016*(c.Coverage-65))
			rx, ry, confidence := trace(depth, x, y, z, down, cam)
			cosine := clamp01(down / math.Sqrt(1+a*a+b*b))
			// A continuous thin film with slightly stronger pools. Vary the
			// specular contribution, not the position of the architecture.
			strength := (.77 + .23*pool) * (1 - .27*cosine) * planar * confidence
			if strength > 0 {
				// Reject near-field silhouettes including the bilinear footprint.
				sx, sy := int(rx), int(ry)
				for j := -1; j <= 1; j++ {
					for k := -1; k <= 1; k++ {
						if depth[(sy+j)*320+sx+k] < 22 {
							strength = 0
						}
					}
				}
			}
			// Fade to the native material before reaching the image border.
			strength *= smooth(3, 10, min(x, 320-x, 180-y))
			m[base].wet = reflection{u: rx * strength, v: ry * strength, weight: strength, water: pool * planar}
		}
	}
	// Feather only confidence along depth discontinuities. A spare subpixel
	// holds the original weight so the result is independent of scan order.
	for iy := 3; iy < 177; iy++ {
		for ix := 3; ix < 317; ix++ {
			i := iy*1280 + ix*2
			m[i+1].wet.weight = m[i].wet.weight
		}
	}
	for iy := 3; iy < 177; iy++ {
		for ix := 3; ix < 317; ix++ {
			i := iy*1280 + ix*2
			r := &m[i].wet
			if r.weight == 0 {
				continue
			}
			sum := m[i-1].wet.weight + m[i+3].wet.weight + m[i-1279].wet.weight + m[i+1281].wet.weight
			mask := .35 + .65*clamp01(sum/(4*r.weight))
			r.u *= mask
			r.v *= mask
			r.weight *= mask
		}
	}
}

// Store projected coordinates instead of blurring the reflected colours.
// Interpolate at output resolution, dropping missing samples at the edge.
func mixWet(a, b reflection, t float64) reflection {
	// Do not sweep the UV across unrelated surfaces, especially a weapon
	// silhouette between a nearby object and a distant wall.
	if a.weight > 0 && b.weight > 0 {
		limit := 4 * a.weight * b.weight
		if math.Abs(a.u*b.weight-b.u*a.weight) > limit || math.Abs(a.v*b.weight-b.v*a.weight) > limit {
			if t < .5 {
				b = reflection{}
			} else {
				a = reflection{}
			}
		}
	}
	return reflection{
		u: a.u + (b.u-a.u)*t, v: a.v + (b.v-a.v)*t,
		weight: a.weight + (b.weight-a.weight)*t, water: a.water + (b.water-a.water)*t,
	}
}
func filterWet(m []fxPixel, x, y, w, h int) reflection {
	u := (float64(x)+.5)*320/float64(w) - .5
	v := (float64(y)+.5)*180/float64(h) - .5
	i := int(v)*1280 + 2*int(u)
	a, b := u-float64(int(u)), v-float64(int(v))
	return mixWet(mixWet(m[i].wet, m[i+2].wet, a), mixWet(m[i+1280].wet, m[i+1282].wet, a), b)
}
func sampleWorld(rgb []byte, hit reflection) (color [3]float64) {
	if hit.weight <= .001 || len(rgb) < 640*360*3 {
		return
	}
	u := min(638.99, max(0., 2*hit.u/hit.weight-.5))
	v := min(358.99, max(0., 2*hit.v/hit.weight-.5))
	i := (int(v)*640 + int(u)) * 3
	a, b := u-math.Floor(u), v-math.Floor(v)
	for k := range color {
		j := i + k
		top := float64(rgb[j])*(1-a) + float64(rgb[j+3])*a
		bottom := float64(rgb[j+1920])*(1-a) + float64(rgb[j+1923])*a
		color[k] = top + (bottom-top)*b
	}
	return
}
func wetPixel(val, tint float64, wet reflection, sample float64, floor, k int, reflect float64) float64 {
	base := val * (.94 - .06*wet.water)
	if floor == 3 {
		base = base*.72 + float64(65+k*11)
	}
	spec := sample * tint
	if floor == 5 && k != 1 {
		spec *= 1.32
	}
	// Bound the contribution even at 100% so paving detail survives.
	t := clamp01(reflect * .01)
	blend := .84 * wet.weight * t * (2 - t)
	return base + (spec-base)*blend
}

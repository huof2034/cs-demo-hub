package main

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"sync"
)

type fxSettings struct {
	Poses                                                                [][]float64
	W, H, FPS, Climate, Floor                                            int
	Blur                                                                 string
	Shutter, Speed, Light, Warmth, Density, Wind, Coverage, Reflect, Fog float64
	World, Depth                                                         string
	Camera, HUD                                                          bool
}

func absDiff(a, b byte) int     { return max(int(a)-int(b), int(b)-int(a)) }
func clip8(f float64) byte      { return byte(min(255., max(0., f+.5))) }
func clamp01(f float64) float64 { return min(1., max(0., f)) }

type fxPixel struct {
	wet               reflection
	protect           float64
	keep              bool
	fog, ground, rain float64
}

// The auxiliary float depth stream is biased before FFmpeg's limited-range
// conversion. Reconstruct view-space distance in Source units.
func matte(z []byte, world, frame []byte, c fxSettings, num int, m []fxPixel) float64 {
	var d [320 * 180]float64
	if len(z) > 0 {
		for i := range d {
			d[i] = max(0., (float64(binary.LittleEndian.Uint16(z[i*2:]))-4104)/18.7)
		}
	}
	var outside float64
	for i := 0; i < 320*70; i += 3 {
		if d[i] > 3000 {
			outside += 0.003
		}
	}
	outside = clamp01(outside)
	snow := c.Climate == 3
	for i := range m {
		x, y := i%640, i/640
		q := (y/2)*320 + x/2
		r := d[q]
		v := fxPixel{}
		if c.HUD && len(world) > 0 {
			l := x * c.W / 640
			r := (x+1)*c.W/640 - 1
			t := y * c.H / 360
			b := (y+1)*c.H/360 - 1
			diff := 0
			for k := 0; k < 3; k++ {
				v := (int(frame[(t*c.W+l)*3+k]) + int(frame[(t*c.W+r)*3+k]) + int(frame[(b*c.W+l)*3+k]) + int(frame[(b*c.W+r)*3+k])) / 4
				diff += absDiff(byte(v), world[3*i+k])
			}
			v.protect = clamp01(float64(diff-65) / 145)
			v.keep = v.protect >= 1
		}
		if !v.keep && r > 0 {
			v.fog = clamp01(r/850) * c.Fog / 100
			// A visible horizontal surface has decreasing view depth with screen y
			// and locally consistent slopes on either side. Exclude silhouettes.
			if c.Floor > 0 && y > 184 && y < 354 && x > 6 && x < 634 && r > 58 && r < 1300 {
				a, b := d[q-640]-r, r-d[q+640]
				lateral := math.Abs(d[q+2] - d[q-2])
				if a > 0 && b > 0 && lateral < r*.035 && math.Abs(a-b) < .28*(a+b)+.5 && a+b < r*.45 {
					v.ground = c.Coverage * .01 * clamp01((a+b)/r*18) * clamp01((r-58)/28)
				}
			}
		}
		m[i] = v
	}
	// Feather within the detected surface and keep its edges inside the matte.
	if c.Floor > 0 {
		soft := make([]float64, len(m))
		for y := 4; y < 356; y++ {
			for x := 4; x < 636; x++ {
				i := y*640 + x
				if m[i].ground == 0 {
					continue
				}
				sum := 0.
				for dy := -4; dy <= 4; dy += 2 {
					for dx := -4; dx <= 4; dx += 2 {
						sum += m[i+dy*640+dx].ground
					}
				}
				soft[i] = min(m[i].ground, sum/25) * clamp01(sum/14)
			}
		}
		for i := range m {
			m[i].ground = soft[i]
		}
	}
	if c.Floor == 1 || c.Floor == 3 || c.Floor == 5 {
		puddles(c, num, d[:], world, m)
	}
	if outside > 0 && c.Density > 0 {
		for k := 0; k < int(c.Density*11); k++ {
			t := float64(num) / float64(c.FPS)
			speed := 330. + float64(k*71%250)
			length := 9 + k%9
			if snow {
				speed *= .18
				length = 2
			}
			if c.Climate == 7 {
				speed *= .15
				length = 1
			}
			u := int(10000 + float64((k*22337)%640) + t*c.Wind*2)
			v := int(float64((k*1379)%375)+speed*t)%375 - 15
			for j := 0; j < length; j++ {
				x, y := (u+int(float64(j)*c.Wind*.003))%640, v+j
				if y < 0 || y >= 360 || x < 0 {
					continue
				}
				p := y*640 + x
				if d[(y/2)*320+x/2] < 100+float64(k%180) {
					continue
				}
				m[p].rain = outside * (.045 + float64(k%9)*.011)
				if snow {
					m[p].rain *= 3
				}
			}
		}
	}
	return outside
}
func processFX(file string) error {
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	var c fxSettings
	if err = json.Unmarshal(b, &c); err != nil {
		return err
	}
	if c.W < 640 || c.H < 360 || c.W > 4096 || c.H > 2160 || c.FPS <= 0 {
		return fmt.Errorf("invalid dimensions")
	}
	var z, world []byte
	var depth, clean *os.File
	if c.Depth != "" {
		depth, err = os.Open(c.Depth)
		if err != nil {
			return err
		}
		defer depth.Close()
		z = make([]byte, 320*180*2)
	}
	if c.World != "" {
		clean, err = os.Open(c.World)
		if err != nil {
			return err
		}
		defer clean.Close()
		world = make([]byte, 640*360*3)
	}
	m := make([]fxPixel, 640*360)
	frame := make([]byte, c.W*c.H*3)
	prev := make([]byte, len(frame))
	out := make([]byte, len(frame))
	tint := [9][3]float64{{1, 1, 1}, {.83, .98, 1.17}, {.93, .99, 1.1}, {.96, 1, 1.07}, {1.08, .98, .9}, {.75, .93, 1.22}, {.98, 1, 1.02}, {1.04, .97, .87}, {1.04, .82, 1.23}}[c.Climate]
	for i := range tint {
		tint[i] = (tint[i] + float64(1-i)*c.Warmth*.002) * c.Light * .01
	}
	fog := [3]float64{154 * tint[0], 169 * tint[1], 186 * tint[2]}
	for n := 0; ; n++ {
		if _, err = io.ReadFull(os.Stdin, frame); err == io.EOF {
			return nil
		} else if err != nil {
			return err
		}
		if len(z) > 0 {
			if _, err = io.ReadFull(depth, z); err != nil {
				return err
			}
		}
		if len(world) > 0 {
			if _, err = io.ReadFull(clean, world); err != nil {
				return err
			}
		}
		matte(z, world, frame, c, n, m)
		var delta, samples float64
		for i := 1; i < len(frame); i += 317 * 3 {
			delta += float64(absDiff(frame[i], prev[i]))
			samples++
		}
		delta /= samples
		blur := 0.
		if n > 0 && delta < 65 && c.Blur != "off" {
			blur = .27
			if c.Camera {
				blur = .43
			}
			if c.Blur == "manual" {
				blur = c.Shutter * .005
			}
			blur *= clamp01(delta/10) * min(c.Speed, 1.)
		}
		var wg sync.WaitGroup
		for worker := 0; worker < 10; worker++ {
			wg.Add(1)
			go func(lo, hi int) {
				defer wg.Done()
				for y := lo; y < hi; y++ {
					for x := 0; x < c.W; x++ {
						i := (y*c.W + x) * 3
						v := m[y*360/c.H*640+x*640/c.W]
						if v.keep {
							copy(out[i:i+3], frame[i:i+3])
							continue
						}
						var reflected [3]float64
						if v.ground > 0 && (c.Floor == 1 || c.Floor == 3 || c.Floor == 5) {
							v.wet = filterWet(m, x, y, c.W, c.H)
							reflected = sampleWorld(world, v.wet)
						}
						mix := blur
						if absDiff(frame[i+1], prev[i+1]) > 85 {
							mix *= .25
						}
						for k := 0; k < 3; k++ {
							val := float64(frame[i+k])
							val = (val + (float64(prev[i+k])-val)*mix) * tint[k]
							if v.ground > 0 {
								target := val
								switch c.Floor {
								case 1, 3, 5:
									target = wetPixel(val, tint[k], v.wet, reflected[k], c.Floor, k, c.Reflect)
								case 2:
									target = 112 + float64(6*k) + val*.49
								case 4:
									target = float64(107-22*k) + val*.53
								}
								val += (target - val) * v.ground
							}
							val += (fog[k] - val) * v.fog
							val += (225 - val) * v.rain
							out[i+k] = clip8(val + (float64(frame[i+k])-val)*v.protect)
						}
					}
				}
			}(worker*c.H/10, (worker+1)*c.H/10)
		}
		wg.Wait()
		if _, err = os.Stdout.Write(out); err != nil {
			return err
		}
		frame, prev = prev, frame
	}
}

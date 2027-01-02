package main

import (
	"math"
	"testing"
)

func TestWetTrace(t *testing.T) {
	cam, valid := cameraFor([]float64{0, 0, 0, 0, 0, 0, 90})
	if !valid {
		t.Fatal("camera")
	}
	d := make([]float64, 320*180)
	for y := 0; y < 180; y++ {
		depth := 400.
		if y >= 90 {
			depth = min(depth, 64*cam.f/(float64(y)-89.5))
		}
		for x := 0; x < 320; x++ {
			d[y*320+x] = depth
		}
	}
	x, y, ok := trace(d, 160.5, 150.5, d[150*320+160], 60.5/cam.f, cam)
	if ok < .75 || math.Abs(x-160.5) > .1 || math.Abs(y-(90+2*64*cam.f/400-60.5)) > 1 {
		t.Fatalf("wall intersection %.1f %.1f %.3f", x, y, ok)
	}
	// A near weapon blocks the ray. A flipped image would still show a wall here.
	for j := 120; j < 129; j++ {
		d[j*320+160] = 6
	}
	if _, _, ok = trace(d, 160.5, 150.5, d[150*320+160], 60.5/cam.f, cam); ok != 0 {
		t.Fatal("near occluder reflected")
	}
}
func TestWetNoScreenFallback(t *testing.T) {
	m := make([]fxPixel, 640*360)
	puddles(fxSettings{}, 0, nil, nil, m)
	if m[100].wet.weight != 0 {
		t.Fatal("missing source")
	}
	if wetPixel(100, 1, reflection{weight: .6}, 150, 1, 0, 0) != 94 {
		t.Fatal("zero reflect")
	}
	if _, ok := cameraFor([]float64{0, 0}); ok {
		t.Fatal("incomplete camera")
	}
}

func TestWetProjectionDetail(t *testing.T) {
	rgb := make([]byte, 640*360*3)
	// One bright texel adjacent to dark ones must not turn into a grey smear.
	rgb[(200*640+300)*3] = 240
	hit := reflection{u: 150.25, v: 100.25, weight: 1}
	if sampleWorld(rgb, hit)[0] != 240 {
		t.Fatal("lost reflected edge")
	}
	fade := mixWet(hit, reflection{}, .75)
	if fade.weight != .25 || sampleWorld(rgb, fade)[0] != 240 {
		t.Fatal("invalid neighbour shifted colour")
	}
	other := reflection{u: 55, v: 30, weight: 1}
	edge := mixWet(hit, other, .25)
	if edge.weight >= 1 || sampleWorld(rgb, edge)[0] != 240 {
		t.Fatal("projection crossed silhouettes")
	}
	if wetPixel(60, 1, hit, 200, 1, 0, 100) >= wetPixel(120, 1, hit, 200, 1, 0, 100) {
		t.Fatal("lost native texture")
	}
	if wetPixel(60, 1, reflection{}, 245, 1, 0, 100) != wetPixel(60, 1, reflection{}, 0, 1, 0, 100) {
		t.Fatal("missing ray")
	}
}

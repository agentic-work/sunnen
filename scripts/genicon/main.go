// Command genicon renders the Sunnen app icon deterministically in pure Go.
//
// It writes build/appicon.png (1024x1024, used by Wails to generate the macOS
// .icns) and build/windows/icon.ico (PNG-compressed ICO, 16..256 px).
//
// Design: a Big Sur-style rounded square (22.5% corner radius, 10% transparent
// inset) filled with a deep-space gradient. Inside it is a Lambert-lit globe
// whose terminator is tilted 23.4 degrees, with a soft twilight band, a warm
// atmospheric rim on the lit limb and a faint graticule. A radiant gold sun
// sits at the upper right and overlaps the lit limb.
//
// Every pixel is averaged over ss x ss sub-samples on a regular grid. There
// is no randomness, so the output is byte-stable for a given GOARCH.
//
//	go run ./scripts/genicon            # from the repo root
package main

import (
	"bytes"
	"encoding/binary"
	"flag"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"sync"
)

// ---------------------------------------------------------------- colour math

type col struct{ r, g, b float64 }

// px is a premultiplied-alpha sample.
type px struct{ r, g, b, a float64 }

func hex(v uint32) col {
	return col{float64(v>>16&0xff) / 255, float64(v>>8&0xff) / 255, float64(v&0xff) / 255}
}

func mix(a, b col, t float64) col {
	return col{a.r + (b.r-a.r)*t, a.g + (b.g-a.g)*t, a.b + (b.b-a.b)*t}
}

func add(a, b col, k float64) col { return col{a.r + b.r*k, a.g + b.g*k, a.b + b.b*k} }
func scale(a col, k float64) col  { return col{a.r * k, a.g * k, a.b * k} }

// over composites colour c with straight alpha a on top of dst.
func over(dst px, c col, a float64) px {
	if a <= 0 {
		return dst
	}
	if a > 1 {
		a = 1
	}
	k := 1 - a
	return px{c.r*a + dst.r*k, c.g*a + dst.g*k, c.b*a + dst.b*k, a + dst.a*k}
}

// screenBlend lightens dst with colour c at strength a (keeps alpha).
func screenBlend(dst px, c col, a float64) px {
	if a <= 0 {
		return dst
	}
	if a > 1 {
		a = 1
	}
	f := func(d, s float64) float64 { return d + (s*dst.a-d*s)*a }
	return px{f(dst.r, c.r), f(dst.g, c.g), f(dst.b, c.b), dst.a}
}

func clamp01(x float64) float64 { return math.Max(0, math.Min(1, x)) }

func smoothstep(e0, e1, x float64) float64 {
	t := clamp01((x - e0) / (e1 - e0))
	return t * t * (3 - 2*t)
}

// ------------------------------------------------------------------- palette

var (
	spaceTop    = hex(0x1b2a5a)
	spaceBottom = hex(0x0b1020)
	oceanDeep   = hex(0x1e6fd9)
	oceanBright = hex(0x5fb3ff)
	nightNavy   = hex(0x081230)
	nightEdge   = hex(0x10224f)
	twilight    = hex(0xff8f6b)
	rimWarm     = hex(0xffd27a)
	haloWarm    = hex(0xffb347)
	rimCool     = hex(0x4f8dff)
	sunCore     = hex(0xffc53d)
	sunHot      = hex(0xfff6d6)
	sunEdge     = hex(0xffab1f)
	sunGlow     = hex(0xffb53a)
	white       = col{1, 1, 1}
	black       = col{0, 0, 0}
)

// ------------------------------------------------------------------ geometry
// All coordinates are normalised to the icon: (0,0) top-left, (1,1) bottom-right.

const (
	shapeHalf   = 0.40         // 10% transparent inset on every side
	shapeRadius = 0.225 * 0.80 // 22.5% of the 0.8-wide tile
	globeX      = 0.475        // globe centre
	globeY      = 0.54         //
	globeR      = 0.32         // 64% of the icon width in diameter
	axialTilt   = 23.4         // degrees
	sunAngle    = 40.0         // degrees above the horizontal, measured from globe centre
	sunDist     = 0.305        // centre distance from globe centre (limb is at globeR)
	sunR        = 0.068        // core radius
	lineW       = 0.0021       // graticule half-width
	shadowDrop  = 0.010        // drop shadow offset
	shadowSoft  = 0.010        // drop shadow falloff
	graticuleOn = 0.11         // graticule opacity
)

var (
	sunX = globeX + sunDist*math.Cos(sunAngle*math.Pi/180)
	sunY = globeY - sunDist*math.Sin(sunAngle*math.Pi/180)

	// Light direction (towards the sun) in screen space: x right, y up, z
	// towards the viewer. Its screen projection points 23.4 degrees above the
	// horizontal, so the terminator is tilted 23.4 degrees from vertical.
	light = func() [3]float64 {
		th := axialTilt * math.Pi / 180
		ph := 16 * math.Pi / 180 // slightly in front of the globe: a gibbous day side
		return [3]float64{math.Cos(th) * math.Cos(ph), math.Sin(th) * math.Cos(ph), math.Sin(ph)}
	}()
	// Half vector for the specular glint (viewer is +z).
	half = func() [3]float64 {
		h := [3]float64{light[0], light[1], light[2] + 1}
		n := math.Sqrt(h[0]*h[0] + h[1]*h[1] + h[2]*h[2])
		return [3]float64{h[0] / n, h[1] / n, h[2] / n}
	}()

	stars = makeStars()
)

// roundedRectSDF is the signed distance to the icon tile (negative inside).
func roundedRectSDF(x, y float64) float64 {
	qx := math.Abs(x-0.5) - (shapeHalf - shapeRadius)
	qy := math.Abs(y-0.5) - (shapeHalf - shapeRadius)
	ox, oy := math.Max(qx, 0), math.Max(qy, 0)
	return math.Hypot(ox, oy) + math.Min(math.Max(qx, qy), 0) - shapeRadius
}

type star struct{ x, y, r, a float64 }

// makeStars places a sparse, fixed star field with a tiny LCG (deterministic).
func makeStars() []star {
	var s uint32 = 0x9e3779b9
	next := func() float64 {
		s = s*1664525 + 1013904223
		return float64(s>>8) / float64(1<<24)
	}
	var out []star
	for len(out) < 22 {
		x, y := 0.12+0.76*next(), 0.12+0.76*next()
		r, a := 0.0016+0.0024*next(), 0.25+0.5*next()
		// keep clear of the globe and the sun
		if math.Hypot(x-globeX, y-globeY) < globeR+0.04 || math.Hypot(x-sunX, y-sunY) < sunR+0.09 {
			continue
		}
		out = append(out, star{x, y, r, a})
	}
	return out
}

// ------------------------------------------------------------------- shading

// sample returns the premultiplied colour of the icon at a single point.
func sample(x, y float64) px {
	var p px
	d := roundedRectSDF(x, y)
	if d > 0 {
		// Soft drop shadow beneath the tile, fully transparent well before the corners.
		ds := roundedRectSDF(x, y-shadowDrop)
		if ds < 0.05 {
			a := 0.30 * math.Exp(-math.Max(ds, 0)/shadowSoft) * (1 - smoothstep(0.03, 0.05, ds))
			p = over(p, black, a)
		}
		return p
	}

	// Deep-space background: lighter at the top, with a faint warm lift near the sun.
	t := smoothstep(0.08, 0.95, y*0.85+(1-x)*0.15)
	bg := mix(spaceTop, spaceBottom, t)
	bg = add(bg, hex(0x3a2a40), 0.35*math.Exp(-math.Pow(math.Hypot(x-sunX, y-sunY)/0.30, 2)))
	p = over(p, bg, 1)

	for _, s := range stars {
		r := math.Hypot(x-s.x, y-s.y)
		if r < s.r*3 {
			p = over(p, white, s.a*math.Exp(-math.Pow(r/s.r, 2)*2))
		}
	}

	// Globe.
	gx, gy := (x-globeX)/globeR, (globeY-y)/globeR // y up
	rho2 := gx*gx + gy*gy
	rho := math.Sqrt(rho2)
	lxy := math.Hypot(light[0], light[1])
	facing := 0.0 // how much a direction in the screen plane faces the sun, -1..1
	if rho > 0 {
		facing = (gx*light[0] + gy*light[1]) / (rho * lxy)
	}

	if rho >= 1 {
		// Atmospheric halo outside the limb: warm towards the sun, faint blue elsewhere.
		if rho < 1.10 {
			k := math.Exp(-(rho - 1) / 0.018)
			sunward := smoothstep(-0.35, 0.9, facing)
			p = over(p, haloWarm, 0.80*k*sunward)
			p = screenBlend(p, rimCool, 0.35*k*(1-sunward))
		}
	} else {
		nz := math.Sqrt(1 - rho2)
		dl := gx*light[0] + gy*light[1] + nz*light[2]

		// Day ocean: deep blue grading to bright blue towards the sub-solar point.
		day := mix(oceanDeep, oceanBright, math.Pow(clamp01(dl), 1.4))
		day = scale(day, 0.80+0.20*nz)
		spec := math.Pow(math.Max(gx*half[0]+gy*half[1]+nz*half[2], 0), 48)
		day = add(day, white, 0.30*spec)

		night := mix(nightEdge, nightNavy, smoothstep(0, 0.8, nz))

		dayAmt := smoothstep(-0.10, 0.20, dl)
		c := mix(night, day, dayAmt)

		// Twilight band: a soft warm glow straddling the terminator.
		tw := math.Exp(-math.Pow((dl-0.03)/0.085, 2))
		c = mix(c, twilight, 0.30*tw)

		// Graticule in the globe's own (tilted) frame.
		c = add(c, white, graticuleOn*graticule(gx, gy, nz)*(0.35+0.65*dayAmt)*smoothstep(0.0, 0.35, nz))

		// Rim lighting: warm on the lit limb, cool blue on the night limb.
		// Brighten the lit limb in-hue (atmospheric scattering), then a thin
		// saturated gold edge right at the limb.
		lit := smoothstep(-0.05, 0.55, dl)
		c = mix(c, oceanBright, 0.45*math.Pow(1-nz, 1.8)*lit)
		c = mix(c, rimWarm, 0.85*math.Pow(1-nz, 9)*lit)
		c = add(c, rimCool, 0.30*math.Pow(1-nz, 3)*(1-dayAmt))

		p = over(p, col{clamp01(c.r), clamp01(c.g), clamp01(c.b)}, 1)
	}

	// Sun: glow (on top of the globe so it blooms over the lit limb), then the core.
	sr := math.Hypot(x-sunX, y-sunY)
	glow := 0.55*math.Exp(-math.Pow(sr/0.12, 2)) + 0.35*math.Exp(-sr/0.05)
	ang := math.Atan2(y-sunY, x-sunX)
	rays := 0.22 * math.Pow(math.Abs(math.Cos(4*ang)), 24) * math.Exp(-sr/0.11) * smoothstep(sunR*0.9, sunR*1.4, sr)
	p = screenBlend(p, sunGlow, glow+rays)
	if sr < sunR {
		u := sr / sunR
		c := mix(sunHot, sunCore, smoothstep(0.0, 0.75, u))
		c = mix(c, sunEdge, smoothstep(0.75, 1.0, u))
		p = over(p, c, 1)
	}

	// Subtle inner bevel highlight along the top edge of the tile.
	if d > -0.006 {
		p = screenBlend(p, white, 0.10*smoothstep(-0.006, 0, d)*smoothstep(0.55, 0.15, y))
	}
	return p
}

// graticule returns a 0..1 line mask for 30-degree parallels and meridians on
// a globe whose axis is tilted 23.4 degrees (north pole leaning right) and
// pitched towards the viewer.
func graticule(x, y, z float64) float64 {
	// roll: undo the axial tilt (rotate about the view axis)
	t := axialTilt * math.Pi / 180
	x, y = x*math.Cos(t)+y*math.Sin(t), -x*math.Sin(t)+y*math.Cos(t)
	// pitch: show the northern hemisphere a little
	p := 18 * math.Pi / 180
	y, z = y*math.Cos(p)-z*math.Sin(p), y*math.Sin(p)+z*math.Cos(p)

	lat := math.Asin(math.Max(-1, math.Min(1, y)))
	lon := math.Atan2(x, z) + 10*math.Pi/180
	step := 30 * math.Pi / 180

	dLat := math.Abs(lat-math.Round(lat/step)*step) * globeR
	dLon := math.Abs(lon-math.Round(lon/step)*step) * globeR * math.Cos(lat)

	line := func(d float64) float64 { return 1 - smoothstep(lineW*0.5, lineW*1.5, d) }
	m := line(dLat)
	if math.Abs(lat) < 78*math.Pi/180 {
		m = math.Max(m, line(dLon)*(1-smoothstep(60*math.Pi/180, 78*math.Pi/180, math.Abs(lat))))
	}
	return m
}

// ---------------------------------------------------------------- rendering

// Render draws the icon at size x size, averaging ss*ss sub-samples per pixel.
func Render(size, ss int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	n := float64(ss * ss)
	var wg sync.WaitGroup
	rows := make(chan int, size)
	for y := 0; y < size; y++ {
		rows <- y
	}
	close(rows)
	for w := 0; w < runtime.NumCPU(); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for py := range rows {
				for pxX := 0; pxX < size; pxX++ {
					var acc px
					for j := 0; j < ss; j++ {
						for i := 0; i < ss; i++ {
							sx := (float64(pxX) + (float64(i)+0.5)/float64(ss)) / float64(size)
							sy := (float64(py) + (float64(j)+0.5)/float64(ss)) / float64(size)
							s := sample(sx, sy)
							acc.r += s.r
							acc.g += s.g
							acc.b += s.b
							acc.a += s.a
						}
					}
					a := acc.a / n
					var c color.NRGBA
					if a > 0 {
						c = color.NRGBA{
							R: q8(acc.r / n / a), G: q8(acc.g / n / a), B: q8(acc.b / n / a), A: q8(a),
						}
					}
					img.SetNRGBA(pxX, py, c)
				}
			}
		}()
	}
	wg.Wait()
	return img
}

func q8(v float64) uint8 { return uint8(math.Round(clamp01(v) * 255)) }

// EncodePNG encodes with fixed settings so the bytes are stable.
func EncodePNG(img image.Image) ([]byte, error) {
	var buf bytes.Buffer
	enc := png.Encoder{CompressionLevel: png.BestCompression}
	if err := enc.Encode(&buf, img); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// EncodeICO builds a Windows .ico holding one PNG-compressed image per size.
func EncodeICO(sizes []int, ss int) ([]byte, error) {
	var pngs [][]byte
	for _, s := range sizes {
		b, err := EncodePNG(Render(s, ss))
		if err != nil {
			return nil, err
		}
		pngs = append(pngs, b)
	}
	var buf bytes.Buffer
	le := binary.LittleEndian
	_ = binary.Write(&buf, le, [3]uint16{0, 1, uint16(len(sizes))})
	off := 6 + 16*len(sizes)
	for i, s := range sizes {
		dim := uint8(s)
		if s >= 256 {
			dim = 0
		}
		buf.Write([]byte{dim, dim, 0, 0})
		_ = binary.Write(&buf, le, [2]uint16{1, 32})
		_ = binary.Write(&buf, le, [2]uint32{uint32(len(pngs[i])), uint32(off)})
		off += len(pngs[i])
	}
	for _, b := range pngs {
		buf.Write(b)
	}
	return buf.Bytes(), nil
}

// repoRoot walks up from the working directory to the folder with wails.json.
func repoRoot() (string, error) {
	dir, err := os.Getwd()
	if err != nil {
		return "", err
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, "wails.json")); err == nil {
			return dir, nil
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", fmt.Errorf("wails.json not found above working directory")
		}
		dir = parent
	}
}

func main() {
	root, err := repoRoot()
	if err != nil {
		fmt.Fprintln(os.Stderr, "genicon:", err)
		os.Exit(1)
	}
	out := flag.String("o", filepath.Join(root, "build", "appicon.png"), "output PNG path")
	ico := flag.String("ico", filepath.Join(root, "build", "windows", "icon.ico"), "output ICO path (empty to skip)")
	size := flag.Int("size", 1024, "output size in pixels")
	ss := flag.Int("ss", 4, "supersampling factor per axis")
	flag.Parse()

	b, err := EncodePNG(Render(*size, *ss))
	if err == nil {
		err = os.WriteFile(*out, b, 0o644)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "genicon:", err)
		os.Exit(1)
	}
	fmt.Printf("wrote %s (%dx%d, %d bytes)\n", *out, *size, *size, len(b))

	if *ico != "" {
		ib, err := EncodeICO([]int{16, 24, 32, 48, 64, 128, 256}, *ss)
		if err == nil {
			err = os.WriteFile(*ico, ib, 0o644)
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, "genicon:", err)
			os.Exit(1)
		}
		fmt.Printf("wrote %s (%d bytes)\n", *ico, len(ib))
	}
}

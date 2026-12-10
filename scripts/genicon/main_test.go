package main

import (
	"bytes"
	"crypto/sha256"
	"image/png"
	"testing"
)

func TestRenderDeterministic(t *testing.T) {
	a, err := EncodePNG(Render(1024, 4))
	if err != nil {
		t.Fatal(err)
	}
	b, err := EncodePNG(Render(1024, 4))
	if err != nil {
		t.Fatal(err)
	}
	ha, hb := sha256.Sum256(a), sha256.Sum256(b)
	if ha != hb {
		t.Fatalf("output not deterministic: %x != %x", ha, hb)
	}
	t.Logf("sha256=%x bytes=%d", ha, len(a))
}

func TestIconSizeAndCorners(t *testing.T) {
	b, err := EncodePNG(Render(1024, 4))
	if err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	if r := img.Bounds(); r.Dx() != 1024 || r.Dy() != 1024 {
		t.Fatalf("size = %v, want 1024x1024", r)
	}
	for _, p := range [][2]int{{0, 0}, {1023, 0}, {0, 1023}, {1023, 1023}, {60, 60}, {963, 963}} {
		if _, _, _, a := img.At(p[0], p[1]).RGBA(); a != 0 {
			t.Errorf("pixel %v alpha = %d, want transparent", p, a>>8)
		}
	}
	// Centre of the globe and the sun core must be opaque.
	for _, p := range [][2]int{{486, 553}, {int(sunX * 1024), int(sunY * 1024)}} {
		if _, _, _, a := img.At(p[0], p[1]).RGBA(); a>>8 != 255 {
			t.Errorf("pixel %v alpha = %d, want opaque", p, a>>8)
		}
	}
	// Sun core is gold: red high, blue lower than green.
	edge := sunR * 1024 * 0.8
	r, g, bl, _ := img.At(int(sunX*1024+edge), int(sunY*1024)).RGBA()
	if r>>8 < 0xf0 || bl >= g {
		t.Errorf("sun edge not gold: #%02x%02x%02x", r>>8, g>>8, bl>>8)
	}
}

func TestICOHeader(t *testing.T) {
	b, err := EncodeICO([]int{16, 32, 256}, 2)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(b[:6], []byte{0, 0, 1, 0, 3, 0}) {
		t.Fatalf("bad ICO header % x", b[:6])
	}
	if b[6+2*16] != 0 { // 256 encoded as 0
		t.Fatalf("256px entry width byte = %d, want 0", b[6+2*16])
	}
}

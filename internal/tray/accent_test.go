package tray

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"testing"
)

// The expected values come from running logoColors of web/src/lib/theme.ts: the presets of
// ACCENT_PRESETS, black, white, a grey, and hues around the 60 and 180 degree turning points.
func TestLogoColorsMatchTheDashboard(t *testing.T) {
	for _, c := range []struct{ accent, from, to string }{
		{"#1677ff", "#3678f6", "#35d5d0"},
		{"#2f54eb", "#2f54eb", "#42c4d8"},
		{"#722ed1", "#722ed1", "#3e5fc1"},
		{"#eb2f96", "#eb2f96", "#b842d8"},
		{"#fa541c", "#fa541c", "#e4327c"},
		{"#fa8c16", "#fa8c16", "#e32d48"},
		{"#52c41a", "#52c41a", "#2bb359"},
		{"#13c2c2", "#13c2c2", "#2453b1"},
		{"#000000", "#595959", "#595959"},
		{"#ffffff", "#b3b3b3", "#b3b3b3"},
		{"#808080", "#808080", "#808080"},
		{"#722ED1", "#722ed1", "#3e5fc1"},
		{"#ffff00", "#ffff00", "#e65d19"},
		{"#00ffff", "#00ffff", "#195ee6"},
		{"#ff0000", "#ff0000", "#e619a2"},
		{"#00ff00", "#00ff00", "#19e6a1"},
		{"#ff00ff", "#ff00ff", "#5d19e6"},
		{"", "#3678f6", "#35d5d0"},
		{"blue", "#3678f6", "#35d5d0"},
		{"#12345", "#3678f6", "#35d5d0"},
	} {
		if from, to := logoColors(c.accent); from != c.from || to != c.to {
			t.Errorf("logoColors(%q) = %s %s, want %s %s", c.accent, from, to, c.from, c.to)
		}
	}
}

func decodePNG(t *testing.T, data []byte) image.Image {
	t.Helper()
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return img
}

func TestDefaultAccentKeepsTheFilesBytes(t *testing.T) {
	for _, accent := range []string{"", "#1677ff", "#1677FF"} {
		for _, want := range []int{16, 20, 24, 32, 48, 64, 256} {
			orig, _, _ := iconEntry(iconFile, want)
			got, err := iconData(iconFile, want, accent)
			if err != nil || !bytes.Equal(got, orig) {
				t.Errorf("%q at %d px: not the file's entry (%v)", accent, want, err)
			}
		}
	}
}

func TestOtherAccentRepaintsTheSmallEntries(t *testing.T) {
	const accent = "#722ed1"
	fromHex, toHex := logoColors(accent)
	from, to := rgbOf(fromHex), rgbOf(toHex)
	// bigger sizes than the flat entries go get the 32 px one
	for want, size := range map[int]int{16: 16, 20: 20, 24: 24, 28: 32, 32: 32, 40: 32, 48: 32, 256: 32} {
		data, err := iconData(iconFile, want, accent)
		if err != nil {
			t.Fatalf("%d: %v", want, err)
		}
		origData, _, _ := iconEntry(iconFile, size)
		got, orig := decodePNG(t, data), decodePNG(t, origData)
		if got.Bounds() != image.Rect(0, 0, size, size) {
			t.Fatalf("%d px: got %v, want %d px", want, got.Bounds(), size)
		}
		seen := map[color.NRGBA]int{}
		for y := 0; y < size; y++ {
			for x := 0; x < size; x++ {
				g := color.NRGBAModel.Convert(got.At(x, y)).(color.NRGBA)
				o := color.NRGBAModel.Convert(orig.At(x, y)).(color.NRGBA)
				if g.A != o.A {
					t.Fatalf("%d px (%d,%d): alpha %d, was %d", want, x, y, g.A, o.A)
				}
				if g.A == 0 {
					continue
				}
				g.A, o.A = 255, 255
				if g != from && g != to {
					t.Fatalf("%d px (%d,%d): %v is neither %s nor %s", want, x, y, g, fromHex, toHex)
				}
				if o == rgbOf(brandFrom) && g != from || o == rgbOf(brandTo) && g != to {
					t.Fatalf("%d px (%d,%d): %v became %v", want, x, y, o, g)
				}
				seen[g]++
			}
		}
		if seen[from] == 0 || seen[to] == 0 {
			t.Errorf("%d px: a colour is missing: %v", want, seen)
		}
	}
	if _, err := repaint([]byte("nope"), from, to); err == nil {
		t.Error("garbage must fail")
	}
}

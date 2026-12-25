package tray

// The tray icon follows the dashboard's accent colour. The colours are derived as
// web/src/lib/theme.ts does it (logoColors), and only the small, flat entries of
// the icon are repainted. Nothing here depends on the operating system.

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"regexp"
	"strconv"
	"strings"

	"zero2dev/internal/model"
)

const (
	// The colours of the brand sheet: the two flat colours of the small icons (docs/brand/mark-small.svg),
	// which the default accent keeps.
	brandFrom = "#3678f6"
	brandTo   = "#35d5d0"
	// largestFlat is the largest entry of the icon that is two flat colours (scripts/icons.mjs). The
	// larger ones are the gradient mark on navy, which cannot be repainted.
	largestFlat = 32
)

var hexColour = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// normalizeAccent is normalizeAccent of theme.ts: #rrggbb in lower case, else the default.
func normalizeAccent(s string) string {
	if hexColour.MatchString(s) {
		return strings.ToLower(s)
	}
	return model.DefaultAccent
}

// rgbOf reads an opaque colour from #rrggbb.
func rgbOf(hex string) color.NRGBA {
	n, _ := strconv.ParseUint(hex[1:], 16, 32)
	return color.NRGBA{R: uint8(n >> 16), G: uint8(n >> 8), B: uint8(n), A: 255}
}

// logoColors is logoColors of theme.ts: the two colours of the logo for an accent.
func logoColors(accent string) (from, to string) {
	a := normalizeAccent(accent)
	if a == model.DefaultAccent {
		return brandFrom, brandTo
	}
	from = turnHue(a, func(float64) float64 { return 0 }, 1)
	to = turnHue(a, func(h float64) float64 {
		if h > 60 && h <= 180 {
			return 40
		}
		return -40
	}, 0.8)
	return from, to
}

// turnHue is turnHue of theme.ts: hex with its hue turned by degrees, its saturation scaled and its
// lightness kept in a middle range. The float64 conversions keep the compiler from fusing a multiply
// and an add, so that the rounding is JavaScript's on every processor.
func turnHue(hex string, degrees func(hue float64) float64, saturation float64) string {
	c := rgbOf(hex)
	r, g, b := float64(c.R)/255, float64(c.G)/255, float64(c.B)/255
	hi := max(r, g, b)
	d := hi - min(r, g, b)
	lightness := hi - d/2
	l := min(max(lightness, 0.35), 0.7)
	h, s := 0.0, 0.0
	if d != 0 {
		switch hi {
		case r:
			h = math.Mod((g-b)/d+6, 6)
		case g:
			h = (b-r)/d + 2
		default:
			h = (r-g)/d + 4
		}
		s = d / (1 - math.Abs(float64(2*lightness)-1))
	}
	hue := float64(h * 60)
	h = math.Mod(hue+degrees(hue)+360, 360)
	s *= saturation
	channelAt := func(k float64) int {
		at := math.Mod(k+h/30, 12)
		v := l - float64(float64(s*min(l, 1-l))*max(-1, min(at-3, 9-at, 1)))
		return int(math.Floor(float64(v*255) + 0.5)) // Math.round
	}
	return fmt.Sprintf("#%02x%02x%02x", channelAt(0), channelAt(8), channelAt(4))
}

// iconData returns the image to make an icon of want pixels from, in an accent. The default accent
// gets the file's own bytes. Another one gets a repainted flat entry, the largest of which also
// serves bigger sizes (Windows scales it).
func iconData(ico []byte, want int, accent string) ([]byte, error) {
	a := normalizeAccent(accent)
	if a == model.DefaultAccent {
		data, _, err := iconEntry(ico, want)
		return data, err
	}
	data, _, err := iconEntry(ico, min(want, largestFlat))
	if err != nil {
		return nil, err
	}
	from, to := logoColors(a)
	return repaint(data, rgbOf(from), rgbOf(to))
}

// repaint turns every visible pixel of a two-colour PNG into from or to, by which of the brand
// colours it is nearer to. Alpha, and with it the anti-aliasing, stays.
func repaint(data []byte, from, to color.NRGBA) ([]byte, error) {
	src, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, fmt.Errorf("icon entry: %w", err)
	}
	oldFrom, oldTo := rgbOf(brandFrom), rgbOf(brandTo)
	distance := func(a, b color.NRGBA) int {
		r, g, bl := int(a.R)-int(b.R), int(a.G)-int(b.G), int(a.B)-int(b.B)
		return r*r + g*g + bl*bl
	}
	bounds := src.Bounds()
	out := image.NewNRGBA(bounds)
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			c := color.NRGBAModel.Convert(src.At(x, y)).(color.NRGBA)
			if c.A != 0 {
				n := to
				if distance(c, oldFrom) < distance(c, oldTo) {
					n = from
				}
				n.A = c.A
				c = n
			}
			out.SetNRGBA(x, y, c)
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, out); err != nil {
		return nil, fmt.Errorf("icon entry: %w", err)
	}
	return buf.Bytes(), nil
}

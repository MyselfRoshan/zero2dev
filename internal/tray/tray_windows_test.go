//go:build windows

package tray

import (
	"image/color"
	"syscall"
	"testing"
	"time"
	"unsafe"
)

var (
	gdi32             = syscall.NewLazyDLL("gdi32.dll")
	pGetIconInfo      = user32.NewProc("GetIconInfo")
	pGetDC            = user32.NewProc("GetDC")
	pReleaseDC        = user32.NewProc("ReleaseDC")
	pGetAncestor      = user32.NewProc("GetAncestor")
	pGetDesktopWindow = user32.NewProc("GetDesktopWindow")
	pIsWindowVisible  = user32.NewProc("IsWindowVisible")
	pGetWindowLongW   = user32.NewProc("GetWindowLongW")
	pGetObjectW       = gdi32.NewProc("GetObjectW")
	pGetDIBits        = gdi32.NewProc("GetDIBits")
	pDeleteObject     = gdi32.NewProc("DeleteObject")
)

type iconInfo struct {
	fIcon              int32
	xHotspot, yHotspot uint32
	hbmMask, hbmColor  uintptr
}

type bitmap struct {
	bmType, bmWidth, bmHeight, bmWidthBytes int32
	bmPlanes, bmBitsPixel                   uint16
	bmBits                                  uintptr
}

type bitmapInfo struct {
	size                   uint32
	width, height          int32
	planes, bitCount       uint16
	compression, sizeImage uint32
	xppm, yppm             int32
	clrUsed, clrImportant  uint32
	colors                 [4]uint32
}

// opaqueColours counts the colours of an HICON's fully opaque pixels; ok is false for a handle
// that is not an icon (any more).
func opaqueColours(hIcon uintptr) (colours map[color.NRGBA]int, ok bool) {
	var ii iconInfo
	if r, _, _ := pGetIconInfo.Call(hIcon, uintptr(unsafe.Pointer(&ii))); r == 0 {
		return nil, false
	}
	defer pDeleteObject.Call(ii.hbmMask)
	defer pDeleteObject.Call(ii.hbmColor)
	var bm bitmap
	pGetObjectW.Call(ii.hbmColor, unsafe.Sizeof(bm), uintptr(unsafe.Pointer(&bm)))
	if bm.bmWidth <= 0 || bm.bmHeight <= 0 {
		return nil, false
	}
	bi := bitmapInfo{size: 40, width: bm.bmWidth, height: -bm.bmHeight, planes: 1, bitCount: 32}
	px := make([]byte, 4*bm.bmWidth*bm.bmHeight)
	dc, _, _ := pGetDC.Call(0)
	defer pReleaseDC.Call(0, dc)
	pGetDIBits.Call(dc, ii.hbmColor, 0, uintptr(bm.bmHeight), uintptr(unsafe.Pointer(&px[0])), uintptr(unsafe.Pointer(&bi)), 0)
	colours = map[color.NRGBA]int{}
	for i := 0; i < len(px); i += 4 {
		if px[i+3] == 255 {
			colours[color.NRGBA{R: px[i+2], G: px[i+1], B: px[i], A: 255}]++
		}
	}
	return colours, true
}

// painted checks that an HICON shows the two logo colours of an accent.
func painted(t *testing.T, hIcon uintptr, accent string) {
	t.Helper()
	colours, ok := opaqueColours(hIcon)
	if !ok {
		t.Fatalf("%s: %#x is not an icon", accent, hIcon)
	}
	from, to := logoColors(accent)
	all := 0
	for _, n := range colours {
		all += n
	}
	a, b := colours[rgbOf(from)], colours[rgbOf(to)]
	// "nearly all": at an unusual display scale Windows resizes the entry
	if a == 0 || b == 0 || (from != to && a+b < all*9/10) {
		t.Fatalf("%s: want mostly %s and %s, got %v", accent, from, to, colours)
	}
}

type notification struct {
	op    uintptr
	flags uint32
	hIcon uintptr
}

// TestTrayRecolourAndExplorerRestart runs the real tray thread and windows. Only the calls that
// would show the icon and the taskbar button are replaced, so nothing appears on the desktop.
func TestTrayRecolourAndExplorerRestart(t *testing.T) {
	calls := make(chan notification, 16)
	notify, show := shellNotify, showTaskbarButton
	shellNotify = func(op uintptr, d *notifyIconData) bool {
		calls <- notification{op, d.uFlags, d.hIcon}
		return true
	}
	showTaskbarButton = func(uintptr) {}
	defer func() { shellNotify, showTaskbarButton = notify, show }()

	next := func() notification {
		t.Helper()
		select {
		case n := <-calls:
			return n
		case <-time.After(5 * time.Second):
			t.Fatal("no Shell_NotifyIcon call")
			return notification{}
		}
	}
	quit := make(chan struct{}, 4)
	ti, err := Start(Menu{Tooltip: "test", Accent: "#722ED1", Taskbar: true, OnQuit: func() { quit <- struct{}{} }})
	if err != nil {
		t.Fatal(err)
	}
	defer ti.Close()
	tr := ti.(*icon)

	added := next()
	if added.op != nimAdd || added.flags&nifIcon == 0 {
		t.Fatalf("first call: %+v", added)
	}
	painted(t, added.hIcon, "#722ed1")

	// A top-level window gets broadcasts ("TaskbarCreated"); a message-only one does not. Hidden
	// and a tool window: no taskbar button, not in Alt+Tab.
	desktop, _, _ := pGetDesktopWindow.Call()
	if parent, _, _ := pGetAncestor.Call(tr.hwnd, 1 /* GA_PARENT */); parent != desktop {
		t.Errorf("the tray window is not top-level: parent %#x, desktop %#x", parent, desktop)
	}
	if v, _, _ := pIsWindowVisible.Call(tr.hwnd); v != 0 {
		t.Error("the tray window is visible")
	}
	gwlExStyle := -20
	if ex, _, _ := pGetWindowLongW.Call(tr.hwnd, uintptr(gwlExStyle)); ex&wsExToolWindow == 0 || ex&wsExAppWindow != 0 {
		t.Errorf("tray window extended style %#x", ex)
	}

	ti.SetAccent("#722ed1") // no change: no call, or it would be read as the next one
	ti.SetAccent("#FA541C")
	changed := next()
	if changed.op != nimModify || changed.flags != nifIcon || changed.hIcon == added.hIcon {
		t.Fatalf("after SetAccent: %+v", changed)
	}
	painted(t, changed.hIcon, "#fa541c")

	// Explorer restarted: the icon is added again, in the new colour.
	pPostMessageW.Call(tr.hwnd, uintptr(tr.taskbarMsg), 0, 0)
	again := next()
	if again.op != nimAdd || again.hIcon != changed.hIcon {
		t.Fatalf("after TaskbarCreated: %+v", again)
	}
	// The recolouring is done (add came after it), so the taskbar window has its new icons.
	const wmGetIcon = 0x007F
	small, _, _ := pSendMessageW.Call(tr.win, wmGetIcon, iconSmall, 0)
	big, _, _ := pSendMessageW.Call(tr.win, wmGetIcon, iconBig, 0)
	if small != changed.hIcon {
		t.Errorf("taskbar window small icon %#x, want %#x", small, changed.hIcon)
	}
	painted(t, big, "#fa541c")
	if _, ok := opaqueColours(added.hIcon); ok {
		t.Error("the old icon was not destroyed")
	}

	ti.SetAccent("#1677ff") // back to the file's own colours
	back := next()
	painted(t, back.hIcon, "#1677ff")

	// WM_CLOSE from another program (taskkill) quits; it must not only drop the icon.
	pPostMessageW.Call(tr.hwnd, wmClose, 0, 0)
	select {
	case <-quit:
	case <-time.After(5 * time.Second):
		t.Fatal("WM_CLOSE did not quit")
	}
	if len(calls) != 0 {
		t.Fatalf("WM_CLOSE touched the icon: %+v", <-calls)
	}

	ti.Close()
	if n := next(); n.op != nimDelete {
		t.Fatalf("Close: %+v", n)
	}
	ti.Close()
	ti.SetAccent("#52c41a") // after Close: ignored
}

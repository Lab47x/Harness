//go:build desktop && windows

package main

import (
	"context"
	"runtime"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Register a private, invisible top-level window on its own thread. A
// message-only window would not receive broadcast power notifications.
func watchDesktopLock(ctx context.Context, lock func()) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	user := windows.NewLazySystemDLL("user32.dll")
	wts := windows.NewLazySystemDLL("wtsapi32.dll")
	class, _ := windows.UTF16PtrFromString("STATIC")
	hwnd, _, _ := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(class)), 0, 0x80000000, 0, 0, 0, 0, 0, 0, 0, 0)
	if hwnd == 0 {
		return
	}
	defer user.NewProc("DestroyWindow").Call(hwnd)
	subclass := user.NewProc("SetWindowLongPtrW")
	if unsafe.Sizeof(hwnd) == 4 {
		subclass = user.NewProc("SetWindowLongW")
	}
	const wndProcIndex = ^uintptr(3) // GWLP_WNDPROC (-4)
	const quit = 0x8000 + 31         // WM_APP + 31
	originalProc := user.NewProc("CallWindowProcW")
	var original uintptr
	callback := windows.NewCallback(func(w, m, reason, data uintptr) uintptr {
		if sessionMessage(m, reason) {
			lock()
		}
		v, _, _ := originalProc.Call(original, w, m, reason, data)
		return v
	})
	original, _, _ = subclass.Call(hwnd, wndProcIndex, callback)
	if original == 0 {
		return
	}
	defer subclass.Call(hwnd, wndProcIndex, original)
	// NOTIFY_FOR_THIS_SESSION only. Power broadcasts remain active even
	// when Remote Desktop Services cannot deliver session notifications.
	if ok, _, _ := wts.NewProc("WTSRegisterSessionNotification").Call(hwnd, 0); ok != 0 {
		defer wts.NewProc("WTSUnRegisterSessionNotification").Call(hwnd)
	}
	stop := context.AfterFunc(ctx, func() { user.NewProc("PostMessageW").Call(hwnd, quit, 0, 0) })
	defer stop()
	var message struct {
		window         uintptr
		id             uint32
		wparam, lparam uintptr
		time           uint32
		x, y           int32
		private        uint32
	}
	get := user.NewProc("GetMessageW")
	dispatch := user.NewProc("DispatchMessageW")
	for ctx.Err() == nil {
		ok, _, _ := get.Call(uintptr(unsafe.Pointer(&message)), 0, 0, 0)
		if int32(ok) <= 0 || ctx.Err() != nil {
			return
		}
		dispatch.Call(uintptr(unsafe.Pointer(&message)))
	}
}

//go:build desktop && darwin && cgo

package main

// #cgo LDFLAGS: -framework AppKit
// void harnessObserveSession(void);
// void harnessStopSession(void);
import "C"

import "context"

// Cocoa delivers notifications on the main run loop. Keep the callback
// independent of vault work or UI calls that can require that same thread.
var sessionEvents = make(chan struct{}, 1)

//export harnessLockNotification
func harnessLockNotification() {
	select {
	case sessionEvents <- struct{}{}:
	default:
	}
}

func watchDesktopLock(ctx context.Context, lock func()) {
	C.harnessObserveSession()
	defer C.harnessStopSession()
	for {
		select {
		case <-ctx.Done():
			return
		case <-sessionEvents:
			lock()
		}
	}
}

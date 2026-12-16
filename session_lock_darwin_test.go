//go:build desktop && darwin && cgo

package main

import "testing"

func TestVaultNativeMacCallback(t *testing.T) {
	harnessLockNotification()
	harnessLockNotification()
	select {
	case <-sessionEvents:
	default:
		t.Fatal("Cocoa observer did not enqueue session lock")
	}
	if len(sessionEvents) != 0 {
		t.Fatal("duplicate events should coalesce")
	}
}

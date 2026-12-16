//go:build desktop && ((!darwin && !windows && !linux) || (darwin && !cgo))

package main

import "context"

func watchDesktopLock(context.Context, func()) {}

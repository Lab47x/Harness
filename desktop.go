//go:build desktop

package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"
)

const desktopBuild = true

func launchDesktop(d *desktop, h http.Handler) error {
	start := time.Now()
	var verified atomic.Bool
	watchCtx, stopWatching := context.WithCancel(context.Background())
	defer stopWatching()
	opts := &options.App{
		Title: "Harness", Width: 1280, Height: 832, MinWidth: 820, MinHeight: 580,
		BackgroundColour: options.NewRGB(255, 255, 255), AssetServer: &assetserver.Options{Handler: h},
		OnStartup: func(ctx context.Context) {
			d.mu.Lock()
			d.ctx = ctx
			d.onScheduledCreative = func(id string) {
				runtime.EventsEmit(ctx, "harness:creative-started", id)
			}
			d.mu.Unlock()
			if !d.verify {
				go watchDesktopLock(watchCtx, func() {
					if d.nativeLock() && watchCtx.Err() == nil {
						runtime.WindowExecJS(ctx, "window.dispatchEvent(new Event('harness-vault-locked'))")
					}
				})
			}
			if d.verify {
				runtime.EventsOnce(ctx, "harness:ready", func(details ...interface{}) {
					verified.Store(true)
					fmt.Printf("Composer rendered in %s. Webview capabilities %v\n", time.Since(start).Round(time.Millisecond), details)
					runtime.Quit(ctx)
				})
				time.AfterFunc(15*time.Second, func() {
					if !verified.Load() {
						runtime.Quit(ctx)
					}
				})
			}
		},
		SingleInstanceLock: &options.SingleInstanceLock{UniqueId: "a84fa308-b1ab-4e49-aa71-6618f622dc3c", OnSecondInstanceLaunch: func(options.SecondInstanceData) { runtime.WindowShow(d.ctx); runtime.WindowUnminimise(d.ctx) }},
		OnBeforeClose: func(ctx context.Context) bool {
			d.mu.RLock()
			defer d.mu.RUnlock()
			if a := d.user; a != nil && d.background {
				a.vault.mu.Lock()
				a.vault.lock()
				a.vault.mu.Unlock()
				runtime.WindowHide(ctx)
				return true
			}
			return false
		},
		OnShutdown: func(ctx context.Context) { stopWatching(); d.finish() },
	}
	if d.verify {
		opts.SingleInstanceLock = nil
		opts.OnDomReady = func(ctx context.Context) {
			// A covered webview can suspend animation frames. Verify the layout
			// after fonts settle, even if the compositor isn't painting frames.
			runtime.WindowExecJS(ctx, `(async function checkReady(){
				const visible=entry=>entry && entry.clientWidth>0 && entry.clientHeight>0 && getComputedStyle(entry).visibility==='visible'
				const entry=document.querySelector('#prompt')
				if(!visible(entry) || !window.runtime?.EventsEmit) return setTimeout(checkReady,25)
				await document.fonts.ready
				if(entry!==document.querySelector('#prompt') || !visible(entry) || !window.runtime?.EventsEmit) return setTimeout(checkReady,25)
				window.runtime.EventsEmit('harness:ready',{
					microphone:!!navigator.mediaDevices?.getUserMedia,
					video:!!document.createElement('video').canPlayType('video/mp4'),
					audio:!!(window.AudioContext||window.webkitAudioContext)
				})
			})()`)
		}
	}
	err := wails.Run(opts)
	if err == nil && d.verify && !verified.Load() {
		return errors.New("the desktop composer did not load")
	}
	return err
}
func (d *desktop) pick(w http.ResponseWriter, r *http.Request) {
	var x struct{ File, Export bool }
	if decode(r, &x) != nil || !d.native {
		fail(w, errors.New("enter a local path or use the desktop app"))
		return
	}
	var p string
	var err error
	if x.File {
		p, err = runtime.OpenFileDialog(d.ctx, runtime.OpenDialogOptions{Title: "Choose a file"})
	} else {
		p, err = runtime.OpenDirectoryDialog(d.ctx, runtime.OpenDialogOptions{Title: "Choose a folder"})
	}
	if err != nil {
		fail(w, err)
		return
	}
	if x.Export && !x.File && p != "" {
		d.mu.RLock()
		if d.user != nil {
			d.user.allowMediaExport(p)
		}
		d.mu.RUnlock()
	}
	jsonOut(w, p)
}

//go:build desktop

package main

import "github.com/wailsapp/wails/v2/pkg/runtime"

func (a *App) chooseVoiceRuntime() error {
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{Title: "Select a trusted whisper-cli executable to run for local dictation"})
	if err != nil || path == "" {
		return err
	}
	selected, err := inspectVoiceRuntime(path)
	if err != nil {
		return err
	}
	return a.save("dictation-runtime", selected)
}

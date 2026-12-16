//go:build !desktop

package main

import "errors"

func (a *App) chooseVoiceRuntime() error {
	return errors.New("Choose a speech engine in the desktop app.")
}

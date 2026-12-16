//go:build !desktop

package main

import (
	"errors"
	"net/http"
)

const desktopBuild = false

func launchDesktop(*desktop, http.Handler) error {
	return errors.New("use -web 4782 or build with -tags desktop,production")
}
func (d *desktop) pick(w http.ResponseWriter, r *http.Request) {
	fail(w, errors.New("enter a local path or use the desktop app"))
}

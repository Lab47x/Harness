//go:build desktop && linux

package main

import (
	"context"
	"os"
	"time"

	"github.com/godbus/dbus/v5"
)

// A private connection lets cancellation remove the match rules without
// touching the key store or Wails' shared D-Bus connections.
func watchDesktopLock(ctx context.Context, lock func()) {
	address := os.Getenv("DBUS_SESSION_BUS_ADDRESS")
	if address == "" && os.Getenv("XDG_RUNTIME_DIR") != "" {
		address = "unix:path=" + dbus.EscapeBusAddressValue(os.Getenv("XDG_RUNTIME_DIR")+"/bus")
	}
	if address != "" {
		go observeLockBus(ctx, address, lock)
	}
	observeLockBus(ctx, "", lock)
}

func observeLockBus(ctx context.Context, address string, lock func()) {
	for ctx.Err() == nil {
		var c *dbus.Conn
		var err error
		if address == "" {
			c, err = dbus.ConnectSystemBus(dbus.WithContext(ctx))
		} else {
			c, err = dbus.Connect(address, dbus.WithContext(ctx))
		}
		if err == nil {
			readLockBus(ctx, c, address == "", lock)
			c.Close()
			if ctx.Err() == nil {
				lock()
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(time.Minute):
		}
	}
}

const loginService = "org.freedesktop.login1"

func readLockBus(ctx context.Context, c *dbus.Conn, system bool, lock func()) {
	signals := make(chan *dbus.Signal, 16)
	c.Signal(signals)
	defer c.RemoveSignal(signals)
	setup, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var path dbus.ObjectPath
	if system {
		manager := c.Object(loginService, "/org/freedesktop/login1")
		_ = c.AddMatchSignalContext(setup, dbus.WithMatchSender(loginService), dbus.WithMatchInterface(loginService+".Manager"), dbus.WithMatchMember("PrepareForSleep"))
		if manager.CallWithContext(setup, loginService+".Manager.GetSessionByPID", 0, uint32(os.Getpid())).Store(&path) == nil && path.IsValid() {
			_ = c.AddMatchSignalContext(setup, dbus.WithMatchSender(loginService), dbus.WithMatchObjectPath(path), dbus.WithMatchInterface(loginService+".Session"), dbus.WithMatchMember("Lock"))
			_ = c.AddMatchSignalContext(setup, dbus.WithMatchSender(loginService), dbus.WithMatchObjectPath(path), dbus.WithMatchInterface("org.freedesktop.DBus.Properties"), dbus.WithMatchMember("PropertiesChanged"), dbus.WithMatchArg(0, loginService+".Session"))
		}
	} else {
		for _, service := range []string{"org.freedesktop.ScreenSaver", "org.gnome.ScreenSaver", "org.cinnamon.ScreenSaver", "org.mate.ScreenSaver"} {
			_ = c.AddMatchSignalContext(setup, dbus.WithMatchInterface(service), dbus.WithMatchMember("ActiveChanged"))
		}
	}
	cancel()
	for {
		select {
		case <-ctx.Done():
			return
		case <-c.Context().Done():
			return
		case s, ok := <-signals:
			if !ok {
				return
			}
			if s != nil && lockBusSignal(s, path) {
				lock()
			}
		}
	}
}

func lockBusSignal(s *dbus.Signal, path dbus.ObjectPath) bool {
	switch s.Name {
	case "org.freedesktop.DBus.Properties.PropertiesChanged":
		if path == "" || s.Path != path || len(s.Body) != 3 || s.Body[0] != loginService+".Session" {
			return false
		}
		changes, ok := s.Body[1].(map[string]dbus.Variant)
		return ok && (changes["LockedHint"].Value() == true || changes["Active"].Value() == false)
	case loginService + ".Session.Lock":
		if path == "" || s.Path != path {
			return false
		}
	}
	return sessionSignal(s.Name, s.Body)
}

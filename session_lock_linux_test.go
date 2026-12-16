//go:build desktop && linux

package main

import (
	"github.com/godbus/dbus/v5"
	"testing"
)

func TestVaultNativeLinuxSessionPath(t *testing.T) {
	const path dbus.ObjectPath = "/org/freedesktop/login1/session/c1"
	other := dbus.ObjectPath("/org/freedesktop/login1/session/c2")
	lock := dbus.Signal{Name: loginService + ".Session.Lock", Path: path}
	if !lockBusSignal(&lock, path) || lockBusSignal(&lock, other) || lockBusSignal(&lock, "") {
		t.Fatal("wrong login session")
	}
	for _, tc := range []struct {
		property string
		value    any
		lock     bool
	}{
		{"LockedHint", true, true}, {"LockedHint", false, false}, {"LockedHint", "true", false},
		{"Active", false, true}, {"Active", true, false}, {"Other", true, false},
	} {
		changes := map[string]dbus.Variant{tc.property: dbus.MakeVariant(tc.value)}
		s := dbus.Signal{Name: "org.freedesktop.DBus.Properties.PropertiesChanged", Path: path, Body: []any{loginService + ".Session", changes, []string{}}}
		if lockBusSignal(&s, path) != tc.lock || lockBusSignal(&s, other) {
			t.Fatalf("unexpected D-Bus properties %+v", tc)
		}
	}
}

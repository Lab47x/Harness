package main

import (
	"bytes"
	"errors"
	"testing"
)

func TestVaultNativeSessionLock(t *testing.T) {
	var d desktop
	if d.nativeLock() {
		t.Fatal("startup before workspace")
	}
	a := freshVault(t)
	d.user = a
	login, err := a.vaultAction(vaultRequest{Op: "add", Site: "https://example.test", Username: "synthetic", Password: "test value"})
	if err != nil {
		t.Fatal(err)
	}
	id := login.Logins[0].ID
	if _, err = a.vaultAction(vaultRequest{Op: "grant", LoginID: id, ProjectID: "one"}); err != nil {
		t.Fatal(err)
	}
	if _, err = a.vaultAction(vaultRequest{Op: "preview", CSV: "url,username,password\nhttps://example.test/test,user,synthetic-test\n"}); err != nil {
		t.Fatal(err)
	}
	key := a.vault.key
	if a.vault.preview == nil || len(key) != 32 || a.vault.timer == nil {
		t.Fatal("expected active import")
	}
	if !d.nativeLock() || !d.nativeLock() {
		t.Fatal("repeated lock failed")
	}
	if a.vault.preview != nil || a.vault.timer != nil || len(a.vault.key) != 0 || !a.vault.deadline.IsZero() || !bytes.Equal(key, make([]byte, 32)) {
		t.Fatal("vault state survived lock")
	}
	if err := a.withLogin("one", id, "https://example.test", func(string, string) error {
		t.Fatal("locked vault attempted fill")
		return nil
	}); !errors.Is(err, errVaultLocked) {
		t.Fatal("expected locked vault")
	}
	if next, err := a.vaultAction(vaultRequest{Op: "unlock", Passphrase: fakePass}); err != nil || !next.Open || len(next.Logins) != 1 {
		t.Fatal("explicit unlock did not restore encrypted login")
	}
}

func TestVaultNativeSessionSignals(t *testing.T) {
	for _, tc := range []struct {
		message, reason uintptr
		lock            bool
	}{
		{0x02b1, 2, true}, {0x02b1, 4, true}, {0x02b1, 6, true}, {0x02b1, 7, true}, {0x02b1, 8, false},
		{0x0218, 4, true}, {0x0218, 7, true}, {0x0218, 18, true}, {0x0218, 10, false}, {0, 7, false},
	} {
		if sessionMessage(tc.message, tc.reason) != tc.lock {
			t.Fatalf("unexpected Windows event %+v", tc)
		}
	}
	const sleep = "org.freedesktop.login1.Manager.PrepareForSleep"
	for _, tc := range []struct {
		name string
		body []any
		lock bool
	}{
		{"org.freedesktop.login1.Session.Lock", nil, true}, {"org.freedesktop.login1.Session.Unlock", nil, false},
		{sleep, []any{true}, true}, {sleep, []any{false}, true}, {sleep, nil, false}, {sleep, []any{"true"}, false},
		{"org.freedesktop.ScreenSaver.ActiveChanged", []any{true}, true},
		{"org.gnome.ScreenSaver.ActiveChanged", []any{false}, false},
		{"org.gnome.ScreenSaver.ActiveChanged", []any{true}, true},
		{"other.ActiveChanged", []any{true}, false},
	} {
		if sessionSignal(tc.name, tc.body) != tc.lock {
			t.Fatalf("unexpected D-Bus event %+v", tc)
		}
	}
}

package main

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/zalando/go-keyring"
)

const fakePass = "a synthetic vault passphrase"

func freshVault(t *testing.T) *App {
	t.Helper()
	keyring.MockInit()
	t.Cleanup(keyring.MockRestore)
	a := &App{dir: t.TempDir()}
	if err := a.save("projects", []Project{{ID: "one"}, {ID: "two"}}); err != nil {
		t.Fatal(err)
	}
	_, err := a.vaultAction(vaultRequest{Op: "create", Passphrase: fakePass})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { a.vaultAction(vaultRequest{Op: "lock"}) })
	return a
}
func TestVaultPersistenceGrantsAndLock(t *testing.T) {
	a := freshVault(t)
	const user, password = "synthetic-account", "synthetic-password"
	res, err := a.vaultAction(vaultRequest{Op: "add", Site: "https://Test.example:443/path", Username: user, Password: password})
	if err != nil || len(res.Logins) != 1 {
		t.Fatalf("expected a login: %v", err)
	}
	id := res.Logins[0].ID
	const site = "https://test.example"
	if res.Logins[0].Site != site || a.loginGranted("one", id, site) {
		t.Fatal("unapproved grant or origin")
	}
	for _, project := range []string{"one", "two"} {
		if _, err := a.vaultAction(vaultRequest{Op: "grant", LoginID: id, ProjectID: project}); err != nil {
			t.Fatal(err)
		}
	}
	if !a.loginGranted("one", id, site) || !a.loginGranted("two", id, site) {
		t.Fatal("expected independent project grants")
	}
	calls := 0
	fill := func(u, p string) error {
		calls++
		if u != user || p != password {
			t.Error("unexpected credential")
		}
		return nil
	}
	for _, wrong := range []string{"http://test.example", "https://test.example:444", "https://test.example.attacker.test", "https://bad@test.example", "https://test.example."} {
		if a.withLogin("one", id, wrong, fill) == nil {
			t.Error("unexpected origin accepted")
		}
	}
	if a.withLogin("missing", id, site, fill) == nil || calls != 0 {
		t.Fatal("unknown project or site reached fill")
	}
	if err := a.withLogin("one", id, site, fill); err != nil || calls != 1 {
		t.Fatalf("expected approved fill: %v", err)
	}
	if _, err := a.vaultAction(vaultRequest{Op: "revoke", LoginID: id, ProjectID: "one"}); err != nil {
		t.Fatal(err)
	}
	if a.withLogin("one", id, site, fill) == nil || calls != 1 || !a.loginGranted("two", id, site) {
		t.Fatal("revocation not isolated")
	}
	a.vault.mu.Lock()
	a.vault.deadline = time.Now().Add(-time.Second)
	a.vault.mu.Unlock()
	if !errors.Is(a.withLogin("two", id, site, fill), errVaultLocked) || calls != 1 {
		t.Fatal("locked fill")
	}
	if _, err := a.vaultAction(vaultRequest{Op: "unlock", Passphrase: "wrong passphrase"}); err == nil {
		t.Fatal("wrong passphrase accepted")
	}
	if _, err := a.vaultAction(vaultRequest{Op: "unlock", Passphrase: fakePass}); err != nil {
		t.Fatal(err)
	}
	var v sealedVault
	if err := a.load(vaultFile, &v); err != nil {
		t.Fatal(err)
	}
	public, _ := json.Marshal([]any{res, v})
	for _, secret := range []string{user, password, fakePass} {
		if strings.Contains(string(public), secret) {
			t.Fatal("secret in response or storage")
		}
	}
	v.Ciphertext[0] ^= 1
	if err := a.save(vaultFile, v); err != nil {
		t.Fatal(err)
	}
	if a.withLogin("two", id, site, fill) == nil || calls != 1 {
		t.Fatal("tampering accepted")
	}
}
func TestVaultNoInsecureFallback(t *testing.T) {
	keyring.MockInitWithError(errors.New("blocked"))
	defer keyring.MockRestore()
	a := &App{dir: t.TempDir()}
	if _, err := a.vaultAction(vaultRequest{Op: "create", Passphrase: fakePass}); !errors.Is(err, errKeychain) {
		t.Fatal("unexpected fallback")
	}
	if err := a.putSecret("provider", "synthetic API key"); err == nil {
		t.Fatal("insecure provider storage")
	}
	out, err := a.vaultAction(vaultRequest{})
	if err != nil || out.Exists {
		t.Fatal("unexpected file created")
	}
}
func TestVaultSelectiveImport(t *testing.T) {
	a := freshVault(t)
	const csv = "\ufeffname,url,username,password,notes,otp\r\nExample,https://demo.test,private-user,\"fake,password\",private-note,seed000\r\nAnother,https://demo.test,private-user,different-pass,,\r\nErr,https://invalid.test,,,,\r\nMalformed,url\r\n"
	preview, err := a.vaultAction(vaultRequest{Op: "preview", CSV: csv})
	if err != nil {
		t.Fatal(err)
	}
	p := preview.Preview
	if len(p.Rows) != 4 || p.Rows[1].Duplicate != 2 || p.Rows[2].Error == "" || p.Rows[3].Row != 5 {
		t.Fatal("preview missing duplicates or row diagnostics")
	}
	payload, _ := json.Marshal(preview)
	for _, s := range []string{"private-user", "private-note", "fake,password", "seed000", "different-pass"} {
		if strings.Contains(string(payload), s) {
			t.Fatal("sensitive preview")
		}
	}
	q := vaultRequest{Op: "import", PreviewID: p.ID, Rows: []int{2, 3}}
	if _, err := a.vaultAction(q); err == nil {
		t.Fatal("allowed two rows for the same account")
	}
	q.Rows = []int{2}
	first, err := a.vaultAction(q)
	if err != nil || first.Imported != 1 || len(first.Logins) != 1 || len(first.Logins[0].Projects) != 0 {
		t.Fatal("bad selection")
	}
	if _, err := a.vaultAction(vaultRequest{Op: "grant", LoginID: first.Logins[0].ID, ProjectID: "one"}); err != nil {
		t.Fatal(err)
	}
	preview, err = a.vaultAction(vaultRequest{Op: "preview", CSV: csv})
	if err != nil || !preview.Preview.Rows[0].Existing {
		t.Fatal("missing existing login")
	}
	q.PreviewID = preview.Preview.ID
	if _, err := a.vaultAction(q); err == nil {
		t.Fatal("replaced without explicit approval")
	}
	q.Replace = []int{2}
	second, err := a.vaultAction(q)
	if err != nil || len(second.Logins) != 1 || second.Logins[0].ID == first.Logins[0].ID || len(second.Logins[0].Projects) != 0 {
		t.Fatal("replacement kept stale grants")
	}
	var v sealedVault
	if err := a.load(vaultFile, &v); err != nil {
		t.Fatal(err)
	}
	book, err := v.read(a.vault.key)
	if err != nil || book.Accounts[0].Password != "fake,password" {
		t.Fatal("incorrect CSV quoting")
	}
	data, _ := json.Marshal(book)
	if strings.Contains(string(data), "private-note") || strings.Contains(string(data), "seed000") {
		t.Fatal("import retained additional fields")
	}
}
func TestVaultExportHeaders(t *testing.T) {
	for _, header := range []string{"url,username,password", "URL,Username,Password", "website,username,password", "login_uri,login_username,login_password", "urls,username,password"} {
		p, err := previewCSV(header+"\nhttps://test.example,user,fiction", loginBook{})
		if err != nil || len(p.Rows) != 1 || p.Rows[0].Error != "" {
			t.Errorf("unsupported header %s", header)
		}
	}
}

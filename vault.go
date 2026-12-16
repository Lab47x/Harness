package main

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/zalando/go-keyring"
)

const (
	vaultFile = "logins.enc"
	vaultIdle = 5 * time.Minute
)

var (
	errKeychain     = errors.New("Unlock the operating system key store to use secure storage. No unprotected copy will be saved.")
	errVaultLocked  = errors.New("Vault locked. Unlock it in Logins.")
	errVaultDenied  = errors.New("Sign-in was blocked. Recheck the project, account and exact site in Logins.")
	errVaultInvalid = errors.New("Cannot unlock the vault. Check the passphrase and the device key.")
)

// Only opaque identifiers go into OS item names. Provider keys and the vault
// wrapping key are in separate namespaces, even for user-chosen provider IDs.
func (a *App) keychainService() string {
	sum := sha256.Sum256([]byte(a.dir))
	return "Harness-" + hex.EncodeToString(sum[:12])
}
func secretItem(key string) string {
	sum := sha256.Sum256([]byte(key))
	return "provider-" + hex.EncodeToString(sum[:])
}
func (a *App) getSecret(key string) (string, error) {
	s, err := keyring.Get(a.keychainService(), secretItem(key))
	if errors.Is(err, keyring.ErrNotFound) {
		return "", nil
	}
	if err != nil {
		return "", errKeychain
	}
	return s, nil
}
func (a *App) putSecret(key, value string) error {
	service, name := a.keychainService(), secretItem(key)
	if value == "" {
		if err := keyring.Delete(service, name); err != nil && !errors.Is(err, keyring.ErrNotFound) {
			return errKeychain
		}
	} else if err := keyring.Set(service, name, value); err != nil {
		return errKeychain
	}
	return nil
}

type vaultState struct {
	mu       sync.Mutex
	key      []byte
	deadline time.Time
	timer    *time.Timer
	preview  *loginPreview
}

func (s *vaultState) lock() {
	if s.timer != nil {
		s.timer.Stop()
	}
	clear(s.key)
	s.key, s.preview, s.timer = nil, nil, nil
	s.deadline = time.Time{}
}
func (s *vaultState) open() bool {
	if time.Now().Before(s.deadline) && len(s.key) == 32 {
		return true
	}
	s.lock()
	return false
}
func (s *vaultState) touch() {
	s.deadline = time.Now().Round(0).Add(vaultIdle)
	if s.timer != nil {
		s.timer.Stop()
	}
	s.timer = time.AfterFunc(vaultIdle, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if !time.Now().Before(s.deadline) {
			s.lock()
		}
	})
}

type sealedVault struct{ Salt, Ciphertext []byte }
type savedLogin struct {
	ID, Site, Label, Username, Password, Manager string
	Projects                                     []string
}
type loginAudit struct {
	Time    time.Time `json:"time"`
	Event   string    `json:"event"`
	Login   string    `json:"login,omitempty"`
	Project string    `json:"project,omitempty"`
}
type loginBook struct {
	Accounts []savedLogin
	Events   []loginAudit
}

func (b *loginBook) record(event, id, project string) {
	b.Events = append(b.Events, loginAudit{time.Now().UTC(), event, id, project})
	if len(b.Events) > 100 {
		b.Events = b.Events[len(b.Events)-100:]
	}
}
func (b *loginBook) lookup(id string) *savedLogin {
	for i := range b.Accounts {
		if b.Accounts[i].ID == id {
			return &b.Accounts[i]
		}
	}
	return nil
}

// Both the OS-protected device secret and the passphrase are required.
// An existing file must never silently receive a replacement device key.
func (a *App) vaultKey(pass string, salt []byte, create bool) ([]byte, error) {
	service := a.keychainService()
	const item = "login-vault-v1"
	raw, err := keyring.Get(service, item)
	if create && errors.Is(err, keyring.ErrNotFound) {
		k := make([]byte, 32)
		defer clear(k)
		rand.Read(k)
		raw = base64.RawStdEncoding.EncodeToString(k)
		if keyring.Set(service, item, raw) != nil {
			return nil, errKeychain
		}
		raw, err = keyring.Get(service, item)
	}
	if err != nil {
		return nil, errKeychain
	}
	secret, err := base64.RawStdEncoding.DecodeString(raw)
	defer clear(secret)
	if err != nil || len(secret) != 32 {
		return nil, errKeychain
	}
	mac := hmac.New(sha256.New, secret)
	mac.Write(salt)
	return pbkdf2.Key(sha256.New, pass, mac.Sum(nil), 600000, 32)
}
func (v sealedVault) aead(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil || len(v.Salt) != 32 {
		return nil, errVaultInvalid
	}
	return cipher.NewGCMWithRandomNonce(block)
}
func (v sealedVault) read(key []byte) (loginBook, error) {
	var b loginBook
	c, err := v.aead(key)
	if err != nil {
		return b, err
	}
	data, err := c.Open(nil, nil, v.Ciphertext, v.Salt)
	defer clear(data)
	if err != nil || json.Unmarshal(data, &b) != nil {
		return b, errVaultInvalid
	}
	return b, nil
}
func (a *App) writeBook(v sealedVault, b loginBook) error {
	c, err := v.aead(a.vault.key)
	if err != nil {
		return err
	}
	data, err := json.Marshal(b)
	if err != nil {
		return err
	}
	defer clear(data)
	v.Ciphertext = c.Seal(nil, nil, data, v.Salt)
	if a.save(vaultFile, v) != nil {
		return errors.New("Could not save the encrypted vault. Check storage and try again.")
	}
	return nil
}

type publicLogin struct {
	ID       string   `json:"id"`
	Site     string   `json:"site"`
	Label    string   `json:"label"`
	User     string   `json:"user"`
	Manager  string   `json:"manager"`
	Projects []string `json:"projects"`
}
type vaultRequest struct {
	Op, Passphrase, Label, Manager, Site, Username, Password, LoginID, ProjectID string
	CSV, PreviewID                                                               string
	Rows, Replace                                                                []int
}
type vaultResponse struct {
	Exists   bool          `json:"exists"`
	Open     bool          `json:"open"`
	Expires  int64         `json:"expires,omitempty"`
	Logins   []publicLogin `json:"logins,omitempty"`
	Events   []loginAudit  `json:"events,omitempty"`
	Preview  *loginPreview `json:"preview,omitempty"`
	Imported int           `json:"imported,omitempty"`
}

func (a *App) registerVault(m *http.ServeMux) {
	m.HandleFunc("/api/vault", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var q vaultRequest
		if r.Method == http.MethodPost {
			r.Body = http.MaxBytesReader(w, r.Body, 12<<20)
			if decode(r, &q) != nil {
				fail(w, errors.New("Invalid request or export too large. Use a CSV under 8 MB."))
				return
			}
		} else if r.Method != http.MethodGet {
			w.WriteHeader(405)
			return
		}
		reply, err := a.vaultAction(q)
		if err != nil {
			fail(w, err)
			return
		}
		jsonOut(w, reply)
	})
}
func (a *App) vaultAction(q vaultRequest) (out vaultResponse, err error) {
	s := &a.vault
	s.mu.Lock()
	defer s.mu.Unlock()
	if q.Op == "lock" {
		s.lock()
	}
	var v sealedVault
	if a.load(vaultFile, &v) != nil {
		return out, errVaultInvalid
	}
	out.Exists = v.Salt != nil || v.Ciphertext != nil
	if q.Op == "create" || q.Op == "unlock" {
		create := q.Op == "create"
		if create == out.Exists {
			return out, errors.New("Vault status changed. Reopen Logins.")
		}
		if len(q.Passphrase) > 4096 || utf8.RuneCountInString(strings.TrimSpace(q.Passphrase)) < 12 {
			return out, errors.New("Use a vault passphrase of at least 12 characters.")
		}
		s.lock()
		if create {
			v.Salt = make([]byte, 32)
			rand.Read(v.Salt)
		}
		key, err := a.vaultKey(q.Passphrase, v.Salt, create)
		if err != nil {
			return out, err
		}
		s.key = key
		if create {
			if err = a.writeBook(v, loginBook{}); err != nil {
				s.lock()
				return out, err
			}
			if a.load(vaultFile, &v) != nil {
				s.lock()
				return out, errVaultInvalid
			}
			out.Exists = true
		}
		s.touch()
	}
	if !s.open() {
		if q.Op == "" || q.Op == "lock" {
			return out, nil
		}
		return out, errVaultLocked
	}
	b, err := v.read(s.key)
	if err != nil {
		s.lock()
		return out, err
	}
	changed := true
	switch q.Op {
	case "":
		changed = false
	case "unlock", "create":
		b.record(q.Op, "", "")
	case "add":
		site, err := loginSite(q.Site)
		if err != nil {
			return out, err
		}
		label, user := strings.TrimSpace(q.Label), strings.TrimSpace(q.Username)
		if len(label) > 128 || (q.Manager != "" && label == "") {
			return out, errors.New("Enter an account label of up to 128 characters.")
		}
		if q.Manager != "" {
			if !slices.Contains([]string{"1Password", "Bitwarden", "Browser", "Other"}, q.Manager) || user != "" || q.Password != "" {
				return out, errors.New("External sign-in stores only an account label and site.")
			}
		} else if !validLogin(user, q.Password) {
			return out, errors.New("Enter a username and password.")
		}
		account := savedLogin{ID: uid(), Site: site, Username: user, Label: label, Password: q.Password, Manager: q.Manager}
		for _, old := range b.Accounts {
			if old.pair() == account.pair() {
				return out, errors.New("This login already exists. Update its password or remove it first.")
			}
		}
		b.Accounts = append(b.Accounts, account)
		b.record("add", account.ID, "")
	case "preview":
		s.preview = nil
		p, err := previewCSV(q.CSV, b)
		if err != nil {
			return out, err
		}
		s.preview, out.Preview, changed = p, p, false
	case "discard":
		s.preview, changed = nil, false
	case "import":
		count, err := b.importCSV(s.preview, q)
		if err != nil {
			return out, err
		}
		out.Imported = count
	case "grant", "revoke", "delete", "update":
		login := b.lookup(q.LoginID)
		if login == nil {
			return out, errVaultDenied
		}
		switch q.Op {
		case "delete":
			b.Accounts = slices.DeleteFunc(b.Accounts, func(l savedLogin) bool { return l.ID == q.LoginID })
		case "update":
			if login.Manager != "" || !validLogin(login.Username, q.Password) {
				return out, errors.New("Enter a new password for a local login.")
			}
			login.Password = q.Password
			login.Projects = nil
		case "grant":
			project, err := a.project(q.ProjectID)
			if err != nil || project.ID == "" || project.ID != q.ProjectID {
				return out, errVaultDenied
			}
			if !slices.Contains(login.Projects, q.ProjectID) {
				login.Projects = append(login.Projects, q.ProjectID)
			}
		case "revoke":
			login.Projects = slices.DeleteFunc(login.Projects, func(id string) bool { return id == q.ProjectID })
		}
		b.record(q.Op, q.LoginID, q.ProjectID)
	default:
		return out, errors.New("Unknown vault action.")
	}
	if changed {
		if err = a.writeBook(v, b); err != nil {
			return out, err
		}
		s.preview = nil
	}
	if q.Op != "" {
		s.touch()
	}
	out.Open = true
	out.Expires = s.deadline.UnixMilli()
	for _, l := range b.Accounts {
		out.Logins = append(out.Logins, publicLogin{l.ID, l.Site, l.Label, maskLogin(l.Username), l.Manager, l.Projects})
	}
	out.Events = b.Events
	return out, nil
}

// The browser supplies its observed origin, never one asserted by a model.
// Recheck the grant while serializing the private handoff with revocations.
// The callback must return promptly and must not re-enter the vault.
func (a *App) withLogin(projectID, loginID, actualOrigin string, fill func(username, password string) error) error {
	return a.checkLogin(projectID, loginID, actualOrigin, fill)
}
func (a *App) loginGranted(projectID, loginID, actualOrigin string) bool {
	return a.checkLogin(projectID, loginID, actualOrigin, nil) == nil
}
func (a *App) checkLogin(projectID, loginID, actualOrigin string, fill func(string, string) error) error {
	s := &a.vault
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.open() {
		return errVaultLocked
	}
	var v sealedVault
	if a.load(vaultFile, &v) != nil {
		return errVaultInvalid
	}
	b, err := v.read(s.key)
	if err != nil {
		s.lock()
		return err
	}
	account := b.lookup(loginID)
	origin, siteErr := loginSite(actualOrigin)
	p, err := a.project(projectID)
	if siteErr != nil || err != nil || p.ID == "" || projectID != p.ID || account == nil || origin != account.Site || !slices.Contains(account.Projects, projectID) {
		if fill != nil {
			b.record("denied", "", "")
			if err := a.writeBook(v, b); err != nil {
				return err
			}
		}
		return errVaultDenied
	}
	if fill == nil {
		return nil
	}
	if account.Manager != "" {
		return errors.New("Complete sign-in privately in the paired browser with your password manager.")
	}
	b.record("allow fill", loginID, projectID)
	if err := a.writeBook(v, b); err != nil {
		return err
	}
	if fill(account.Username, account.Password) != nil {
		b.record("fill failed", loginID, projectID)
		if err := a.writeBook(v, b); err != nil {
			return err
		}
		return errors.New("Fill failed. Check the paired tab, site and login form.")
	}
	b.record("filled", loginID, projectID)
	return a.writeBook(v, b)
}

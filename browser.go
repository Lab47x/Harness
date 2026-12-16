package main

import (
	"crypto/rand"
	"encoding/base32"
	"errors"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

// A pairing is scoped to one project, one extension socket and one document.
// The extension pins the browser's documentId. Neither side persists page data.
type pairedTab struct {
	conn      *websocket.Conn
	origin    string
	done      chan struct{}
	ack       chan fillReply
	writeMu   sync.Mutex
	mu        sync.Mutex
	selection string
	login     string
	grant     previewGrant
	studio    studioPermission
}
type fillReply struct {
	Request string
	OK      bool
}
type tabInvitation struct {
	id, name string
	expires  time.Time
}
type browserBridge struct {
	sync.Mutex
	ln      net.Listener
	tabs    map[string]*pairedTab
	invites map[string]tabInvitation
	closed  bool
}

var (
	extOrigin      = regexp.MustCompile(`^chrome-extension://[a-p]{32}$`)
	profileID      = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)
	privateExcerpt = regexp.MustCompile(`(?i)(password|passphrase|passcode|recovery|verification|authenticat|one[ -]?time|api[ _-]?key|access[ _-]?token|private[ _-]?key|authorization|bearer|secret|session|cookie|otpauth|\b(otp|pin|cvv|cvc|token|totp|security code|backup code)\b|https?://|[a-z0-9_+/=-]{24,}|\p{N}{4,}|(\p{N}[ -]?){6,}|[\x{200b}-\x{200f}\x{202a}-\x{202e}\x{2066}-\x{2069}]|[[:xdigit:]]{8}-[[:xdigit:]]{4}-|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f])`)
	errPair        = errors.New("Pair the active tab with this project first.")
)

func (b *browserBridge) close() {
	b.Lock()
	defer b.Unlock()
	b.closed = true
	if b.ln != nil {
		b.ln.Close()
	}
	for id := range b.tabs {
		b.disconnect(id)
	}
	clear(b.invites)
}

// Called with the bridge lock held. Closing a socket immediately interrupts
// any in-flight handoff, including one waiting for a fill confirmation.
func (b *browserBridge) disconnect(id string) {
	if t := b.tabs[id]; t != nil {
		delete(b.tabs, id)
		t.conn.Close()
		t.mu.Lock()
		t.revokeLocked()
		t.clearStudioLocked()
		t.mu.Unlock()
	}
	for key, invite := range b.invites {
		if invite.id == id {
			delete(b.invites, key)
		}
	}
}

func browserOrigin(raw string) (string, error) {
	u, err := url.Parse(raw)
	invalid := errors.New("Enter an HTTPS page or a local development URL.")
	if err != nil || len(raw) > 8192 || strings.ContainsAny(raw, "\\\r\n\t ") || u.Hostname() == "" || u.User != nil {
		return "", invalid
	}
	if u.Scheme == "https" {
		return loginSite(raw)
	}
	if u.Scheme != "http" || (!strings.EqualFold(u.Hostname(), "localhost") && !net.ParseIP(u.Hostname()).IsLoopback()) {
		return "", invalid
	}
	// Reuse HTTPS hostname validation without conflating ports 80 and 443.
	if _, err := loginSite("https://" + u.Host); err != nil {
		return "", invalid
	}
	host := strings.ToLower(u.Hostname())
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	if port := u.Port(); port != "" {
		n, _ := strconv.Atoi(port)
		if n != 80 {
			host += ":" + strconv.Itoa(n)
		}
	}
	return "http://" + host, nil
}

func (a *App) browserProfile(id string) (string, error) {
	if !profileID.MatchString(id) || !filepath.IsLocal(id) {
		return "", errPair
	}
	root, err := filepath.Abs(a.dir)
	if err != nil {
		return "", err
	}
	root, err = filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	for _, segment := range []string{"browsers", id} {
		root = filepath.Join(root, segment)
		if err = os.Mkdir(root, 0700); err != nil && !os.IsExist(err) {
			return "", err
		}
		info, err := os.Lstat(root)
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("The project browser needs a dedicated local directory.")
		}
	}
	return root, nil
}
func (a *App) openProfile(id, raw string) error {
	if _, err := browserOrigin(raw); err != nil {
		return err
	}
	// Chrome takes the initial URL as a process argument. Avoid credential
	// links, even when the user pastes one into the address field.
	u, _ := url.Parse(raw)
	if privateExcerpt.MatchString(u.RawQuery+" "+u.Fragment) || strings.Contains(strings.ToLower(u.RawQuery), "code=") {
		return errors.New("Open the site without private parameters and finish sign-in in the browser.")
	}
	dir, err := a.browserProfile(id)
	if err != nil {
		return err
	}
	bins := []string{"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "google-chrome", "chromium", "chromium-browser", "microsoft-edge"}
	for _, root := range []string{os.Getenv("PROGRAMFILES"), os.Getenv("PROGRAMFILES(X86)"), os.Getenv("LOCALAPPDATA")} {
		if root != "" {
			bins = append(bins, filepath.Join(root, "Google", "Chrome", "Application", "chrome.exe"), filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe"))
		}
	}
	for _, bin := range bins {
		path, err := exec.LookPath(bin)
		if err != nil || !filepath.IsAbs(path) {
			continue
		}
		cmd := exec.Command(path, "--user-data-dir="+dir, "--no-first-run", "--no-default-browser-check", "--new-window", raw)
		cmd.Dir = dir
		if err = cmd.Start(); err != nil {
			return err
		}
		go cmd.Wait()
		return nil
	}
	return errors.New("Chrome, Edge or Chromium is needed to open a dedicated profile.")
}

// Explicitly pin the wire format, independent of future crypto/rand.Text sizes.
func (b *browserBridge) pair(p Project) (string, error) {
	b.Lock()
	defer b.Unlock()
	if b.closed {
		return "", errPair
	}
	if b.ln == nil {
		ln, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return "", err
		}
		b.ln = ln
		b.tabs = map[string]*pairedTab{}
		b.invites = map[string]tabInvitation{}
		srv := http.Server{Handler: http.HandlerFunc(b.connect), ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 10 * time.Second, MaxHeaderBytes: 8192}
		go srv.Serve(ln)
	}
	now := time.Now()
	for key, invite := range b.invites {
		if invite.id == p.ID || !now.Before(invite.expires) {
			delete(b.invites, key)
		}
	}
	var secret [32]byte
	rand.Read(secret[:])
	key := base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(secret[:])
	b.invites[key] = tabInvitation{p.ID, p.Name, now.Add(2 * time.Minute)}
	return strconv.Itoa(b.ln.Addr().(*net.TCPAddr).Port) + "." + key, nil
}

func (t *pairedTab) send(v any) error {
	t.writeMu.Lock()
	defer t.writeMu.Unlock()
	t.conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
	return t.conn.WriteJSON(v)
}

func (b *browserBridge) connect(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/pair" || r.URL.RawQuery != "" || r.Host != b.ln.Addr().String() {
		http.NotFound(w, r)
		return
	}
	up := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool {
		return len(r.Header.Values("Origin")) == 1 && extOrigin.MatchString(r.Header.Get("Origin"))
	}}
	c, err := up.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer c.Close()
	c.SetReadLimit(32768)
	c.SetReadDeadline(time.Now().Add(5 * time.Second))
	var hello struct{ Key, Origin string }
	if c.ReadJSON(&hello) != nil {
		return
	}
	origin, err := browserOrigin(hello.Origin)
	if err != nil || origin != hello.Origin {
		return
	}
	t := &pairedTab{conn: c, origin: origin, ack: make(chan fillReply, 1), done: make(chan struct{})}
	b.Lock()
	invite, ok := b.invites[hello.Key]
	delete(b.invites, hello.Key)
	if !ok || b.closed || !time.Now().Before(invite.expires) {
		b.Unlock()
		return
	}
	if t.send(map[string]string{"action": "connected", "project": invite.name, "origin": origin}) != nil {
		b.Unlock()
		return
	}
	id := invite.id
	b.disconnect(id)
	b.tabs[id] = t
	b.Unlock()
	defer func() {
		close(t.done)
		b.Lock()
		defer b.Unlock()
		t.mu.Lock()
		t.revokeLocked()
		t.mu.Unlock()
		if b.tabs[id] == t {
			delete(b.tabs, id)
		}
	}()
	for {
		var msg struct {
			Action, Origin, Request, Text   string
			Channel, State, VideoID, Reason string
			Report                          *layoutReport
			Path                            string
			OK, Links                       bool
		}
		c.SetReadDeadline(time.Now().Add(50 * time.Second))
		if c.ReadJSON(&msg) != nil {
			return
		}
		switch msg.Action {
		case "alive":
			continue
		case "studio-allow", "studio-revoke", "studio-reply":
			if msg.Origin != origin || t.studioMessage(msg.Action, msg.Request, msg.Channel, studioResponse{msg.State, msg.VideoID, msg.Reason}) != nil {
				return
			}
		case "allow", "reader-allow", "revoke", "layout", "reader-report":
			if msg.Origin != origin || len(msg.Request) > 80 || t.grantEvent(msg.Action, msg.Request, msg.OK, msg.Links, previewResponse{msg.Report, msg.Text, msg.Path}) != nil {
				return
			}
		case "filled":
			if msg.Origin != origin || msg.Request == "" {
				return
			}
			select {
			case t.ack <- fillReply{msg.Request, msg.OK}:
			default:
				return
			}
		case "share":
			if msg.Origin != origin || msg.Request == "" || len(msg.Request) > 80 {
				return
			}
			t.mu.Lock()
			text := strings.TrimSpace(msg.Text)
			ok := t.login == "" && text != "" && utf8.RuneCountInString(text) <= 2000 && !privateExcerpt.MatchString(text)
			if ok {
				t.selection = text
			}
			t.mu.Unlock()
			if t.send(map[string]any{"action": "shared", "request": msg.Request, "ok": ok}) != nil {
				return
			}
		default:
			return
		}
	}
}

func (t *pairedTab) fill(login, user, password string) error {
	t.mu.Lock()
	if t.login != "" || t.studioAllowedLocked() {
		t.mu.Unlock()
		return errPair
	}
	// From here on this tab stays private. No more text sharing until the
	// user explicitly pairs the post-sign-in document.
	t.revokeLocked()
	t.login = login
	t.selection = ""
	t.mu.Unlock()
	request := uid()
	if err := t.send(map[string]string{"action": "fill", "origin": t.origin, "request": request, "username": user, "password": password}); err != nil {
		return err
	}
	select {
	case reply := <-t.ack:
		if reply.Request == request && reply.OK {
			return nil
		}
	case <-time.After(4 * time.Second):
	case <-t.done:
	}
	return errors.New("Check the selected sign-in form.")
}

// A revoked or locked account cannot keep a tab accessible to the project.
func (a *App) authorizedTab(id string) *pairedTab {
	b := &a.bridge
	b.Lock()
	t := b.tabs[id]
	b.Unlock()
	if t == nil {
		return nil
	}
	t.mu.Lock()
	login := t.login
	t.mu.Unlock()
	if login != "" && !a.loginGranted(id, login, t.origin) {
		b.Lock()
		if b.tabs[id] == t {
			b.disconnect(id)
		}
		b.Unlock()
		return nil
	}
	return t
}
func (a *App) registerBrowser(m *http.ServeMux) {
	handle := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var x struct{ ProjectID, Action, URL, LoginID string }
		if err := decode(r, &x); err != nil {
			fail(w, err)
			return
		}
		p, err := a.project(x.ProjectID)
		if err != nil {
			fail(w, err)
			return
		}
		b := &a.bridge
		if r.URL.Path == "/api/browser/fill" {
			t := a.authorizedTab(p.ID)
			if t == nil {
				fail(w, errPair)
				return
			}
			err = a.withLogin(p.ID, x.LoginID, t.origin, func(user, pass string) error {
				if err := t.fill(x.LoginID, user, pass); err != nil {
					t.conn.Close()
					return err
				}
				return nil
			})
			if err != nil {
				fail(w, err)
				return
			}
			jsonOut(w, true)
			return
		}
		out := map[string]string{}
		switch x.Action {
		case "open":
			err = a.openProfile(p.ID, x.URL)
		case "pair":
			out["code"], err = b.pair(p)
		case "disconnect":
			b.Lock()
			b.disconnect(p.ID)
			b.Unlock()
		case "revoke":
			if t := a.authorizedTab(p.ID); t != nil {
				t.mu.Lock()
				t.revokeLocked()
				if t.send(map[string]string{"action": "revoked"}) != nil {
					t.conn.Close()
				}
				t.mu.Unlock()
			}
		case "status", "", "clear":
		default:
			err = errors.New("Unknown browser action.")
		}
		if err != nil {
			fail(w, err)
			return
		}
		if t := a.authorizedTab(p.ID); t != nil {
			b.Lock()
			if b.tabs[p.ID] == t {
				t.mu.Lock()
				if x.Action == "clear" {
					t.selection = ""
				}
				out["origin"] = t.origin
				out["title"] = strings.SplitN(t.origin, "://", 2)[1]
				out["selection"] = t.selection
				if t.studioAllowedLocked() {
					out["studioChannel"] = t.studio.channel
					out["studioGrant"] = t.studio.id
					out["studioUntil"] = t.studio.expires.UTC().Format(time.RFC3339)
				}
				if t.allowedLocked() {
					out["automation"] = "true"
					out["automationUntil"] = t.grant.until.UTC().Format(time.RFC3339)
					if t.grant.reader {
						out["reading"] = "true"
						out["readingRemaining"] = strconv.Itoa(t.grant.remaining)
						out["readingLinks"] = strconv.FormatBool(t.grant.links)
					}
				}
				if t.login != "" {
					out["private"] = "true"
				}
				t.mu.Unlock()
			}
			b.Unlock()
		}
		jsonOut(w, out)
	}
	m.HandleFunc("/api/browser", handle)
	m.HandleFunc("/api/browser/fill", handle)
}

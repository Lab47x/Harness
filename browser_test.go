package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestBrowserPairingIsolation(t *testing.T) {
	a := freshVault(t)
	defer a.bridge.close()
	m := http.NewServeMux()
	a.registerBrowser(m)
	post := func(endpoint, body string, ok bool) map[string]string {
		t.Helper()
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest("POST", endpoint, strings.NewReader(body)))
		if (w.Code == 200) != ok {
			t.Fatalf("%s returned %d %s", endpoint, w.Code, w.Body.String())
		}
		var data map[string]string
		_ = json.Unmarshal(w.Body.Bytes(), &data)
		return data
	}
	call := func(action, project string) map[string]string {
		return post("/api/browser", `{"action":"`+action+`","projectId":"`+project+`"}`, true)
	}
	code := func() string {
		code := call("pair", "one")["code"]
		if !regexp.MustCompile(`^[1-9]\d{3,4}\.[A-Z2-7]{52}$`).MatchString(code) {
			t.Fatal("extension and server code format mismatch")
		}
		return code
	}
	const origin = "https://studio.example"
	const extension = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	ws := func(code, from, site string, ok bool) *websocket.Conn {
		t.Helper()
		port, key, _ := strings.Cut(code, ".")
		dialer := websocket.Dialer{HandshakeTimeout: 3 * time.Second}
		c, resp, err := dialer.Dial("ws://127.0.0.1:"+port+"/pair", http.Header{"Origin": []string{from}})
		if err != nil {
			if resp != nil {
				resp.Body.Close()
			}
			if ok {
				t.Fatal(err)
			}
			return nil
		}
		c.SetReadDeadline(time.Now().Add(3 * time.Second))
		if err = c.WriteJSON(map[string]string{"key": key, "origin": site, "title": "private-title"}); err != nil {
			t.Fatal(err)
		}
		var reply map[string]string
		err = c.ReadJSON(&reply)
		if ok {
			if err != nil || reply["action"] != "connected" || reply["origin"] != site {
				t.Fatalf("connect: %v", err)
			}
		} else {
			if err == nil {
				t.Fatal("invalid handshake accepted")
			}
			c.Close()
		}
		return c
	}
	expired := code()
	_, expiredKey, _ := strings.Cut(expired, ".")
	a.bridge.Lock()
	invitation := a.bridge.invites[expiredKey]
	invitation.expires = time.Now().Add(-time.Minute)
	a.bridge.invites[expiredKey] = invitation
	a.bridge.Unlock()
	ws(expired, extension, origin, false)
	old, current := code(), code()
	ws(old, extension, origin, false)
	ws(current, "https://evil.example", origin, false)
	ws(current, extension, origin+"/path", false)
	c := ws(current, extension, origin, true)
	defer c.Close()
	ws(current, extension, origin, false)
	if len(call("status", "two")) != 0 {
		t.Fatal("second project sees paired tab")
	}
	share := func(text string, ok bool) {
		if err := c.WriteJSON(map[string]string{"action": "share", "origin": origin, "request": "nonce", "text": text}); err != nil {
			t.Fatal(err)
		}
		var ack struct{ OK bool }
		if err := c.ReadJSON(&ack); err != nil || ack.OK != ok {
			t.Fatalf("share unexpected %v", err)
		}
	}
	share("Session ID: private", false)
	share("Example 123456", false)
	share(strings.Repeat("a ", 1500), false)
	share("Page heading", true)
	s := call("status", "one")
	if s["title"] == "private-title" || s["selection"] != "Page heading" || s["origin"] != origin {
		t.Fatal(s)
	}
	if call("clear", "one")["selection"] != "" {
		t.Fatal("failed to clear")
	}
	share("A new passage", true)
	res, err := a.vaultAction(vaultRequest{Op: "add", Site: origin, Username: "fixture", Password: "only-for-testing"})
	if err != nil {
		t.Fatal(err)
	}
	login := res.Logins[0].ID
	fill := `{"projectId":"one","loginId":"` + login + `"}`
	post("/api/browser/fill", fill, false)
	if _, err := a.vaultAction(vaultRequest{Op: "grant", LoginID: login, ProjectID: "one"}); err != nil {
		t.Fatal(err)
	}
	fillDone := make(chan int, 1)
	go func() {
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest("POST", "/api/browser/fill", strings.NewReader(fill)))
		fillDone <- w.Code
	}()
	var handoff map[string]string
	if err := c.ReadJSON(&handoff); err != nil {
		t.Fatal(err)
	}
	if handoff["action"] != "fill" || handoff["origin"] != origin || handoff["request"] == "" || handoff["username"] != "fixture" || handoff["password"] != "only-for-testing" {
		t.Fatal("wrong handoff")
	}
	if err := c.WriteJSON(map[string]any{"action": "filled", "request": handoff["request"], "origin": origin, "ok": true}); err != nil {
		t.Fatal(err)
	}
	if <-fillDone != 200 {
		t.Fatal("failed authorized fill")
	}
	if s := call("status", "one"); s["private"] != "true" || s["selection"] != "" {
		t.Fatal("unexpected sharing after fill")
	}
	share("Still private", false)
	if _, err := a.vaultAction(vaultRequest{Op: "revoke", LoginID: login, ProjectID: "one"}); err != nil {
		t.Fatal(err)
	}
	if len(call("status", "one")) != 0 {
		t.Fatal("still connected after revocation")
	}
	token := code()
	call("disconnect", "one")
	ws(token, extension, origin, false)
}
func TestBrowserProfileSeparation(t *testing.T) {
	a := &App{dir: t.TempDir()}
	one, err := a.browserProfile("one")
	if err != nil {
		t.Fatal(err)
	}
	two, err := a.browserProfile("two")
	if err != nil || one == two {
		t.Fatal("profiles overlap")
	}
	if again, err := a.browserProfile("one"); err != nil || again != one {
		t.Fatal("missing prior profile")
	}
	if _, err := a.browserProfile("../two"); err == nil {
		t.Fatal("accepted escaping project id")
	}
	if err := os.Symlink(one, filepath.Join(a.dir, "browsers", "other")); err == nil {
		if _, err := a.browserProfile("other"); err == nil {
			t.Fatal("accepted linked profile")
		}
	}
	for _, url := range []string{"http://example.test", "https://user:pw@example.test", "http://localhost.example.test", "file:///etc/hosts", "https://exa%0dmple.com", "https://bad:65536"} {
		if _, err := browserOrigin(url); err == nil {
			t.Error("accepted", url)
		}
	}
	for _, url := range []string{"http://localhost:443", "http://127.0.0.1:9000", "http://[::1]:8181", "https://studio.example:8080"} {
		if got, err := browserOrigin(url); err != nil || got != url {
			t.Errorf("origin %s mismatch %s (%v)", url, got, err)
		}
	}
}

func TestBrowserBoundedLocalActions(t *testing.T) {
	a := &App{dir: t.TempDir()}
	projects := []Project{{ID: "demo", Name: "Demo"}, {ID: "other", Name: "Other"}}
	if err := a.save("projects", projects); err != nil {
		t.Fatal(err)
	}
	defer a.bridge.close()
	m := http.NewServeMux()
	a.registerBrowser(m)
	call := func(action string) map[string]string {
		t.Helper()
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest("POST", "/api/browser", strings.NewReader(`{"projectId":"demo","action":"`+action+`"}`)))
		var data map[string]string
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &data) != nil {
			t.Fatal(w.Code, w.Body.String())
		}
		return data
	}
	connect := func(origin string) *websocket.Conn {
		t.Helper()
		code := call("pair")["code"]
		port, key, _ := strings.Cut(code, ".")
		dialer := websocket.Dialer{HandshakeTimeout: 2 * time.Second}
		c, _, err := dialer.Dial("ws://127.0.0.1:"+port+"/pair", http.Header{"Origin": []string{"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}})
		if err != nil {
			t.Fatal(err)
		}
		c.SetReadDeadline(time.Now().Add(5 * time.Second))
		if err := c.WriteJSON(map[string]string{"key": key, "origin": origin}); err != nil {
			t.Fatal(err)
		}
		var connected map[string]string
		if c.ReadJSON(&connected) != nil || connected["action"] != "connected" {
			t.Fatal("pair failed")
		}
		return c
	}
	const token = "00000000-0000-4000-8000-000000000000"
	grant := func(c *websocket.Conn, origin string, want bool) {
		t.Helper()
		if err := c.WriteJSON(map[string]string{"action": "allow", "origin": origin, "request": token}); err != nil {
			t.Fatal(err)
		}
		var got struct {
			Action string
			OK     bool
			Until  int64
		}
		if c.ReadJSON(&got) != nil || got.Action != "allowed" || got.OK != want {
			t.Fatal("unexpected grant response")
		}
		if want && (got.Until <= time.Now().UnixMilli() || got.Until > time.Now().Add(previewTTL).UnixMilli()) {
			t.Fatal("invalid grant lifetime")
		}
	}
	const remote = "https://localhost.example.test"
	bad := connect(remote)
	defer bad.Close()
	grant(bad, remote, false)
	if a.browserAvailable("demo") {
		t.Fatal("remote automation allowed")
	}
	const origin = "http://127.0.0.1:4400"
	c := connect(origin)
	defer c.Close()
	ctx := context.Background()
	if _, err := a.localBrowser(ctx, "demo", "inspect"); err == nil {
		t.Fatal("ran without permission")
	}
	grant(c, origin, true)
	if !a.browserAvailable("demo") || a.browserAvailable("other") || call("status")["automation"] != "true" {
		t.Fatal("incorrect project grant")
	}
	if _, err := a.localBrowser(ctx, "other", "inspect"); err == nil {
		t.Fatal("cross-project automation")
	}
	for _, op := range []string{"click", "submit", "text", "javascript", "scroll-down 20", "https://elsewhere.test"} {
		if _, err := a.localBrowser(ctx, "demo", op); err == nil {
			t.Fatalf("unsupported action accepted %q", op)
		}
	}
	cancelCtx, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := a.localBrowser(cancelCtx, "demo", "inspect"); err == nil {
		t.Fatal("cancelled run reached tab")
	}
	type outcome struct {
		text string
		err  error
	}
	invoke := func(op string) (string, <-chan outcome) {
		t.Helper()
		result := make(chan outcome, 1)
		go func() { text, err := a.localBrowser(ctx, "demo", op); result <- outcome{text, err} }()
		var msg map[string]string
		if c.ReadJSON(&msg) != nil || msg["action"] != "local" || msg["origin"] != origin || msg["grant"] != token || msg["operation"] != op || msg["request"] == "" {
			t.Fatal("unexpected command")
		}
		return msg["request"], result
	}
	for _, op := range []string{"inspect", "scroll-down", "scroll-up"} {
		request, result := invoke(op)
		if err := c.WriteJSON(map[string]any{"action": "layout", "origin": origin, "request": request, "ok": true,
			"report": map[string]any{"width": 1234, "height": 900, "overflow": true, "headings": 1, "text": "untrusted-text"},
			"text":   "untrusted-text"}); err != nil {
			t.Fatal(err)
		}
		reply := <-result
		if reply.err != nil || !strings.Contains(reply.text, "1234 × 900") || strings.Contains(reply.text, "untrusted-text") {
			t.Fatal("unsafe layout output", reply)
		}
	}
	_, result := invoke("inspect")
	call("revoke")
	if reply := <-result; reply.err == nil || reply.text != "" || a.browserAvailable("demo") {
		t.Fatal("late reply survived revocation")
	}
	var revoked map[string]string
	if c.ReadJSON(&revoked) != nil || revoked["action"] != "revoked" {
		t.Fatal("extension was not notified")
	}
	grant(c, origin, true)
	tab := a.authorizedTab("demo")
	tab.mu.Lock()
	tab.grant.until = time.Now().Add(-time.Second)
	tab.mu.Unlock()
	if _, err := a.localBrowser(ctx, "demo", "inspect"); err == nil {
		t.Fatal("expired access accepted")
	}
	grant(c, origin, true)
	_, result = invoke("scroll-up")
	if c.WriteJSON(map[string]string{"action": "revoke", "origin": origin}) != nil {
		t.Fatal("cannot revoke")
	}
	if reply := <-result; reply.err == nil || a.browserAvailable("demo") {
		t.Fatal("extension revocation ignored")
	}
	grant(c, origin, true)
	call("disconnect")
	if a.browserAvailable("demo") {
		t.Fatal("access survived disconnect")
	}
}

package main

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestBrowserReadingScope(t *testing.T) {
	for _, origin := range []string{"https://accounts.example.test", "https://studio.youtube.com", "https://mail.example.test", "https://blog.example:444", "http://example.test", "https://example.test/person", "https://person:pw@example.test", "http://127.0.0.1:4488"} {
		if readerOrigin(origin, true) {
			t.Errorf("article access on %s", origin)
		}
	}
	if !readerOrigin("http://127.0.0.1:4488", false) || !readerOrigin("https://docs.example.test", true) {
		t.Fatal("expected reading grant")
	}
	for _, command := range []string{"follow 1", "expand 2", "jump 12", "find easy cooking", "find مرحبا", "scroll-up", "scroll-down", "read"} {
		if !readerCommand(command, true) {
			t.Errorf("rejected %q", command)
		}
	}
	for _, command := range []string{"submit", "click 1", "expand 15", "find 123456", "find https://elsewhere", "find api key", "follow 1", "follow /article", "find escape\nread", "read id"} {
		if readerCommand(command, false) {
			t.Errorf("accepted %q", command)
		}
	}
	for _, path := range []string{"//other.test/article", "/post?key=private", "/visit#other", "/etc/../index", "/post%2Fmore", "/log-out", "/unsubscribe", "/secret", "/cart", "/account", "/view/123456", "/notes.html"} {
		if readerPath(path) {
			t.Errorf("accepted path %q", path)
		}
	}
	if !readerPath("/guides/soil") {
		t.Fatal("public article blocked")
	}
	got := readerArticleText(strings.NewReader(`<html><h1>Green roofs</h1><form><p>Private form</p></form><div hidden><div><p>Hidden</p></div><p>Still hidden</p></div><script>source</script><p>Use <b>ceramic</b> planters</p><p>person@example.test</p><p>Key 123456</p></html>`))
	if got != "Green roofs Use ceramic planters" {
		t.Errorf("unexpected public excerpt %q", got)
	}
}

func TestBrowserReadingLease(t *testing.T) {
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		switch {
		case strings.Contains(prompt, "BrowserEvidence"):
			mockModelText(w, `{"answer":"The article discusses gardening.","memory":"BrowserEvidence"}`)
		case strings.Contains(prompt, "find short phrase"):
			mockModelText(w, `{"browser":"read"}`)
		default:
			mockModelText(w, `{"answer":"No browser"}`)
		}
	})
	p, err := a.project("test")
	if err != nil {
		t.Fatal(err)
	}
	defer a.bridge.close()
	code, err := a.bridge.pair(p)
	if err != nil {
		t.Fatal(err)
	}
	port, key, _ := strings.Cut(code, ".")
	c, _, err := websocket.DefaultDialer.Dial("ws://127.0.0.1:"+port+"/pair", http.Header{"Origin": {"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	const origin = "https://docs.example.test"
	const nonce = "12345678-0000-0000-0000-123456789012"
	send := func(v any) {
		t.Helper()
		if err := c.WriteJSON(v); err != nil {
			t.Fatal(err)
		}
	}
	read := func(action string) map[string]any {
		t.Helper()
		c.SetReadDeadline(time.Now().Add(3 * time.Second))
		var msg map[string]any
		if err := c.ReadJSON(&msg); err != nil || msg["action"] != action {
			t.Fatal(err, msg)
		}
		return msg
	}
	send(map[string]string{"key": key, "origin": origin})
	read("connected")
	if a.projectBrowser(p.ID).Instructions() != "" {
		t.Fatal("pair grants reading automatically")
	}
	allow := func(links bool) browserTool {
		t.Helper()
		send(map[string]any{"action": "reader-allow", "origin": origin, "request": nonce, "links": links})
		if ack := read("allowed"); ack["ok"] != true || ack["reader"] != true || ack["links"] != links {
			t.Fatal("grant mismatch")
		}
		tool := a.projectBrowser(p.ID)
		if !strings.Contains(tool.Instructions(), "find short phrase") || strings.Contains(tool.Instructions(), "follow N") != links {
			t.Fatal("wrong capability")
		}
		return tool
	}
	tool := allow(false)
	if a.projectBrowser("other").Instructions() != "" || a.browserAvailable(p.ID) {
		t.Fatal("access crossed modes or projects")
	}
	if _, err := tool.Run(t.Context(), "follow 1"); err == nil {
		t.Fatal("follow without permission")
	}
	type response struct {
		text string
		err  error
	}
	invoke := func(ctx context.Context, command string) (any, <-chan response) {
		t.Helper()
		done := make(chan response, 1)
		go func() { text, err := tool.Run(ctx, command); done <- response{text, err} }()
		msg := read("reader")
		if msg["operation"] != command || msg["origin"] != origin || msg["grant"] != nonce {
			t.Fatal("bad request scope", msg)
		}
		return msg["request"], done
	}
	reply := func(id any, text, path string) {
		send(map[string]any{"action": "reader-report", "request": id, "origin": origin, "ok": true, "text": text, "path": path})
	}
	if raw, used, err := a.generatePlan(t.Context(), p.ID, "Review", false); err != nil || used || !strings.Contains(raw, "No browser") {
		t.Fatal("disabled planner received browser capabilities")
	}
	if _, err := a.startRun(p.ID, "Summarise the approved browser tab."); err != nil {
		t.Fatal(err)
	}
	observation := read("reader")
	if observation["operation"] != "read" {
		t.Fatal("planner did not request reading")
	}
	reply(observation["request"], "BrowserEvidence", "")
	finished := waitRunDone(t, a)
	if finished.Status != "complete" || !strings.Contains(finished.Answer, "gardening") || strings.Contains(modelData(finished), "BrowserEvidence") {
		t.Fatal("browser observations persisted or not used", finished)
	}
	var notes []note
	if err := a.load("memory-"+p.ID, &notes); err != nil || len(notes) != 0 {
		t.Fatal("browser data reached memory", err)
	}
	id, done := invoke(t.Context(), "read")
	reply(id, "Green roofs", "")
	if got := <-done; got.err != nil || got.text != "Green roofs" {
		t.Fatal(got)
	}
	id, done = invoke(t.Context(), "read")
	reply(id, "Secret 123456", "")
	if got := <-done; got.err == nil || got.text != "" {
		t.Fatal("credential-like response reached planner")
	}
	_, done = invoke(t.Context(), "scroll-down")
	send(map[string]any{"action": "revoke", "origin": origin})
	if got := <-done; got.err == nil || tool.Instructions() != "" {
		t.Fatal("pending action survived revocation")
	}
	old := tool
	tool = allow(true)
	if _, err := old.Run(t.Context(), "read"); err == nil {
		t.Fatal("stale task regained permission")
	}
	id, done = invoke(t.Context(), "follow 1")
	reply(id, "", "//other.test/")
	if got := <-done; got.err == nil {
		t.Fatal("external path accepted")
	}
	for i := 1; i < maxReaderCalls; i++ {
		id, done = invoke(t.Context(), "read")
		reply(id, "Public content", "")
		if got := <-done; got.err != nil {
			t.Fatal(got)
		}
	}
	if _, err := tool.Run(t.Context(), "read"); err == nil || tool.Instructions() != "" {
		t.Fatal("step cap ignored")
	}
}

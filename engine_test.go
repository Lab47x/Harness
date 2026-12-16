package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func workFixture(t *testing.T) repoTree {
	t.Helper()
	d := t.TempDir()
	for p, v := range map[string]string{"a.txt": "hello\n", "b.txt": "world\n", ".env": "DO_NOT_SHARE=hidden\n", "unsafe": "password=correcthorsebattery\n"} {
		if err := os.WriteFile(filepath.Join(d, p), []byte(v), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, args := range [][]string{{"init", "-q"}, {"add", "."}, {"commit", "-q", "-m", "initial"}} {
		if _, err := workGit(t.Context(), d, "", args...); err != nil {
			t.Fatal(err)
		}
	}
	tree, err := inspectRepo(t.Context(), d, "", "")
	if err != nil {
		t.Fatal(err)
	}
	return tree
}

func TestWorkerIsolationAndConflicts(t *testing.T) {
	tree := workFixture(t)
	ctx := t.Context()
	if err := os.WriteFile(filepath.Join(tree.Repo, "a.txt"), []byte("in progress\n"), 0600); err != nil {
		t.Fatal(err)
	}
	sources := tree.sources(ctx, nil)
	if len(sources) != 2 || sources["a.txt"] != "hello\n" {
		t.Fatalf("unexpected file selection %v", sources)
	}
	edit := func(path, before, after, branch string) string {
		rev, err := tree.edit(ctx, sources, []workerEdit{{path, before, after}}, "harness/test/"+branch)
		if err != nil {
			t.Fatal(err)
		}
		return rev
	}
	for _, p := range []string{"../outside", "/tmp/file", "path\\to", ".git/config", ".ssh/key", "a.txt/x", "a.txt", "A.txt", "unsafe", ".env", ".github/../.git/HEAD"} {
		if _, err := tree.edit(ctx, sources, []workerEdit{{p, "", "overwrite"}}, "harness/test/invalid"); err == nil {
			t.Fatalf("unsafe edit to %q succeeded", p)
		}
	}
	a := edit("a.txt", "hello", "bonjour", "one")
	b := edit("b.txt", "world", "monde", "two")
	c := edit("a.txt", "hello", "hi", "three")
	chg, err := tree.combine(ctx, []string{a, b}, "harness/test/combined")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(chg.Diff, "+bonjour") || !strings.Contains(chg.Diff, "+monde") {
		t.Fatalf("wrong combination: %s", chg.Diff)
	}
	if _, err = tree.combine(ctx, []string{a, c}, "harness/test/conflicted"); !errors.Is(err, errWorkConflict) {
		t.Fatalf("conflict not caught: %v", err)
	}
	got, err := os.ReadFile(filepath.Join(tree.Repo, "a.txt"))
	if err != nil || string(got) != "in progress\n" {
		t.Fatal("working copy changed")
	}
	if head, err := workHash(ctx, tree.Repo, "HEAD"); err != nil || head != tree.Head {
		t.Fatal("current branch changed")
	}
	list, err := workGit(ctx, tree.Repo, "", "worktree", "list", "--porcelain")
	if err != nil || strings.Count(list, "worktree ") != 1 {
		t.Fatalf("leaked worktree %q", list)
	}
	repair, err := inspectRepo(ctx, tree.Repo, tree.Head, chg.Branch)
	if err != nil {
		t.Fatal(err)
	}
	rev, err := repair.edit(ctx, repair.sources(ctx, nil), []workerEdit{{"b.txt", "monde", "amis"}}, "harness/test/repair")
	if err != nil {
		t.Fatal(err)
	}
	fixed, err := repair.combine(ctx, []string{rev}, chg.Branch)
	if err != nil || fixed.Head == chg.Head || !strings.Contains(fixed.Diff, "+amis") {
		t.Fatal("repair did not advance review branch", err)
	}
	if _, err = repair.combine(ctx, []string{rev}, chg.Branch); err == nil {
		t.Fatal("updated stale revision")
	}
}

func engineFixture(t *testing.T, repo string, handler http.HandlerFunc) (*App, ProviderSettings) {
	t.Helper()
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "test", Name: "Test", Kind: "coding"}
	if repo != "" {
		p.Repos = []string{repo}
	}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	s := defaultProviders(p.ID)
	if handler != nil {
		server := httptest.NewServer(handler)
		t.Cleanup(server.Close)
		local := s.Providers[4]
		local.Enabled = true
		local.URL = server.URL
		for _, role := range modelRoles {
			local.Roles[role] = ModelChoice{Model: "example"}
		}
		s.Providers = []Provider{local}
	}
	if err := a.saveProviders(s); err != nil {
		t.Fatal(err)
	}
	return a, s
}

func mockModelText(w http.ResponseWriter, s string) {
	fmt.Fprintf(w, `{"choices":[{"message":{"content":%q}}]}`, s)
}
func readModelPrompt(r *http.Request) string {
	var req struct{ Messages []struct{ Content string } }
	if json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Messages) == 0 {
		return ""
	}
	return req.Messages[0].Content
}
func TestRankedLocalFallback(t *testing.T) {
	var success, failed atomic.Int32
	a, s := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(readModelPrompt(r), "sk-1234567890abcd") {
			t.Error("leaked secret")
		}
		success.Add(1)
		mockModelText(w, "reply")
	})
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { failed.Add(1); w.WriteHeader(429) }))
	defer bad.Close()
	chosen := s.Providers[0]
	chosen.MaxRequests = 1
	chosen.Roles["thread"] = ModelChoice{Rank: 2, Model: "test"}
	first := chosen
	first.ID = "first"
	first.URL = bad.URL
	first.Roles = map[string]ModelChoice{"thread": {Rank: 1, Model: "other"}}
	s.Providers = []Provider{chosen, first}
	s.LocalOnly = true
	if err := a.saveProviders(s); err != nil {
		t.Fatal(err)
	}
	out, err := a.generate(t.Context(), "test", "thread", "sk-1234567890abcd")
	if out != "reply" || err != nil || failed.Load() != 1 || success.Load() != 1 {
		t.Fatalf("rank order incorrect %q %v", out, err)
	}
	if _, err = a.generate(t.Context(), "test", "thread", "no more"); err == nil || success.Load() != 1 || failed.Load() != 1 {
		t.Fatal("request budget bypassed")
	}
	data, err := a.readProviders("test")
	if err != nil || !strings.Contains(strings.Join(data.History, " "), "429") {
		t.Fatal("provider history missing")
	}
	for _, u := range []string{"http://example.com/v1", "http://localhost.evil.com/", "http://user@localhost/", "http://127.0.0.1/v1?key=123"} {
		if _, err := (Provider{Kind: "local", URL: u}).endpoint(); err == nil {
			t.Fatalf("accepted %s", u)
		}
	}
}

func waitRunDone(t *testing.T, a *App) Run {
	t.Helper()
	for end := time.Now().Add(8 * time.Second); time.Now().Before(end); {
		if !a.runActive("test") {
			return a.runs("test")[0]
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("run stalled")
	return Run{}
}
func TestRunPausedOnExhaustion(t *testing.T) {
	a, _ := engineFixture(t, "", nil)
	if _, err := a.startRun("test", "hello"); err != nil {
		t.Fatal(err)
	}
	run := waitRunDone(t, a)
	if run.Status != "paused" || !strings.Contains(run.Error, "approved") {
		t.Fatalf("expected explicit pause %+v", run)
	}
}

func TestSteeringAndStoppingThreads(t *testing.T) {
	tree := workFixture(t)
	started := make(chan struct{}, 2)
	var steered atomic.Bool
	done, release := context.WithCancel(t.Context())
	a, _ := engineFixture(t, tree.Repo, func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		if strings.Contains(prompt, ".env") || strings.Contains(prompt, "correcthorsebattery") {
			t.Error("secret in request")
		}
		switch {
		case strings.Contains(prompt, "project orchestrator"):
			mockModelText(w, `{"answer":"two tasks","threads":[{"repo":0,"task":"read first","files":["a.txt"]},{"repo":0,"task":"read second","files":["b.txt"]}]}`)
		case strings.Contains(prompt, "new instructions"):
			steered.Store(true)
			mockModelText(w, `{"summary":"followed instructions","edits":[]}`)
		default:
			started <- struct{}{}
			select {
			case <-r.Context().Done():
			case <-done.Done():
			}
		}
	})
	defer release()
	run, err := a.startRun("test", "inspect both")
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		select {
		case <-started:
		case <-time.After(6 * time.Second):
			t.Fatal("parallel tasks did not start", a.runs("test"))
		}
	}
	if _, err = a.startRun("test", "overlap"); err == nil {
		t.Fatal("overlapping run accepted")
	}
	threads := a.runs("test")[0].Threads
	for i, action := range []string{"steer", "stop"} {
		if _, err = a.controlRun(runAction{ProjectID: "test", RunID: run.ID, Action: action, ThreadID: threads[i].ID, Prompt: "new instructions"}); err != nil {
			t.Fatal(err)
		}
	}
	got := waitRunDone(t, a)
	if !steered.Load() || got.Status != "complete" || got.Threads[1].Status != "stopped" || got.Answer != "followed instructions" {
		t.Fatalf("incorrect run %+v", got)
	}
}

func TestDurableConversationAndThreadContinuation(t *testing.T) {
	tree := workFixture(t)
	var calls atomic.Int32
	a, _ := engineFixture(t, tree.Repo, func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		calls.Add(1)
		switch {
		case strings.HasPrefix(prompt, "You are a single coding thread"):
			if !strings.Contains(prompt, "remember which greeting") || !strings.Contains(prompt, "previous greeting") || !strings.Contains(prompt, "salut") || !strings.Contains(prompt, "approved note") {
				t.Errorf("missing durable context in %q", prompt)
			}
			mockModelText(w, `{"summary":"New greeting is salut","edits":[]}`)
		case strings.HasPrefix(prompt, "You are the project orchestrator"):
			if !strings.Contains(prompt, "New greeting is salut") || !strings.Contains(prompt, "selected unmerged") && !strings.Contains(prompt, "Selected unmerged") {
				t.Error("missing previous result or referenced change")
			}
			mockModelText(w, `{"answer":"I used the prior result","threads":[]}`)
		default:
			t.Error("unexpected role")
		}
	})
	if err := a.remember("test", "approved note"); err != nil {
		t.Fatal(err)
	}
	rev, err := tree.edit(t.Context(), tree.sources(t.Context(), nil), []workerEdit{{"a.txt", "hello", "salut"}}, "harness/test/conversation-worker")
	if err != nil {
		t.Fatal(err)
	}
	ch, err := tree.combine(t.Context(), []string{rev}, "harness/test/conversation")
	if err != nil {
		t.Fatal(err)
	}
	run := newRun("test", "greet")
	run.Status = "complete"
	run.Answer = "previous greeting"
	run.Changes = []Change{ch}
	run.Threads = []Thread{{ID: "prior", Repo: tree.Repo, Task: "greet", Files: []string{"a.txt"}, Messages: []threadMessage{{"assistant", "previous greeting"}}, Status: "complete"}}
	if err = a.recordRun(run); err != nil {
		t.Fatal(err)
	}
	// Create a fresh instance using only the durable per-project store.
	restarted := &App{dir: a.dir, ctx: t.Context()}
	if _, err = restarted.controlRun(runAction{ProjectID: "test", RunID: run.ID, ThreadID: "prior", Action: "steer", Prompt: "remember which greeting"}); err != nil {
		t.Fatal(err)
	}
	next := waitRunDone(t, restarted)
	if next.Status != "complete" || len(next.Threads) != 1 || next.Threads[0].ID != "prior" || len(next.Threads[0].Messages) != 3 {
		t.Fatalf("thread did not continue %+v", next)
	}
	if _, err = restarted.controlRun(runAction{ProjectID: "test", RunID: next.ID, Prompt: "what did we change?"}); err != nil {
		t.Fatal(err)
	}
	if got := waitRunDone(t, restarted); got.Status != "complete" || got.Answer != "I used the prior result" {
		t.Fatalf("unexpected follow-up %+v", got)
	}
	if _, err = workGit(t.Context(), tree.Repo, "", "update-ref", "refs/heads/"+ch.Branch, tree.Head, ch.Head); err != nil {
		t.Fatal(err)
	}
	if _, err = restarted.controlRun(runAction{ProjectID: "test", RunID: next.ID, Prompt: "modify the old revision"}); err != nil {
		t.Fatal(err)
	}
	stale := waitRunDone(t, restarted)
	if stale.Status != "paused" || calls.Load() != 2 {
		t.Fatal("stale proposal accepted", stale)
	}
}

func TestProviderEffortAndRedaction(t *testing.T) {
	a, s := engineFixture(t, "", nil)
	s.Providers[2].Roles["thread"] = ModelChoice{Model: "gpt-5", Effort: "extra"}
	if err := a.saveProviders(s); err == nil {
		t.Fatal("unsupported model effort accepted")
	}
	s.Providers[2].Roles["thread"] = ModelChoice{Model: "gpt-5.4", Effort: "extra"}
	if err := a.saveProviders(s); err != nil {
		t.Fatal(err)
	}
	for _, value := range []string{"Authorization: Bearer sensitive", "password=sensitive", "token=sensitive", "https://name:sensitive@host", "-----BEGIN PRIVATE KEY-----\nsensitive\n-----END PRIVATE KEY-----"} {
		if strings.Contains(modelRedact(value), "sensitive") {
			t.Fatal("leaked credential")
		}
	}
	for _, fixture := range []string{`{"status":"completed","output":[{"content":[{"type":"output_text","text":"result"}]}]}`, `{"content":[{"type":"text","text":"result"}]}`} {
		if value, err := modelText([]byte(fixture)); err != nil || value != "result" {
			t.Fatal("unexpected provider text", value, err)
		}
	}
	if _, err := modelText([]byte(`{"status":"incomplete","output":[{"content":[{"type":"output_text","text":"partial"}]}]}`)); err == nil {
		t.Fatal("partial response accepted")
	}
}

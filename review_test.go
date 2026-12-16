package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func completedReview(t *testing.T, a *App, id string) *review {
	t.Helper()
	for i := 0; i < 500; i++ {
		a.reviews.Lock()
		s, e := a.reviewData()
		active := len(a.reviews.jobs)
		a.reviews.Unlock()
		if e != nil {
			t.Fatal(e)
		}
		r := s.byID(id)
		if r != nil && r.State != "Reviewing" && active == 0 {
			return r
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("review did not finish")
	return nil
}

const validReviewReply = `{"complete":true,"summary":"Documentation update","risk":"High","evidence":"Verified behavior and existing coverage","confidence":4,"findings":[],"verified":[]}`

func TestReviewLocal(t *testing.T) {
	tree := workFixture(t)
	var calls atomic.Int32
	var offline atomic.Bool
	a, _ := engineFixture(t, tree.Repo, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		prompt := readModelPrompt(r)
		if strings.Contains(prompt, "correcthorsebattery") {
			t.Error("secret sent to reviewer")
		}
		if strings.Contains(prompt, "performing Security review") && offline.Load() {
			mockModelText(w, "Unavailable")
			return
		}
		mockModelText(w, validReviewReply)
	})
	rev, err := tree.edit(t.Context(), tree.sources(t.Context(), nil), []workerEdit{{"a.txt", "hello", "documentation"}}, "harness/review/one")
	if err != nil {
		t.Fatal(err)
	}
	start := review{Project: "test", Repo: tree.Repo, BaseRef: tree.Base, HeadRef: "harness/review/one"}
	offline.Store(true)
	id, err := a.startReview(start, true)
	if err != nil {
		t.Fatal(err)
	}
	r := completedReview(t, a, id)
	if r.State != "Blocked" || r.Checks[2].State != "Incomplete" || calls.Load() != 3 {
		t.Fatalf("missing check passed: %+v", r)
	}
	offline.Store(false)
	if _, err = a.startReview(start, true); err != nil {
		t.Fatal(err)
	}
	now := completedReview(t, a, id)
	if now.State != "Ready" || now.Head != rev || len(now.History) != 1 || calls.Load() != 6 {
		t.Fatalf("unexpected review %+v", now)
	}
	if err := a.changeReview(r, func(*review) error { return nil }); !errors.Is(err, errReviewStale) {
		t.Fatal("old result applied")
	}
	action := reviewAction{Action: "merge", Project: "test", Repo: tree.Repo, ID: id, Version: now.Version, Value: rev}
	if _, err := a.handleReview(t.Context(), action); err != nil {
		t.Fatal(err)
	}
	if head, err := reviewCommit(tree.Repo, "HEAD"); err != nil || head != rev {
		t.Fatal("wrong merge target")
	}
}
func TestReviewWorkingTreeInvalidation(t *testing.T) {
	tree := workFixture(t)
	a, _ := engineFixture(t, tree.Repo, func(w http.ResponseWriter, r *http.Request) { mockModelText(w, validReviewReply) })
	file := filepath.Join(tree.Repo, "notes.txt")
	if e := os.WriteFile(file, []byte("first\n"), 0600); e != nil {
		t.Fatal(e)
	}
	id, e := a.startReview(review{Project: "test", Repo: tree.Repo, BaseRef: "HEAD", HeadRef: "WORKTREE"}, true)
	if e != nil {
		t.Fatal(e)
	}
	r := completedReview(t, a, id)
	if r.State != "Ready" || !strings.Contains(r.Diff, "+first") {
		t.Fatalf("unexpected snapshot: %+v", r)
	}
	if e := os.WriteFile(file, []byte("second\n"), 0600); e != nil {
		t.Fatal(e)
	}
	if e := a.reviewReady("test", tree.Repo, "HEAD", "WORKTREE"); !errors.Is(e, errReviewStale) {
		t.Fatal("snapshot change was missed", e)
	}
	_, e = a.handleReview(t.Context(), reviewAction{Action: "policy", Repo: tree.Repo, Project: "test", Policy: defaultReviewPolicy()})
	if e != nil {
		t.Fatal(e)
	}
	stale := completedReview(t, a, id)
	if stale.State != "Stale" || stale.Version == r.Version {
		t.Fatal("saved settings retained approval")
	}
}
func TestReviewFindingLifecycle(t *testing.T) {
	r := review{}
	r.Rules = defaultReviewPolicy()
	r.Risk = "Critical"
	r.Confidence = 5
	for _, name := range reviewNames {
		r.Checks = append(r.Checks, reviewCheck{Name: name, State: "Passed"})
	}
	f := reviewFinding{ID: "f", Priority: "P1", State: "Open", Check: "Security review", File: "src.go", Evidence: "missing check"}
	r.Findings = []reviewFinding{f}
	r.integrateResult(f.Check, reviewResponse{})
	r.applyFindings()
	r.decide()
	if r.State != "Blocked" {
		t.Fatal("omitted finding treated as fixed")
	}
	r.History = []reviewRevision{{Head: "old"}}
	r.Head = "new"
	r.integrateResult(f.Check, reviewResponse{Verified: []struct{ ID, State, Evidence string }{{"f", "Fixed", "verified against src.go on new revision"}}})
	r.applyFindings()
	r.decide()
	if r.State != "Ready" {
		t.Fatal(r.Reason)
	}
	r.integrateResult(f.Check, reviewResponse{Findings: []reviewFinding{f}})
	r.applyFindings()
	r.decide()
	if r.State != "Blocked" || r.Findings[0].Reopened != 1 {
		t.Fatal("regression missed")
	}
	r.Rules.Block = []string{"P0"}
	r.applyFindings()
	r.decide()
	if r.State != "Ready" {
		t.Fatal("user policy ignored")
	}
	r.Rules.Tests = []string{"test"}
	r.decide()
	if r.State != "Blocked" {
		t.Fatal("missing test passed")
	}
}

type reviewTransport func(*http.Request) (*http.Response, error)

func (fn reviewTransport) RoundTrip(req *http.Request) (*http.Response, error) { return fn(req) }
func TestReviewGitHubReconcile(t *testing.T) {
	var inlineCount int
	var comments []hostComment
	h := reviewHostClient{reviewGrant: reviewGrant{Provider: "GitHub", Slug: "user/example"}, token: "fake", base: "https://api.github.com/repos/user/example"}
	h.http = &http.Client{Transport: reviewTransport(func(req *http.Request) (*http.Response, error) {
		var output any
		if req.Header.Get("Authorization") != "Bearer fake" {
			t.Fatal("token absent")
		}
		switch {
		case req.URL.Path == "/user":
			output = hostPerson{Login: "tester"}
		case strings.HasSuffix(req.URL.Path, "/pulls/7/comments"):
			if req.Method == "POST" {
				inlineCount++
				var body struct {
					Body   string
					Commit string `json:"commit_id"`
				}
				if e := json.NewDecoder(req.Body).Decode(&body); e != nil || body.Commit != "tip" || strings.Contains(body.Body, "sensitive-example") {
					t.Fatal("incorrect inline feedback", body)
				}
				comments = append(comments, hostComment{ID: 12, User: hostPerson{Login: "tester"}, Body: body.Body})
				return nil, errors.New("simulated lost response")
			}
			output = comments
		case req.Method == "GET":
			output = []hostComment{{ID: 9, Body: "<!-- harness-review-abc -->", User: hostPerson{Login: "tester"}}}
		case req.Method == "PATCH":
			b, _ := io.ReadAll(req.Body)
			if strings.Contains(string(b), "sensitive-example") {
				t.Fatal("private evidence posted")
			}
		default:
			t.Fatalf("unexpected request %s", req.URL)
		}
		b, _ := json.Marshal(output)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(b)))}, nil
	})}
	r := &review{ID: "abc", Number: 7}
	r.Head = "tip"
	r.Findings = []reviewFinding{{ID: "f", State: "Open", File: "x.go", Line: 1, Fix: "password=sensitive-example"}, {ID: "s", State: "Open", Check: "Security review", Fix: "sensitive-example"}}
	if h.feedback(r) == nil {
		t.Fatal("missing timeout")
	}
	if e := h.feedback(r); e != nil || inlineCount != 1 {
		t.Fatal("duplicate after ambiguous result", e, inlineCount)
	}
}
func TestReviewGitLabPipeline(t *testing.T) {
	var posts atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("PRIVATE-TOKEN") != "fake" {
			t.Error("bad token")
		}
		if r.Method == "GET" {
			fmt.Fprint(w, `{"iid":8,"state":"opened","sha":"tip","target_branch":"main","diff_refs":{"head_sha":"tip","base_sha":"base","start_sha":"start"},"head_pipeline":{"id":42,"sha":"tip"}}`)
			return
		}
		var p struct {
			Pipeline int `json:"pipeline_id"`
		}
		if e := json.NewDecoder(r.Body).Decode(&p); e != nil || p.Pipeline != 42 || r.URL.Path != "/statuses/tip" {
			t.Error("wrong pipeline or SHA")
		}
		posts.Add(1)
	}))
	defer server.Close()
	h := reviewHostClient{reviewGrant: reviewGrant{Provider: "GitLab", Server: "https://example.org", Slug: "group/project"}, http: server.Client(), base: server.URL, token: "fake"}
	r := &review{Number: 8}
	if _, e := h.readMeta(r); e != nil {
		t.Fatal(e)
	}
	r.Checks = []reviewCheck{{Name: "Code review", State: "Passed"}}
	r.Pipeline++
	if e := h.statuses(r); e == nil {
		t.Fatal("reported against stale pipeline")
	}
	r.Pipeline--
	if e := h.statuses(r); e != nil || posts.Load() != 1 {
		t.Fatal("status missing", e)
	}
}

func TestReviewOrchestratorBoundedRepair(t *testing.T) {
	tree := workFixture(t)
	var workers atomic.Int32
	a, _ := engineFixture(t, tree.Repo, func(w http.ResponseWriter, req *http.Request) {
		prompt := readModelPrompt(req)
		switch {
		case strings.HasPrefix(prompt, "You are the project orchestrator"):
			mockModelText(w, `{"answer":"One change","threads":[{"repo":0,"task":"Update the greeting","files":["a.txt"]}]}`)
		case strings.HasPrefix(prompt, "You are a single coding thread"):
			if workers.Add(1) == 1 {
				mockModelText(w, `{"summary":"Changed the greeting","edits":[{"path":"a.txt","before":"hello","after":"hello!"}]}`)
			} else {
				mockModelText(w, `{"summary":"Adjusted punctuation","edits":[{"path":"a.txt","before":"hello!","after":"hello!!"}]}`)
			}
		case strings.Contains(prompt, "performing Code review") && !strings.Contains(prompt, "+hello!!"):
			mockModelText(w, `{"complete":true,"evidence":"Capitalization","confidence":4,"findings":[{"priority":"P1","file":"a.txt","line":1,"evidence":"Greeting starts lowercase","impact":"Inconsistent heading","fix":"Capitalize it"}]}`)
		default:
			mockModelText(w, validReviewReply)
		}
	})
	policy := defaultReviewPolicy()
	policy.Attempts = 1
	if _, e := a.handleReview(t.Context(), reviewAction{Project: "test", Repo: tree.Repo, Policy: policy, Action: "policy"}); e != nil {
		t.Fatal(e)
	}
	if _, e := a.startRun("test", "Change greeting"); e != nil {
		t.Fatal(e)
	}
	for i := 0; i < 500; i++ {
		store, err := a.reviewData()
		if err != nil {
			t.Fatal(err)
		}
		if len(store.Items) == 1 && len(store.Items[0].History) == 1 && store.Items[0].Finished != nil && !a.runActive("test") {
			r := completedReview(t, a, store.Items[0].ID)
			if workers.Load() != 2 || r.State != "Blocked" || len(r.blockers()) != 1 || r.Attempts != 1 || !strings.Contains(r.Delivery, "paused") {
				t.Fatalf("automatic repair limit or prior finding lost: %+v", r)
			}
			if head, err := reviewCommit(tree.Repo, "HEAD"); err != nil || head != tree.Head {
				t.Fatal("working checkout changed")
			}
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("repair did not complete: %+v", a.runs("test"))
}

func TestReviewPatchPrivacy(t *testing.T) {
	if _, err := reviewPatch("diff --git a/.env b/.env\n+PRIVATE_VALUE=private\n"); err == nil {
		t.Fatal("sensitive file can enter model payload")
	}
	redacted, err := reviewPatch("diff --git a/config.go b/config.go\n+password = secret-example\n")
	if err != nil || strings.Contains(redacted, "secret-example") {
		t.Fatal("failed to redact credential")
	}
}
func TestReviewContextAndChatScope(t *testing.T) {
	tree := workFixture(t)
	linked := workFixture(t)
	if err := os.WriteFile(filepath.Join(linked.Repo, "caller.go"), []byte("package app\nfunc call(){ CheckAccess() }\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, args := range [][]string{{"add", "caller.go"}, {"commit", "-qm", "caller"}} {
		if _, err := workGit(t.Context(), linked.Repo, "", args...); err != nil {
			t.Fatal(err)
		}
	}
	a := &App{dir: t.TempDir()}
	p := Project{ID: "test", Repos: []string{tree.Repo}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	r := &review{Project: "test", Repo: tree.Repo, Diff: "diff --git a/a.go b/a.go\n+func CheckAccess() {}\n", HeadRef: "WORKTREE"}
	r.Rules.Related = []string{linked.Repo}
	r.Base = tree.Base
	if strings.Contains(a.reviewContext(r), "caller.go") {
		t.Fatal("foreign repository exposed")
	}
	p.Repos = append(p.Repos, linked.Repo)
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	r.Remote = []reviewThread{{Notes: []reviewRemoteNote{{Author: "guest", Text: "request rationale"}}}}
	prompt := a.reviewChat(r, "How is CheckAccess used?")
	if !strings.Contains(prompt, "caller.go:2:func call()") || !strings.Contains(prompt, "request rationale") {
		t.Fatal("missing cross-repository caller or discussion", prompt)
	}
}
func TestReviewHostThreads(t *testing.T) {
	for _, provider := range []string{"GitHub", "GitLab"} {
		t.Run(provider, func(t *testing.T) {
			h := reviewHostClient{reviewGrant: reviewGrant{Provider: provider, Slug: "acme/repo", Publish: true}, base: "https://example.test"}
			calls := 0
			h.http = &http.Client{Transport: reviewTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				body := "{}"
				if calls == 1 {
					if provider == "GitHub" {
						if req.URL.Path != "/graphql" {
							t.Fatal("wrong GitHub endpoint")
						}
						body = `{"data":{"repository":{"pullRequest":{"reviewThreads":{"nodes":[{"id":"abc","comments":{"nodes":[{"databaseId":9,"author":{"login":"alice"},"body":"password=hidden-value"}]}}]}}}}}`
					} else {
						body = `[{"id":"abc","notes":[{"id":9,"author":{"username":"alice"},"body":"password=hidden-value","resolvable":true}]}]`
					}
				} else if calls == 2 && !(strings.HasSuffix(req.URL.Path, "/comments/9/replies") || strings.HasSuffix(req.URL.Path, "/discussions/abc/notes")) {
					t.Fatal("bad reply path", req.URL.Path)
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
			})}
			r := &review{Number: 42}
			threads, err := h.threads(r)
			if err != nil || len(threads) != 1 || threads[0].Comment != 9 || strings.Contains(threads[0].Notes[0].Text, "hidden-value") {
				t.Fatal("bad thread response", threads, err)
			}
			r.Remote = threads
			if err = h.updateThread(r, reviewAction{Action: "replyHost", Parent: "abc", Text: "Reply"}); err != nil {
				t.Fatal(err)
			}
			if err = h.updateThread(r, reviewAction{Action: "resolveHost", Parent: "abc"}); err != nil {
				t.Fatal(err)
			}
			if err = h.updateThread(r, reviewAction{Action: "resolveHost", Parent: "another-thread"}); err == nil || calls != 3 {
				t.Fatal("foreign thread update")
			}
		})
	}
}

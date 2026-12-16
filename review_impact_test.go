package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReviewImpactAndWalkthrough(t *testing.T) {
	main, client, ui := workFixture(t), workFixture(t), workFixture(t)
	commit := func(path, name, body string) {
		t.Helper()
		if e := os.WriteFile(filepath.Join(path, name), []byte(body), 0600); e != nil {
			t.Fatal(e)
		}
		if _, e := workGit(t.Context(), path, "", "add", name); e != nil {
			t.Fatal(e)
		}
		if _, e := workGit(t.Context(), path, "", "commit", "-qm", "change"); e != nil {
			t.Fatal(e)
		}
	}
	commit(main.Repo, "api.go", "package api\nfunc CheckAccess() bool { return true }\n")
	commit(client.Repo, "caller.go", "package client\nfunc ResolveSession() bool {\n return CheckAccess()\n}\n")
	commit(client.Repo, "secret.go", "func NeverShare(){ CheckAccess() }\n")
	commit(ui.Repo, "render.go", "package app\nfunc ShowPanel(){ResolveSession()}\n")
	a, _ := engineFixture(t, main.Repo, func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		if !strings.Contains(prompt, "caller.go:3:") || !strings.Contains(prompt, "render.go:2:") || strings.Contains(prompt, "NeverShare") || strings.Contains(prompt, "ChangedLater") {
			t.Error("expected scoped, revision-specific two-hop references", prompt)
		}
		mockModelText(w, validReviewReply)
	})
	p, _ := a.project("test")
	p.Repos = append(p.Repos, client.Repo, ui.Repo)
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	policy := defaultReviewPolicy()
	policy.Related = []string{client.Repo, ui.Repo}
	_, err := a.handleReview(t.Context(), reviewAction{Project: p.ID, Repo: main.Repo, Action: "policy", Policy: policy})
	if err != nil {
		t.Fatal(err)
	}
	id, err := a.startReview(review{Project: p.ID, Repo: main.Repo, BaseRef: main.Base, HeadRef: "HEAD"}, true)
	if err != nil {
		t.Fatal(err)
	}
	r := completedReview(t, a, id)
	if r.Impact == nil || len(r.Impact.Trees) != 3 || len(r.Impact.Matches) < 2 {
		t.Fatalf("missing trace %+v", r.Impact)
	}
	commit(ui.Repo, "render.go", "package app\nfunc ChangedLater(){ResolveSession()}\n")
	q := reviewAction{Project: p.ID, Repo: main.Repo, ID: id, Version: r.Version, Action: "chat", Text: "Who calls this?"}
	if _, err := a.handleReview(t.Context(), q); err != nil {
		t.Fatal(err)
	}
	q.Action = "viewed"
	q.Value = "missing.go"
	if _, err := a.handleReview(t.Context(), q); err == nil {
		t.Fatal("marked file outside reviewed patch")
	}
	q.Value = "api.go"
	for range 2 {
		if _, err := a.handleReview(t.Context(), q); err != nil {
			t.Fatal(err)
		}
	}
	if seen := completedReview(t, a, id).Seen; len(seen) != 1 || seen[0] != "api.go" {
		t.Fatal("lost review progress", seen)
	}
	q.Version = "older"
	if _, err := a.handleReview(t.Context(), q); !errors.Is(err, errReviewStale) {
		t.Fatal("stale progress accepted")
	}
}

func TestReviewJourneyPolicyAndEvidence(t *testing.T) {
	policy := defaultReviewPolicy()
	policy.Image = "review/playwright:local"
	for _, j := range []reviewJourney{
		{Page: "../site.html", Steps: []string{"expect ok"}},
		{Page: ".git/site.html", Steps: []string{"expect ok"}},
		{Page: "index.html", Steps: []string{"goto https://example.invalid", "expect ok"}},
		{Page: "index.html", Steps: []string{"click button"}},
		{Page: "index.html", Steps: []string{"expect password=hidden"}},
	} {
		policy.Journey = &j
		if policy.validate(Project{}) == nil {
			t.Fatalf("allowed unsafe journey %+v", j)
		}
	}
	j := &reviewJourney{Page: "index.html", Steps: []string{"click #start", "expect Ready"}, Record: true}
	policy.Journey = j
	if err := policy.validate(Project{}); err != nil {
		t.Fatal(err)
	}
	r := review{ID: "r", Project: "test", Repo: "site", HeadRef: "WORKTREE"}
	r.Head = "commit"
	r.Version = "v1"
	r.Rules = policy
	r.Risk = "Low"
	for _, name := range reviewNames {
		r.Checks = append(r.Checks, reviewCheck{Name: name, State: "Passed"})
	}
	r.decide()
	if r.State != "Blocked" || !strings.Contains(r.Reason, journeyName) {
		t.Fatal("missing browser evidence allowed merge")
	}
	if c, _ := runReviewJourney(t.Context(), &r); c.State != "Incomplete" {
		t.Fatal("ran journey on working tree")
	}
	r.Number = 12
	r.decide()
	if r.State != "Ready" {
		t.Fatal("local journey required on hosted request")
	}
	r.Number = 0
	r.HeadRef = "branch"
	for _, data := range []string{`{}`, `{"opened":true,"completed":2,"passed":true}`, `{"opened":true,"completed":1,"passed":true}`, `{"opened":true,"completed":1,"frames":["eA==","eA=="]}`} {
		if check, replay := j.result(&r, data); check.State == "Passed" || replay != nil {
			t.Error("incomplete evidence accepted", data)
		}
	}
	var data bytes.Buffer
	if err := jpeg.Encode(&data, image.NewGray(image.Rect(0, 0, 960, 540)), nil); err != nil {
		t.Fatal(err)
	}
	frame := data.Bytes()
	raw, _ := json.Marshal(map[string]any{"opened": true, "completed": 2, "passed": true, "frames": [][]byte{frame, frame, frame}})
	check, replay := j.result(&r, string(raw))
	if check.State != "Passed" || check.Frames != 3 || replay == nil {
		t.Fatal("valid journey rejected")
	}
	r.Checks = append(r.Checks, check)
	r.decide()
	if r.State != "Ready" {
		t.Fatal("completed journey blocked merge")
	}
	a, _ := engineFixture(t, r.Repo, nil)
	if err := a.save("reviews", reviewStore{Items: []*review{&r}}); err != nil {
		t.Fatal(err)
	}
	if err := a.save(r.recordingKey(), replay); err != nil {
		t.Fatal(err)
	}
	q := reviewAction{Project: r.Project, Repo: r.Repo, ID: r.ID, Version: r.Version, Action: "replay"}
	if _, err := a.handleReview(t.Context(), q); err != nil {
		t.Fatal(err)
	}
	stale := r
	stale.Head = "changed"
	if _, err := a.reviewReplay(&stale); err == nil {
		t.Fatal("replayed wrong commit")
	}
	q.Action = "deleteReplay"
	if _, err := a.handleReview(t.Context(), q); err != nil {
		t.Fatal(err)
	}
	q.Action = "replay"
	if _, err := a.handleReview(t.Context(), q); err == nil {
		t.Fatal("deleted recording remains accessible")
	}
}

func TestReviewBrowserContainer(t *testing.T) {
	imageName := os.Getenv("HARNESS_TEST_REVIEW_IMAGE")
	if imageName == "" {
		t.Skip("set HARNESS_TEST_REVIEW_IMAGE to an approved local Playwright image")
	}
	tree := workFixture(t)
	page := "<button onclick=\"this.textContent='Ready'\">Start</button>"
	if err := os.WriteFile(filepath.Join(tree.Repo, "index.html"), []byte(page), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := workGit(t.Context(), tree.Repo, "", "add", "index.html"); err != nil {
		t.Fatal(err)
	}
	if _, err := workGit(t.Context(), tree.Repo, "", "commit", "-qm", "journey"); err != nil {
		t.Fatal(err)
	}
	a, _ := engineFixture(t, tree.Repo, func(w http.ResponseWriter, r *http.Request) { mockModelText(w, validReviewReply) })
	policy := defaultReviewPolicy()
	policy.Image = imageName
	policy.Journey = &reviewJourney{Page: "index.html", Steps: []string{"click button", "expect Ready"}, Record: true}
	if _, e := a.handleReview(t.Context(), reviewAction{Project: "test", Repo: tree.Repo, Action: "policy", Policy: policy}); e != nil {
		t.Fatal(e)
	}
	id, e := a.startReview(review{Project: "test", Repo: tree.Repo, BaseRef: tree.Base, HeadRef: "HEAD"}, true)
	if e != nil {
		t.Fatal(e)
	}
	r := completedReview(t, a, id)
	if r.State != "Ready" || r.Checks[3].Frames != 3 {
		t.Fatalf("journey did not pass %+v", r.Checks)
	}
	replay, e := a.reviewReplay(r)
	if e != nil || len(replay.Frames) != 3 || replay.Head != r.Head {
		t.Fatal("expected revision-pinned replay", e)
	}
}

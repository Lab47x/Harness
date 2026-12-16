package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestReviewRejectsOtherBranchAtSameCommit(t *testing.T) {
	tree := workFixture(t)
	ctx := t.Context()
	branch, e := reviewGit(tree.Repo, "branch", "--show-current")
	if e != nil {
		t.Fatal(e)
	}
	branch = strings.TrimSpace(branch)
	name := "harness/test/proposal"
	_, e = tree.edit(ctx, tree.sources(ctx, nil), []workerEdit{{"a.txt", "hello", "hello!"}}, name)
	if e != nil {
		t.Fatal(e)
	}
	var cases []review
	for _, base := range []string{branch, "HEAD", tree.Base} {
		r := review{Repo: tree.Repo, BaseRef: base, HeadRef: name}
		if err := localReviewSnapshot(&r); err != nil || r.Target != branch {
			t.Fatal("destination missing", r.Target, err)
		}
		cases = append(cases, r)
	}
	if _, e := workGit(ctx, tree.Repo, "", "checkout", "-qb", "other"); e != nil {
		t.Fatal(e)
	}
	for _, r := range cases {
		if e := mergeLocalReview(&r); e == nil {
			t.Fatal("wrong branch merged", r.BaseRef)
		}
	}
	if tip, err := reviewCommit(tree.Repo, "HEAD"); err != nil || tip != tree.Base {
		t.Fatal("wrong target moved")
	}
}
func TestReviewManualBranchReplacementLosesOwnership(t *testing.T) {
	tree := workFixture(t)
	app, _ := engineFixture(t, tree.Repo, nil)
	name := "harness/test/proposal"
	commit, e := tree.edit(t.Context(), tree.sources(t.Context(), nil), []workerEdit{{"a.txt", "hello", "hello!"}}, name)
	if e != nil {
		t.Fatal(e)
	}
	original := review{Project: "test", Repo: tree.Repo, BaseRef: tree.Base, HeadRef: name, Own: true}
	id, e := app.startReview(original, true)
	if e != nil {
		t.Fatal(e)
	}
	completedReview(t, app, id)
	other, e := tree.edit(t.Context(), tree.sources(t.Context(), nil), []workerEdit{{"a.txt", "hello", "manual change"}}, "harness/test/other")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = workGit(t.Context(), tree.Repo, "", "update-ref", "refs/heads/"+name, other, commit); e != nil {
		t.Fatal(e)
	}
	original.Own = false
	if _, e = app.startReview(original, true); e != nil {
		t.Fatal(e)
	}
	got := completedReview(t, app, id)
	if got.Own || got.Head != other {
		t.Fatal("unowned branch gained push permission")
	}
	if e = app.sendFindings(got, nil, true); e == nil {
		t.Fatal("automatic repair accepted")
	}
}

func fakeReviewHost(t *testing.T, provider string, route func(*http.Request) any) reviewHostClient {
	t.Helper()
	return reviewHostClient{reviewGrant: reviewGrant{Provider: provider, Slug: "team/repo"}, base: "https://example.invalid", http: &http.Client{Transport: reviewTransport(func(req *http.Request) (*http.Response, error) {
		value := route(req)
		if e, ok := value.(error); ok {
			return nil, e
		}
		body, ok := value.(string)
		if !ok {
			b, e := json.Marshal(value)
			if e != nil {
				t.Fatal(e)
			}
			body = string(b)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}}
}
func TestReviewSyncRejectsUnreviewedReplacement(t *testing.T) {
	for _, mode := range []string{"filtered", "failed", "cancelled"} {
		t.Run(mode, func(t *testing.T) {
			app := &App{dir: t.TempDir()}
			req := hostRequest{Number: 9, State: "open", ChangedFiles: 1}
			req.Head.SHA = "new"
			req.Base.SHA = "base"
			req.Base.Ref = "main"
			h := fakeReviewHost(t, "GitHub", func(r *http.Request) any {
				if r.Method != "GET" {
					t.Fatal("unexpected write")
				}
				if r.Header.Get("Accept") == "application/vnd.github.diff" {
					if mode == "cancelled" {
						t.Fatal("cancelled review restarted")
					}
					if mode == "failed" {
						return errors.New("unavailable")
					}
					return "diff --git a/a.go b/a.go\n+change\n"
				}
				return req
			})
			h.File = "*.md"
			r := &review{Project: "test", Repo: "repo", ID: "id", Number: 9, Target: "main", Host: h.identity()}
			r.Head = "old"
			r.Base = "base"
			r.State = "Ready"
			if mode == "cancelled" {
				r.Head = "new"
				interruptReview(r, "Cancelled by user")
			}
			if e := app.reviewWrite(func(s *reviewStore) error { s.Items = []*review{r}; return nil }); e != nil {
				t.Fatal(e)
			}
			_, e := app.importReview(h, "test", "repo", 9, false)
			if (e != nil) != (mode == "failed") {
				t.Fatal(e)
			}
			s, e := app.reviewData()
			if e != nil || s.byID("id").State != "Stale" {
				t.Fatal("old approval survived", e)
			}
		})
	}
}
func TestReviewCIMatchesExactCommitAndCompletion(t *testing.T) {
	for _, test := range []struct{ head, status, want string }{
		{"current", "completed", "Passed"}, {"other", "completed", "Incomplete"}, {"current", "in_progress", "Failed"},
	} {
		h := fakeReviewHost(t, "GitHub", func(req *http.Request) any {
			if strings.Contains(req.URL.Path, "check-runs") {
				return reviewPayload{"check_runs": []reviewPayload{{"name": "build", "status": test.status, "conclusion": "success", "head_sha": test.head}}}
			}
			return reviewPayload{"statuses": []hostStatus{}}
		})
		r := &review{}
		r.Head = "current"
		if got := h.test(r, "build"); got.State != test.want {
			t.Fatal("incorrect gate", test, got)
		}
	}
}

func TestReviewHostMergeConditions(t *testing.T) {
	for _, provider := range []string{"GitHub", "GitLab"} {
		t.Run(provider, func(t *testing.T) {
			mergeable := true
			meta := hostRequest{State: "open", Number: 3, Mergeable: &mergeable, MergeableState: "clean"}
			meta.Base.SHA = "base"
			meta.Head.SHA = "tip"
			meta.Base.Ref = "main"
			meta.Head.Ref = "work"
			if provider == "GitLab" {
				meta = hostRequest{State: "opened", IID: 3, TargetBranch: "main", SourceBranch: "work", Detailed: "mergeable"}
				meta.Refs.Head = "tip"
				meta.Refs.Base = "base"
				meta.Refs.Start = "start"
			}
			calls := 0
			h := fakeReviewHost(t, provider, func(req *http.Request) any {
				if req.Method == "GET" {
					return meta
				}
				calls++
				var body struct{ SHA string }
				if req.Method != "PUT" || !strings.HasSuffix(req.URL.Path, "/3/merge") || json.NewDecoder(req.Body).Decode(&body) != nil || body.SHA != "tip" {
					t.Fatal("wrong merge request")
				}
				return hostRequest{Merged: true, State: "merged"}
			})
			r := &review{Number: 3}
			if _, err := h.readMeta(r); err != nil {
				t.Fatal(err)
			}
			r.State = "Ready"
			if h.mergeReviewed(r, r.Head) == nil {
				t.Fatal("write without grant")
			}
			h.Merge = true
			if h.mergeReviewed(r, "another") == nil {
				t.Fatal("write without confirmation")
			}
			meta.Draft = true
			if h.mergeReviewed(r, r.Head) == nil {
				t.Fatal("draft merged")
			}
			meta.Draft = false
			meta.Detailed = "blocked"
			meta.MergeableState = "blocked"
			if h.mergeReviewed(r, r.Head) == nil {
				t.Fatal("host block ignored")
			}
			meta.Detailed = "mergeable"
			meta.MergeableState = "clean"
			r.Target = "other"
			if h.mergeReviewed(r, r.Head) == nil {
				t.Fatal("target changed")
			}
			r.Target = "main"
			if e := h.mergeReviewed(r, r.Head); e != nil || calls != 1 {
				t.Fatal("wrong number of writes", calls, e)
			}
		})
	}
}

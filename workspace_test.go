package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDesktopLocalSession(t *testing.T) {
	d := &desktop{root: t.TempDir(), ctx: t.Context()}
	t.Cleanup(d.finish)
	handler := d.handler(false)
	send := func(path, body, token, origin string) *httptest.ResponseRecorder {
		method := "GET"
		if body != "" {
			method = "POST"
		}
		r := httptest.NewRequest(method, "http://127.0.0.1:4782"+path, strings.NewReader(body))
		r.Header.Set("X-Harness", "1")
		r.Header.Set("X-Session", token)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	if send("/api/session", "", "", "https://untrusted.example").Code != 403 {
		t.Fatal("accepted invalid origin")
	}
	if send("/api/projects", "", "", "").Code != 401 {
		t.Fatal("projects opened before activation")
	}
	var response struct{ Session string }
	out := send("/api/session", "", "", "")
	if json.Unmarshal(out.Body.Bytes(), &response) != nil || response.Session == "" {
		t.Fatal("workspace did not activate")
	}
	if send("/api/session", `{"background":true}`, "incorrect", "").Code != 403 {
		t.Fatal("untrusted background change")
	}
	if send("/api/session", `{"background":true}`, response.Session, "").Code != 200 || !d.background {
		t.Fatal("background mode")
	}
	if send("/api/projects", `{"name":"First","kind":"coding"}`, response.Session, "").Code != 200 {
		t.Fatal("creating first project")
	}
	if send("/api/projects", `{"name":"First","kind":"coding","repos":["../inaccessible"]}`, response.Session, "").Code != 400 {
		t.Fatal("accepted relative checkout")
	}
}

func TestProjectContextAndUndo(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "a", Instructions: "Write small changes"}
	q := Project{ID: "b", Instructions: "Other project"}
	if err := a.save("projects", []Project{p, q}); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := a.remember(p.ID, "Use the new renderer"); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.changeNote(p.ID, "", "token=example42", false); err == nil {
		t.Fatal("saved a credential")
	}
	if s := a.contextFor(q); s != q.Instructions {
		t.Fatal("leaked a note across projects")
	}
	var records []note
	if err := a.load("memory-a", &records); err != nil || len(records) != 1 || !records[0].Learned {
		t.Fatal("missing or duplicate note")
	}
	for _, want := range []bool{false, true} {
		if err := a.changeNote(p.ID, records[0].ID, "", false); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(a.contextFor(p), "new renderer") != want {
			t.Fatal("forget or restore failed")
		}
	}
	p.NoMemory = true
	if err := a.save("projects", []Project{p, q}); err != nil {
		t.Fatal(err)
	}
	if err := a.remember(p.ID, "do not learn"); err != nil || a.contextFor(p) != p.Instructions {
		t.Fatal("memory was still active")
	}
	if err := a.load("memory-a", &records); err != nil || len(records) != 1 {
		t.Fatal("memory persisted when disabled")
	}
}

func TestSchedulerSleepAndOverlap(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "overlap", Kind: "coding"}
	a.engine.active = map[string]*runJob{p.ID: {}}
	now := time.Date(2026, 12, 16, 10, 35, 0, 0, time.Local)
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	next := time.Date(2026, 12, 2, 10, 0, 0, 0, time.Local)
	var jobs []schedule
	for _, rate := range []string{"once", "hourly", "daily", "weekly"} {
		jobs = append(jobs, schedule{ID: rate, ProjectID: p.ID, Prompt: "test", Rate: rate, Next: next, Enabled: true})
	}
	if err := a.save("schedules", jobs); err != nil {
		t.Fatal(err)
	}
	a.runDue(now)
	a.runDue(now)
	if err := a.load("schedules", &jobs); err != nil {
		t.Fatal(err)
	}
	want := []time.Time{next, next.Add(337 * time.Hour), next.AddDate(0, 0, 15), next.AddDate(0, 0, 21)}
	for i, j := range jobs {
		if len(j.History) != 1 || !strings.Contains(j.History[0], "Skipped overlapping run") || j.Enabled != (i != 0) || !j.Next.Equal(want[i]) {
			t.Errorf("unexpected schedule %+v", j)
		}
	}
}

func TestSkillPreviewPinAndScopes(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("HOME", dir)
	t.Setenv("USERPROFILE", dir)
	p := Project{ID: "abc", Kind: "coding"}
	a := &App{dir: t.TempDir()}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	a.registerSkills(mux)
	run := func(cmd any, code int) skill {
		t.Helper()
		data, err := json.Marshal(cmd)
		if err != nil {
			t.Fatal(err)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/skills?project=abc", strings.NewReader(string(data))))
		if w.Code != code {
			t.Fatalf("%d, wanted %d: %s", w.Code, code, w.Body.String())
		}
		var result skill
		if code == 200 && json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal("bad result")
		}
		return result
	}
	file := filepath.Join(dir, "SKILL.md")
	if err := os.WriteFile(file, []byte("---\nname: Changelog\ndescription: Release notes\n---\npinned instructions"), 0600); err != nil {
		t.Fatal(err)
	}
	s := run(map[string]any{"action": "preview", "path": dir}, 200)
	if s.Name != "Changelog" || s.Description != "Release notes" {
		t.Fatal("missing frontmatter")
	}
	run(map[string]any{"action": "install", "item": s}, 200)
	if err := os.WriteFile(file, []byte("unreviewed content"), 0600); err != nil {
		t.Fatal(err)
	}
	if a.contextFor(p) != "" {
		t.Fatal("unexpected skill activation")
	}
	p.Skills = []string{s.ID}
	if got := a.contextFor(p); !strings.Contains(got, "pinned instructions") || strings.Contains(got, "unreviewed") {
		t.Fatal("unpinned content")
	}
	s.Text = "changed"
	run(map[string]any{"action": "install", "item": s}, 400)
	run(map[string]any{"action": "browse", "repo": "../escape"}, 400)
	run(map[string]any{"action": "preview", "repo": "owner/name", "path": "../SKILL.md", "revision": strings.Repeat("0", 40)}, 400)
}

func TestContextPrioritisesRelevantNotesAndKeepsHistory(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "client"}
	if err := a.changeNote(p.ID, "", "Compositor uses linear colour", false); err != nil {
		t.Fatal(err)
	}
	var original []note
	if err := a.load("memory-client", &original); err != nil {
		t.Fatal(err)
	}
	if err := a.changeNote(p.ID, original[0].ID, "Compositor uses sRGB", false); err != nil {
		t.Fatal(err)
	}
	for _, c := range []string{"a", "b", "c", "d"} {
		if err := a.changeNote(p.ID, "", strings.Repeat(c, 3960), false); err != nil {
			t.Fatal(err)
		}
	}
	if got := a.contextFor(p, "Which compositor?"); !strings.Contains(got, "sRGB") || strings.Contains(got, "linear colour") {
		t.Fatal("wrong revision or order")
	}
	if err := a.changeNote(p.ID, original[0].ID, "", false); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(a.contextFor(p, "compositor"), "linear colour") {
		t.Fatal("lost note history")
	}
}

func TestActiveProposalHistory(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	one := newRun("alpha", "first")
	one.Changes = []Change{{Diff: "large private diff"}}
	one.Status = "complete"
	two := newRun("alpha", "follow-up")
	two.Continue = &runContinuation{RunID: one.ID}
	if err := a.recordRun(one); err != nil {
		t.Fatal(err)
	}
	if err := a.recordRun(two); err != nil {
		t.Fatal(err)
	}
	got := a.taskTurns("alpha", "latest")
	if len(got) != 2 || got[0].ID != two.ID || got[0].Status != "paused" || got[1].ID != one.ID || len(got[1].Changes) != 0 {
		t.Fatalf("wrong task context %+v", got)
	}
	if len(a.taskTurns("other", two.ID)) != 0 {
		t.Fatal("cross-project access")
	}
}

func TestFocusedTaskDuringCompletion(t *testing.T) {
	a := &App{dir: t.TempDir()}
	run := newRun("alpha", "finish this task")
	run.Status = "running"
	if err := a.recordRun(run); err != nil {
		t.Fatal(err)
	}

	// Model the completion section of launch. Readers opening this task
	// during the transition must see the saved result when the lock opens.
	a.engine.mu.Lock()
	a.engine.active = map[string]*runJob{"alpha": {id: run.ID}}
	const readers = 8
	started := make(chan struct{})
	results := make(chan []Run, readers)
	for range readers {
		go func(id string) {
			started <- struct{}{}
			results <- a.taskTurns("alpha", id)
		}(run.ID)
	}
	for range readers {
		<-started
	}
	run.Status = "complete"
	err := a.save("run-"+run.ID, run)
	delete(a.engine.active, "alpha")
	a.engine.mu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	for range readers {
		if turns := <-results; len(turns) != 1 || turns[0].Status != "complete" || turns[0].Error != "" {
			t.Errorf("unexpected focused task after completion: %+v", turns)
		}
	}
}

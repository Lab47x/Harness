package main

import (
	"bytes"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func awaitRevision(t *testing.T, a *App, p Project) mediaItem {
	t.Helper()
	for until := time.Now().Add(30 * time.Second); a.mediaActive(p.ID) && time.Now().Before(until); {
		time.Sleep(10 * time.Millisecond)
	}
	state, err := a.mediaData(p)
	if err != nil || len(state.Items) == 0 || a.mediaActive(p.ID) {
		t.Fatalf("no completed task: %v", err)
	}
	return state.Items[0]
}

func TestWorkflowRevisionVideo(t *testing.T) {
	for _, binary := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(binary); err != nil {
			t.Skip("install FFmpeg for the workflow render test")
		}
	}
	path := filepath.Join(t.TempDir(), "poster.png")
	var poster bytes.Buffer
	if err := png.Encode(&poster, image.NewRGBA(image.Rect(0, 0, 320, 180))); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, poster.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	var still string
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		prompt := readModelPrompt(r)
		for _, expected := range []string{"Playhead 80.000 seconds", "Requested output video", "saved research", "Include coverText", "Refresh the title", "exact destinations", "Research from last week", "poster.png", "approved.example.org"} {
			if !strings.Contains(prompt, expected) {
				t.Errorf("missing %s in revision prompt", expected)
			}
		}
		for _, unexpected := range []string{"Research the supplied material", "excluded.example.org", "private-account", "old-video-link", "old-grant", "Original upload task"} {
			if strings.Contains(prompt, unexpected) {
				t.Errorf("unexpected %q in revision prompt", unexpected)
			}
		}
		mockModelText(w, modelData(mediaPlan{
			Kind: "video", Title: "Revised film", Description: "New soundtrack", Tags: []string{"nature"},
			CoverText: "New headline", CoverAt: 0.2, Clips: []mediaClip{{Source: still, Duration: 0.6}},
			Drafts: map[string]string{"instagram": "A new day", "linkedin": "New music for our film", "other": "Unrequested"},
		}))
	})
	p := Project{ID: "test", Kind: "creative", Sources: []string{path, "https://approved.example.org/source", "https://excluded.example.org/other"}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	sources := a.mediaSources(p)
	still = sources[0].ID
	now := time.Now()
	parent := mediaItem{
		ID: "version-one", WorkflowID: "weekly", WorkflowName: "Weekly film", Prompt: "Original upload task", Kind: "video", Status: "complete",
		Plan:            mediaPlan{Title: "Old film", CoverText: "Old cover", Drafts: map[string]string{"instagram": "old", "linkedin": "old"}},
		WorkflowSources: []string{still, sources[1].ID}, SourceIDs: []string{still},
		Research: "Research from last week", Evidence: []channelSample{{Title: "Source title"}},
		YouTube: &youtubeTarget{Channel: "private-account"}, YouTubeStatus: "saved", YouTubeURL: "old-video-link", YouTubeMessage: "old-grant",
		Handoffs: []mediaHandoff{{Channel: "private-account", PublicConfirmedAt: &now}},
	}
	if err := a.save("media-items-test", []mediaItem{parent}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	a.registerMedia(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/media", strings.NewReader(`{"projectId":"test","parentId":"version-one","prompt":"change music at 1:20","workflowId":"ignored","workflow":{"name":"ignored"}}`)))
	if rec.Code != 200 {
		t.Fatal(rec.Body.String())
	}
	x := awaitRevision(t, a, p)
	if x.Status != "complete" || x.Kind != "video" || x.ParentID != parent.ID || x.WorkflowID != parent.WorkflowID || x.WorkflowName != parent.WorkflowName || x.Playhead != 80 || calls.Load() != 1 {
		t.Fatalf("revision failed: %+v", x)
	}
	if !slices.Equal(x.WorkflowSources, parent.WorkflowSources) || !slices.Equal(x.SourceIDs, parent.SourceIDs) || !slices.Equal(x.Evidence, parent.Evidence) || x.Research != parent.Research {
		t.Fatal("lost source scope or research")
	}
	if x.ThumbnailDigest == "" || x.Plan.CoverText != "New headline" || len(x.Plan.Drafts) != 2 || x.Plan.Drafts["linkedin"] != "New music for our film" || x.Title != "Revised film" || x.Description != "New soundtrack" || !slices.Equal(x.Tags, []string{"nature"}) {
		t.Fatalf("unexpected package %+v", x)
	}
	if x.YouTube != nil || x.YouTubeURL != "" || x.YouTubeStatus != "" || x.YouTubeMessage != "" || len(x.Handoffs) != 0 {
		t.Fatal("delivery state carried into revision")
	}
}

func TestWorkflowRevisionScope(t *testing.T) {
	var calls atomic.Int32
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		switch calls.Add(1) {
		case 1, 2:
			if !strings.Contains(prompt, "one.example.org") || strings.Contains(prompt, "two.example.org") {
				t.Error("original scope lost")
			}
		case 3:
			if strings.Contains(prompt, "one.example.org") || !strings.Contains(prompt, "two.example.org") {
				t.Error("explicit replacement ignored")
			}
		default:
			t.Error("planner called with a missing source")
		}
		mockModelText(w, `{"kind":"text","answer":"Revised brief","drafts":{"instagram":"A short post"}}`)
	})
	p := Project{ID: "test", Kind: "creative", Sources: []string{"https://one.example.org"}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	if err := a.changeWorkflow(p, mediaAction{Workflow: &creativeWorkflow{Name: "Weekly brief", Prompt: "Write a brief", Kind: "text", Destinations: []string{"instagram"}}}); err != nil {
		t.Fatal(err)
	}
	state, err := a.mediaData(p)
	if err != nil {
		t.Fatal(err)
	}
	id := state.Workflows[0].ID
	if err := a.runWorkflow(p, mediaAction{WorkflowID: id}); err != nil {
		t.Fatal(err)
	}
	x := awaitRevision(t, a, p)
	if !slices.Equal(x.WorkflowSources, []string{state.Sources[0].ID}) || len(x.SourceIDs) != 0 {
		t.Fatal("brief's exact original inputs were not saved")
	}
	if err := a.changeWorkflow(p, mediaAction{Action: "delete-workflow", WorkflowID: id}); err != nil {
		t.Fatal(err)
	}
	p.Sources = append(p.Sources, "https://two.example.org")
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	edit := func(ids ...string) {
		t.Helper()
		if err := a.submitMedia(p, mediaAction{ProjectID: p.ID, Prompt: "Use a shorter caption", ParentID: x.ID, SourceIDs: ids}); err != nil {
			t.Fatal(err)
		}
		x = awaitRevision(t, a, p)
	}
	edit()
	if x.Status != "complete" || x.WorkflowID != id || x.Plan.Drafts["instagram"] == "" {
		t.Fatal(x)
	}
	replacement := a.mediaSources(p)[1].ID
	edit(replacement)
	if x.Status != "complete" || !slices.Equal(x.WorkflowSources, []string{replacement}) {
		t.Fatal(x)
	}
	p.Sources = p.Sources[:1]
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	edit()
	if x.Status != "paused" || !strings.Contains(x.Error, "selected source changed") || calls.Load() != 3 {
		t.Fatal(x)
	}
}

func TestWorkflowRevisionBoundaries(t *testing.T) {
	x := mediaItem{ID: "version", Status: "complete", Kind: "video", WorkflowID: "film", SourceIDs: []string{"rendered"}}
	for _, q := range []mediaAction{
		{Kind: "auto"}, {Kind: "auto", ParentID: "other"}, {Kind: "auto", ParentID: x.ID, scheduled: true},
		{Kind: "video", ParentID: x.ID, Fresh: true}, {Kind: "image", ParentID: x.ID}, {Kind: "text", ParentID: x.ID},
	} {
		if q.revisesWorkflow(x) {
			t.Fatalf("unexpected revision %+v", q)
		}
	}
	templates := []creativeWorkflow{{ID: "film", SourceIDs: []string{"rendered", "other"}}}
	if !slices.Equal(x.workflowSources(templates), templates[0].SourceIDs) || !slices.Equal(x.workflowSources(nil), x.SourceIDs) {
		t.Fatal("incorrect migration")
	}
	x.WorkflowSources = []string{}
	if len(x.workflowSources(templates)) != 0 {
		t.Fatal("empty inventory expanded")
	}
}

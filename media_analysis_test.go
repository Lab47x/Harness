package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestAnalysisCues(t *testing.T) {
	black := make([]byte, analysisPixels)
	white := bytes.Repeat([]byte{255}, analysisPixels)
	frames := append(bytes.Repeat(black, 4), bytes.Repeat(white, 6)...)
	if cuts := sceneCuts(frames, 33); len(cuts) != 1 || cuts[0] != 34 {
		t.Fatal(cuts)
	}
	quiet := make([]byte, 3200)
	sound := bytes.Repeat([]byte{255, 7}, 1600)
	track := append(bytes.Repeat(quiet, 3), sound...)
	track = append(track, bytes.Repeat(quiet, 6)...)
	if spans := quietSpans(track, 33); len(spans) != 1 || spans[0] != [2]float64{33.4, 34} {
		t.Fatal(spans)
	}
}

func analysisFixture(t *testing.T, path string) (*App, Project, mediaSource) {
	t.Helper()
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "film", Kind: "creative", Sources: []string{path}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	sources := a.mediaSources(p)
	if len(sources) != 1 {
		t.Fatal(sources)
	}
	return a, p, sources[0]
}

func TestAnalysisNoteRestrictions(t *testing.T) {
	path := filepath.Join(t.TempDir(), "episode.wav")
	if err := os.WriteFile(path, []byte("sample"), 0600); err != nil {
		t.Fatal(err)
	}
	a, p, s := analysisFixture(t, path)
	q := mediaAction{SourceIDs: []string{s.ID}, Kind: "video"}
	n := sourceNote{SourceID: s.ID, Text: "Approved text", Expires: time.Now().Add(time.Minute).Unix()}
	n.Token = a.analysisBinding(p.ID, n)
	sources := map[string]mediaSource{s.ID: s}
	if prompt, err := a.sourceContext(p, q, sources, nil); err != nil || prompt != "" {
		t.Fatal(prompt, err)
	}
	prompt, err := a.sourceContext(p, q, sources, []sourceNote{n})
	if err != nil || !strings.Contains(prompt, n.Text) || strings.Contains(prompt, path) || strings.Contains(prompt, n.Token) {
		t.Fatal(prompt, err)
	}
	deny := func(p Project, q mediaAction, notes ...sourceNote) {
		t.Helper()
		if prompt, err := a.sourceContext(p, q, sources, notes); err == nil || prompt != "" {
			t.Fatal("expected rejection", prompt)
		}
	}
	deny(p, q, n, n)
	deny(Project{ID: "another"}, q, n)
	deny(p, mediaAction{}, n)
	bad := q
	bad.scheduled = true
	deny(p, bad, n)
	bad = q
	bad.YouTube = &youtubeTarget{}
	deny(p, bad, n)
	bad = q
	bad.Kind = "image"
	deny(p, bad, n)
	expired := n
	expired.Expires = time.Now().Add(-time.Minute).Unix()
	expired.Token = a.analysisBinding(p.ID, expired)
	deny(p, q, expired)
	edited := n
	edited.Text = "password=supersecret"
	deny(p, q, edited)
	settings := defaultProviders(p.ID)
	settings.LocalOnly = true
	if err := a.save("providers-"+p.ID, settings); err != nil {
		t.Fatal(err)
	}
	deny(p, q, n)
	settings.LocalOnly = false
	if err := a.save("providers-"+p.ID, settings); err != nil {
		t.Fatal(err)
	}
	if _, err := a.sourceContext(p, q, sources, []sourceNote{n}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("changed file"), 0600); err != nil {
		t.Fatal(err)
	}
	deny(p, q, n)
	if _, err := a.analysisSource(analysisRequest{ProjectID: p.ID, SourceID: s.ID}); err == nil {
		t.Fatal("stale source")
	}
}

func TestAnalysisLocalSpeech(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("requires shell fixture")
	}
	folder := t.TempDir()
	model := filepath.Join(folder, "model.bin")
	if err := os.WriteFile(model, []byte("sample model"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "whisper-cli"), []byte("#!/bin/sh\n/bin/cat >/dev/null\nprintf 'synthetic speech'\n"), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", folder)
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	pcm := bytes.Repeat([]byte{0, 16}, 3200)
	if _, err := a.localSourceSpeech(t.Context(), pcm); err == nil {
		t.Fatal("missing model")
	}
	if err := a.save("dictation", voiceConfig{Language: "auto", Model: model}); err != nil {
		t.Fatal(err)
	}
	if err := a.save("dictation-film", voiceProject{Provider: "cloud"}); err != nil {
		t.Fatal(err)
	}
	if speech, err := a.localSourceSpeech(t.Context(), pcm); err != nil || speech != "synthetic speech" {
		t.Fatal(speech, err)
	}
	files, err := os.ReadDir(folder)
	if err != nil || len(files) != 2 {
		t.Fatal(files, err)
	}
}

func TestAnalysisLocalScan(t *testing.T) {
	for _, cmd := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(cmd); err != nil {
			t.Skip("install FFmpeg and ffprobe for this test")
		}
	}
	path := filepath.Join(t.TempDir(), "footage.mp4")
	cmd := exec.CommandContext(t.Context(), "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=black:s=160x96:d=1[c0];color=white:s=160x96:d=1[c1];[c0][c1]concat=n=2:v=1:a=0", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "2", "-c:v", "mpeg4", "-c:a", "aac", path)
	if data, err := cmd.CombinedOutput(); err != nil {
		t.Fatal(err, string(data))
	}
	a, p, s := analysisFixture(t, path)
	mux := http.NewServeMux()
	a.registerSourceAnalysis(mux)
	q := analysisRequest{ProjectID: p.ID, SourceID: s.ID}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/media/analysis", strings.NewReader(modelData(q))))
	var n sourceNote
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(rec.Body.Bytes(), &n) != nil || n.SourceID != s.ID || n.Token == "" || !strings.Contains(n.Text, "· 1.00") || !strings.Contains(n.Text, "0.00–2.00") || strings.Contains(n.Text, "Transcript") {
		t.Fatal(rec.Body.String())
	}
	q.Start = 3
	if _, err := a.analyseSource(t.Context(), q); err == nil {
		t.Fatal("out of bounds")
	}
	q.Start = 0
	a.studio.renderSlot <- struct{}{}
	if _, err := a.analyseSource(t.Context(), q); err == nil {
		t.Fatal("concurrent render")
	}
	<-a.studio.renderSlot
}

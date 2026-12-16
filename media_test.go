package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestMediaStopTargetsDisplayedItem(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "creative", Kind: "creative", Name: "Studio"}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	cancelled := false
	a.studio.active = map[string]*activeMediaJob{p.ID: {itemID: "new", cancel: func() { cancelled = true }}}
	items := []mediaItem{
		{ID: "old", Status: "running"},
		{ID: "new", Status: "complete", YouTubeStatus: "uploading"},
	}
	if err := a.save("media-items-"+p.ID, items); err != nil {
		t.Fatal(err)
	}
	state, err := a.mediaData(p)
	if err != nil || len(state.Items) != 2 || state.Items[0].Status != "paused" || state.Items[1].YouTubeStatus != "uploading" {
		t.Fatalf("expected only the active upload to be stoppable: %+v, %v", state.Items, err)
	}
	mux := http.NewServeMux()
	a.registerMedia(mux)
	for _, id := range []string{"old", "", "new"} {
		body := strings.NewReader(`{"projectId":"creative","action":"stop","itemId":"` + id + `"}`)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/media", body))
		if w.Code != http.StatusOK || cancelled != (id == "new") {
			t.Fatalf("stop %q: cancelled=%t, status=%d, response=%s", id, cancelled, w.Code, w.Body)
		}
	}
}

func TestMediaSourceRestrictions(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	folder := t.TempDir()
	p := Project{ID: "creative", Kind: "creative", Name: "Studio", Sources: []string{folder, "https://example.org/article"}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "song.mp3"), []byte("abcde"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, ".hidden.jpg"), []byte("invisible"), 0600); err != nil {
		t.Fatal(err)
	}
	_ = os.Symlink(filepath.Join(folder, ".hidden.jpg"), filepath.Join(folder, "symlink.jpg"))
	sources := a.mediaSources(p)
	if len(sources) != 2 || sources[0].Name != "song.mp3" || sources[1].Kind != "link" {
		t.Fatalf("%+v", sources)
	}
	r := httptest.NewRequest("GET", sources[0].URL, nil)
	r.Header.Set("Range", "bytes=2-3")
	w := httptest.NewRecorder()
	a.mediaFile(w, r)
	if w.Code != 206 || w.Body.String() != "cd" {
		t.Fatalf("ranged request returned %d %s", w.Code, w.Body.String())
	}
	r = httptest.NewRequest("GET", strings.Replace(sources[0].URL, "projectId=creative", "projectId=other", 1), nil)
	if a.mediaAuthorized(r) {
		t.Fatal("token reused for different project")
	}
	if (&App{}).mediaAuthorized(httptest.NewRequest("GET", sources[0].URL, nil)) {
		t.Fatal("token reused across account change")
	}
	for _, addr := range []string{"127.0.0.1", "10.1.2.3", "169.254.169.254", "100.100.100.100", "::1", "192.168.1.2"} {
		if mediaPublicIP(netip.MustParseAddr(addr)) {
			t.Fatal("accepted non-public address", addr)
		}
	}
	txt := sourceText(strings.NewReader("<html><script>bad()</script><p>Good public reference</p><p>password=supersecret</p></html>"))
	if !strings.Contains(txt, "Good public reference") || strings.Contains(txt, "bad()") || strings.Contains(txt, "supersecret") {
		t.Fatal(txt)
	}
}

func TestMediaRealPreview(t *testing.T) {
	for _, cmd := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(cmd); err != nil {
			t.Skip("install ffmpeg and ffprobe for the render test")
		}
	}
	folder := t.TempDir()
	for _, args := range [][]string{
		{"-f", "lavfi", "-i", "color=red:s=320x180:d=1", "-f", "lavfi", "-i", "sine=frequency=420:duration=1", "-c:v", "libx264", "-c:a", "aac", "first.mp4"},
		{"-f", "lavfi", "-i", "color=blue:s=320x180:d=1", "-frames:v", "1", "second.png"},
		{"-f", "lavfi", "-i", "sine=frequency=210:duration=2", "sound.wav"},
	} {
		cmd := exec.CommandContext(t.Context(), "ffmpeg", append([]string{"-nostdin", "-v", "error"}, args...)...)
		cmd.Dir = folder
		if b, e := cmd.CombinedOutput(); e != nil {
			t.Fatal(e, string(b))
		}
	}
	var plan mediaPlan
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		if strings.Contains(prompt, "&token=") || strings.Contains(prompt, folder) {
			t.Error("path or playback capability in model request")
		}
		mockModelText(w, modelData(plan))
	})
	p := Project{ID: "test", Kind: "creative", Name: "Studio", Sources: []string{folder}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	s := a.mediaSources(p)
	if len(s) != 3 {
		t.Fatal(s)
	}
	plan = mediaPlan{Kind: "video", Answer: "Edited", Title: "Test", Clips: []mediaClip{{Source: s[0].ID, Duration: 0.8, Start: 0.1}, {Source: s[1].ID, Duration: 0.8, Fade: 0.2}}, Audio: []mediaClip{{Source: s[2].ID, At: 0.3, Duration: 0.8, Fade: 0.1}}, Captions: []mediaCaption{{Text: "100% ready: safe, literal text", At: 0.25, Duration: 0.8}}}
	if err := a.submitMedia(p, mediaAction{Prompt: "cut and mix", Kind: "video"}); err != nil {
		t.Fatal(err)
	}
	for end := time.Now().Add(30 * time.Second); a.mediaActive(p.ID) && time.Now().Before(end); {
		time.Sleep(25 * time.Millisecond)
	}
	state, err := a.mediaData(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Items) != 1 || state.Items[0].Status != "complete" {
		t.Fatalf("render failure %+v", state.Items)
	}
	x := state.Items[0]
	exports := t.TempDir()
	a.allowMediaExport(exports)
	dir, err := a.exportMedia(t.Context(), p.ID, x.ID, exports)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"video.mp4", "thumbnail.jpg", "post.json"} {
		info, e := os.Stat(filepath.Join(dir, name))
		if e != nil || info.Size() == 0 {
			t.Fatalf("missing %s in exported video", name)
		}
	}
	thumb := filepath.Join(a.mediaDir(p.ID), x.ID+".jpg")
	f, e := os.OpenFile(thumb, os.O_APPEND|os.O_WRONLY, 0600)
	if e != nil {
		t.Fatal(e)
	}
	if _, e = f.Write([]byte("changed")); e != nil {
		t.Fatal(e)
	}
	_ = f.Close()
	a.allowMediaExport(exports)
	if _, err = a.exportMedia(t.Context(), p.ID, x.ID, exports); err == nil {
		t.Fatal("modified thumbnail exported")
	}
	if entries, e := os.ReadDir(exports); e != nil || len(entries) != 1 {
		t.Fatal("failed export left partial package", entries, e)
	}
	for _, path := range []string{x.URL, x.Thumbnail} {
		w := httptest.NewRecorder()
		a.mediaFile(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 || w.Body.Len() < 100 {
			t.Fatalf("preview not available %d %d", w.Code, w.Body.Len())
		}
	}
	if err := os.WriteFile(filepath.Join(folder, "sound.wav"), []byte("replacement"), 0600); err != nil {
		t.Fatal(err)
	}
	state, err = a.mediaData(p)
	if err != nil || !state.Items[0].NeedsReview {
		t.Fatal("changed source missing review flag")
	}
	kind, contentType, body, err := imagePayload("gpt-image-1.5", "edit this", []string{s[1].path})
	if err != nil || kind != "edits" || !strings.HasPrefix(contentType, "multipart/form-data") || !bytes.Contains(body.Bytes(), []byte("image[]")) || bytes.Contains(body.Bytes(), []byte(folder)) {
		t.Fatal("invalid multipart request", err)
	}
}

func TestCreativeTimestampAndPackage(t *testing.T) {
	if previewPosition("change music at 1:20", 9) != 80 || previewPosition("change the music here", 9) != 9 {
		t.Fatal("playhead precedence")
	}
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "test", Kind: "creative"}
	item := mediaItem{ID: "first", Status: "complete", Kind: "text", Title: "Initial"}
	if err := a.save("media-items-test", []mediaItem{item}); err != nil {
		t.Fatal(err)
	}
	if err := a.updatePackage("test", mediaAction{ItemID: "first", Title: "Revised", Tags: []string{"demo"}}); err != nil {
		t.Fatal(err)
	}
	state, err := a.mediaData(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Items) != 1 || state.Items[0].Title != "Revised" || state.Items[0].Plan.Tags[0] != "demo" {
		t.Fatal("metadata edit lost")
	}
}

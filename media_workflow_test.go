package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/draw"
	"image/jpeg"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCreativeWorkflowRoundTrip(t *testing.T) {
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	if err := a.save("projects", []Project{{ID: "a", Kind: "creative"}, {ID: "b", Kind: "creative"}}); err != nil {
		t.Fatal(err)
	}
	m := http.NewServeMux()
	a.registerMedia(m)
	send := func(body string, want int) string {
		w := httptest.NewRecorder()
		m.ServeHTTP(w, httptest.NewRequest("POST", "/api/media", strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("got %d want %d %s", w.Code, want, w.Body.String())
		}
		return w.Body.String()
	}
	body := send(`{"projectId":"a","action":"save-workflow","workflow":{"name":"Weekly update","prompt":"Make a short original film","kind":"video","channel":"UCaaaaaaaaaaaaaaaaaaaaaa","destinations":["instagram","linkedin"],"cover":true},"studioGrant":"temporary"}`, 200)
	var result struct {
		Workflows []struct {
			ID, Name, Channel string
			Cover             bool
			Destinations      []string
		}
	}
	if json.Unmarshal([]byte(body), &result) != nil || len(result.Workflows) != 1 || result.Workflows[0].ID == "" || !result.Workflows[0].Cover || len(result.Workflows[0].Destinations) != 2 || strings.Contains(body, "temporary") {
		t.Fatal(body)
	}
	id := result.Workflows[0].ID
	send(`{"projectId":"b","action":"run-workflow","workflowId":"`+id+`"}`, 400)
	send(`{"projectId":"a","action":"save-workflow","workflow":{"name":"Bad","kind":"video","prompt":"Generate","channel":"https://other.test","destinations":["public"]}}`, 400)
	got := send(`{"projectId":"a","action":"delete-workflow","workflowId":"`+id+`"}`, 200)
	if strings.Contains(got, "Weekly update") {
		t.Fatal(got)
	}
	send(`{"projectId":"a","action":"run-workflow","workflowId":"`+id+`"}`, 400)
}

func TestResearchSourceBinding(t *testing.T) {
	const actor = "UCaaaaaaaaaaaaaaaaaaaaaa"
	feed := `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><yt:channelId>` + actor + `</yt:channelId><entry><yt:channelId>` + actor + `</yt:channelId><yt:videoId>ABCDEFGHIJK</yt:videoId><title>Rainy day</title><published>2026-01-02T00:00:00Z</published></entry></feed>`
	sample, err := readChannelFeed(strings.NewReader(feed), actor)
	if err != nil || len(sample) != 1 || sample[0].Title != "Rainy day" || sample[0].URL != "https://www.youtube.com/watch?v=ABCDEFGHIJK" {
		t.Fatal(err, sample)
	}
	for _, bad := range []string{strings.Replace(feed, actor, "UCbbbbbbbbbbbbbbbbbbbbbb", 1), strings.Replace(feed, "ABCDEFGHIJK", "bad", 1), "<feed/>"} {
		if _, err := readChannelFeed(strings.NewReader(bad), actor); err == nil {
			t.Fatal("accepted invalid evidence")
		}
	}
}

func TestWorkflowScheduleResearchAndDrafts(t *testing.T) {
	var calls atomic.Int32
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		switch calls.Add(1) {
		case 1:
			if !strings.Contains(prompt, "Research the supplied") || !strings.Contains(prompt, "Field notes") {
				t.Error("expected research from approved excerpt")
			}
			mockModelText(w, "Use contrasting seasons.")
		case 2:
			if !strings.Contains(prompt, "contrasting seasons") {
				t.Error("brief lost")
			}
			mockModelText(w, `{"kind":"text","title":"Gardens","answer":"Watch the seasons","drafts":{"instagram":"Spring blooms #spring","linkedin":"Four seasons of community gardening","other":"never"}}`)
		default:
			t.Error("unexpected request")
		}
	})
	p := Project{ID: "test", Name: "Studio", Kind: "creative", Sources: []string{"https://example.org/source"}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	if err := a.save("import-test-"+hashID(p.Sources[0]), map[string]string{"Excerpt": "Field notes"}); err != nil {
		t.Fatal(err)
	}
	if err := a.changeWorkflow(p, mediaAction{Workflow: &creativeWorkflow{Name: "Series", Kind: "text", Prompt: "Produce an outline", Destinations: []string{"linkedin", "instagram"}}}); err != nil {
		t.Fatal(err)
	}
	state, _ := a.mediaData(p)
	m := http.NewServeMux()
	a.registerWorkspace(m)
	req := httptest.NewRequest("POST", "/api/schedules", strings.NewReader(`{"projectId":"test","workflowId":"`+state.Workflows[0].ID+`","rate":"once","next":"2025-03-12T09:00:00Z"}`))
	res := httptest.NewRecorder()
	m.ServeHTTP(res, req)
	if res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	a.runDue(time.Now())
	for end := time.Now().Add(5 * time.Second); a.mediaActive(p.ID) && time.Now().Before(end); {
		time.Sleep(10 * time.Millisecond)
	}
	state, _ = a.mediaData(p)
	if len(state.Items) != 1 || state.Items[0].Status != "complete" || !strings.Contains(modelData(state.Items[0]), "Spring blooms") || strings.Contains(modelData(state.Items[0]), "never") || calls.Load() != 2 {
		t.Fatalf("unexpected workflow result %+v", state.Items)
	}
}

func TestWorkflowThumbnail(t *testing.T) {
	for _, cmd := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(cmd); err != nil {
			t.Skip("requires local video tools")
		}
	}
	folder := t.TempDir()
	file, err := os.Create(filepath.Join(folder, "still.png"))
	if err != nil {
		t.Fatal(err)
	}
	im := image.NewRGBA(image.Rect(0, 0, 320, 180))
	draw.Draw(im, im.Bounds(), image.Black, image.Point{}, draw.Src)
	if err = png.Encode(file, im); err != nil {
		t.Fatal(err)
	}
	file.Close()
	a := &App{ctx: t.Context(), dir: t.TempDir()}
	src := a.mediaSources(Project{ID: "a", Sources: []string{folder}})[0]
	plan := mediaPlan{CoverText: "100% Original", CoverAt: 0.2, Clips: []mediaClip{{Source: src.ID, Duration: 3.2}}, Drafts: map[string]string{"instagram": "Spring"}}
	out := filepath.Join(folder, "render")
	if err = a.render(t.Context(), plan, map[string]mediaSource{src.ID: src}, out+".mp4"); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(out + ".mp4")
	if err != nil {
		t.Fatal(err)
	}
	moov, mdat := bytes.Index(data, []byte("moov")), bytes.Index(data, []byte("mdat"))
	if moov < 0 || mdat < moov || bytes.Contains(data[:mdat], []byte("elst")) {
		t.Fatal("Instagram workflow must produce fast-start MP4 without edit lists")
	}
	thumb, err := os.Open(out + ".jpg")
	if err != nil {
		t.Fatal(err)
	}
	defer thumb.Close()
	pic, err := jpeg.Decode(thumb)
	if err != nil {
		t.Fatal(err)
	}
	bright := 0
	for y := 0; y < pic.Bounds().Dy(); y += 2 {
		for x := 0; x < pic.Bounds().Dx(); x += 2 {
			r, g, b, _ := pic.At(x, y).RGBA()
			if min(r, g, b) > 50000 {
				bright++
			}
		}
	}
	if bright < 100 {
		t.Fatal("missing title on workflow cover", bright)
	}
}

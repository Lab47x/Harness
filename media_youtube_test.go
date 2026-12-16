package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// Only the extension is simulated. Pairing, the HTTP endpoint, media checks,
// asynchronous transfer and persistence use the real desktop implementation.
const testChannel = "UCaaaaaaaaaaaaaaaaaaaaaa"
const testGrant = "10000000-1111-2222-3333-444444444444"

type studioPeer struct {
	t      *testing.T
	a      *App
	p      Project
	c      *websocket.Conn
	target *youtubeTarget
}

func pairStudio(t *testing.T, a *App, p Project) *studioPeer {
	t.Helper()
	code, err := a.bridge.pair(p)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(a.bridge.close)
	port, key, _ := strings.Cut(code, ".")
	dial := websocket.Dialer{HandshakeTimeout: 3 * time.Second}
	c, resp, err := dial.Dial("ws://127.0.0.1:"+port+"/pair", http.Header{"Origin": []string{"chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}})
	if err != nil {
		if resp != nil {
			resp.Body.Close()
		}
		t.Fatal(err)
	}
	kids, altered := false, true
	f := &studioPeer{t, a, p, c, &youtubeTarget{Channel: testChannel, Kids: &kids, Altered: &altered}}
	t.Cleanup(func() { c.Close(); f.idle() })
	f.send(map[string]string{"key": key, "origin": studioOrigin})
	var hello struct{ Action, Origin string }
	f.read(&hello)
	if hello.Action != "connected" || hello.Origin != studioOrigin {
		t.Fatal("extension not paired")
	}
	f.allow()
	return f
}

func (f *studioPeer) send(msg any) {
	f.t.Helper()
	f.c.SetWriteDeadline(time.Now().Add(4 * time.Second))
	if err := f.c.WriteJSON(msg); err != nil {
		f.t.Fatal(err)
	}
}

func (f *studioPeer) read(msg any) {
	f.t.Helper()
	f.c.SetReadDeadline(time.Now().Add(15 * time.Second))
	if err := f.c.ReadJSON(msg); err != nil {
		f.t.Fatal(err)
	}
}

func (f *studioPeer) allow() {
	f.t.Helper()
	f.send(map[string]string{"action": "studio-allow", "origin": studioOrigin, "request": testGrant, "channel": testChannel})
	var ack struct {
		OK                       bool
		Action, Channel, Request string
	}
	f.read(&ack)
	if !ack.OK || ack.Action != "studio-allowed" || ack.Channel != testChannel || ack.Request != testGrant {
		f.t.Fatal("grant not acknowledged")
	}
}

func (f *studioPeer) idle() {
	f.t.Helper()
	for deadline := time.Now().Add(5 * time.Second); f.a.mediaActive(f.p.ID); {
		if time.Now().After(deadline) {
			f.t.Fatal("studio task still active")
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func (f *studioPeer) grantID() string {
	f.t.Helper()
	s, err := f.a.studioSession(f.p.ID, testChannel)
	if err != nil || s.id == "" || s.id == testGrant {
		f.t.Fatal("missing independent approval identifier")
	}
	return s.id
}

func (f *studioPeer) upload(id string, target *youtubeTarget, want int) {
	f.t.Helper()
	mux := http.NewServeMux()
	f.a.registerMedia(mux)
	q := mediaAction{ProjectID: f.p.ID, ItemID: id, Action: "youtube", YouTube: target, StudioGrant: f.grantID()}
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/media", strings.NewReader(modelData(q))))
	if w.Code != want {
		f.t.Fatalf("HTTP %d, want %d, %s", w.Code, want, w.Body.String())
	}
}

func testStudioVersion(t *testing.T) (*studioPeer, mediaItem) {
	t.Helper()
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	p := Project{ID: "project", Name: "Test", Kind: "creative"}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(a.mediaDir(p.ID), 0700); err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(a.mediaDir(p.ID), "film")
	x := mediaItem{ID: "film", Path: base + ".mp4", Kind: "video", Status: "complete", Title: "Studio fixture", Description: "Synthetic motion", Tags: []string{"one", "two"}, Prompt: "Never send the original prompt"}
	// Force a partial final chunk after two full 512 KiB chunks.
	video := append([]byte("\x00\x00\x00\x18ftypisom\x00\x00\x00\x00isommp42"), bytes.Repeat([]byte{7}, 1<<20)...)
	if err := os.WriteFile(x.Path, video, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(base+".jpg", []byte{0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0}, 0600); err != nil {
		t.Fatal(err)
	}
	if err := a.sealMedia(t.Context(), p.ID, &x); err != nil {
		t.Fatal(err)
	}
	if err := a.save("media-items-"+p.ID, []mediaItem{x}); err != nil {
		t.Fatal(err)
	}
	return pairStudio(t, a, p), x
}

// process follows the real frame protocol and checks every chunk against the
// signed-off metadata, including the ordering of file selection and Save.
func (f *studioPeer) process(mode string) mediaItem {
	t := f.t
	t.Helper()
	var job, metadata string
	var head struct {
		Title, Description, VideoHash, ThumbnailHash, Visibility string
		Kids, Altered                                            *bool
		Tags                                                     []string
		VideoBytes, ThumbnailBytes                               int
	}
	data := map[string][]byte{"video": nil, "thumbnail": nil}
	seen := map[string]bool{}
	var stage, advance, count int
	for {
		var msg struct {
			Action, Operation, Request, Origin, Grant, Channel, Job string
			Payload                                                 json.RawMessage
		}
		f.read(&msg)
		if job == "" {
			job = msg.Job
		}
		if job == "" || msg.Job != job || msg.Grant != testGrant || msg.Origin != studioOrigin || msg.Channel != testChannel || msg.Action != "studio" || seen[msg.Request] || msg.Request == "" {
			t.Fatal("wrong grant, job, channel or request")
		}
		seen[msg.Request] = true
		reply := map[string]string{"action": "studio-reply", "origin": studioOrigin, "request": msg.Request, "state": "ok"}
		if msg.Operation == "start" {
			if metadata != "" || json.Unmarshal(msg.Payload, &head) != nil || head.Title != "Studio fixture" || head.Description != "Synthetic motion" || head.Visibility != "Unlisted" || head.Kids == nil || *head.Kids || head.Altered == nil || !*head.Altered || !slices.Equal(head.Tags, []string{"one", "two"}) {
				t.Fatalf("bad upload metadata %s", msg.Payload)
			}
			if bytes.Contains(msg.Payload, []byte(f.a.dir)) || bytes.Contains(msg.Payload, []byte("original prompt")) {
				t.Fatal("private metadata in Studio request")
			}
			metadata = string(msg.Payload)
		}
		if metadata == "" {
			t.Fatal("transfer before start")
		}
		switch msg.Operation {
		case "start":
		case "chunk":
			var chunk struct {
				Kind   string
				Offset int
				Data   []byte
			}
			if json.Unmarshal(msg.Payload, &chunk) != nil || stage != 0 {
				t.Fatal("malformed or late chunk")
			}
			received, ok := data[chunk.Kind]
			if !ok || chunk.Offset != len(received) || len(chunk.Data) == 0 || len(chunk.Data) > 512<<10 {
				t.Fatal("chunk order or size")
			}
			data[chunk.Kind] = append(received, chunk.Data...)
			if chunk.Kind == "video" {
				count++
			}
		case "stage":
			stage++
			if stage != 1 || string(msg.Payload) != metadata || len(data["video"]) != head.VideoBytes || len(data["thumbnail"]) != head.ThumbnailBytes ||
				fmt.Sprintf("%x", sha256.Sum256(data["video"])) != head.VideoHash || fmt.Sprintf("%x", sha256.Sum256(data["thumbnail"])) != head.ThumbnailHash {
				t.Fatal("wrong media or duplicate stage")
			}
			if mode != "render" && count < 3 {
				t.Fatal("untested chunk boundaries")
			}
		case "advance":
			advance++
			if stage != 1 || string(msg.Payload) != metadata || advance > 2 {
				t.Fatal("unexpected advance")
			}
			if mode == "revoke" {
				f.send(map[string]string{"action": "studio-revoke", "origin": studioOrigin})
				// A late success after revoke must not turn this into a saved upload.
				reply["state"], reply["videoId"] = "saved", "abcdefghijk"
			} else if mode == "ambiguous" {
				reply["state"], reply["videoId"] = "saved", "bad"
			} else if mode == "saved" && advance == 1 {
				reply["state"] = "working"
			} else {
				reply["state"], reply["videoId"] = "saved", "abcdefghijk"
			}
		case "abort":
			if mode != "ambiguous" {
				t.Fatal("unexpected abort")
			}
		default:
			t.Fatal("unexpected operation", msg.Operation)
		}
		f.send(reply)
		if msg.Operation == "abort" || reply["state"] == "saved" && mode != "ambiguous" {
			break
		}
	}
	f.idle()
	state, err := f.a.mediaData(f.p)
	if err != nil || len(state.Items) != 1 {
		t.Fatal("missing result", err)
	}
	return state.Items[0]
}

func TestYouTubeRenewedGrant(t *testing.T) {
	f, x := testStudioVersion(t)
	id := f.grantID()
	f.allow()
	for _, stale := range []string{"", id} {
		q := mediaAction{ItemID: x.ID, YouTube: f.target, StudioGrant: stale}
		if err := f.a.uploadVersion(f.p, q); err != errStudioGrant {
			t.Fatal("accepted stale approval", err)
		}
	}
	if _, err := f.a.approvedStudio(f.p, f.target, "", true); err != nil {
		t.Fatal("renewed grant rejected for approved schedule", err)
	}
}

func TestYouTubeExistingVersion(t *testing.T) {
	f, x := testStudioVersion(t)
	for _, target := range []*youtubeTarget{nil, {Channel: testChannel, Kids: f.target.Kids}, {Channel: testChannel, Altered: f.target.Altered}, {Channel: "UC" + strings.Repeat("b", 22), Kids: f.target.Kids, Altered: f.target.Altered}} {
		f.upload(x.ID, target, 400)
	}
	if _, err := f.a.studioSession("other", testChannel); err == nil {
		t.Fatal("grant reused by other project")
	}
	f.upload(x.ID, f.target, 200)
	f.upload(x.ID, f.target, 400)
	got := f.process("saved")
	if got.YouTubeStatus != "saved" || got.YouTubeURL != "https://youtu.be/abcdefghijk" {
		t.Fatalf("receipt missing %s %s", got.YouTubeStatus, got.YouTubeMessage)
	}
	f.upload(x.ID, f.target, 400)
	if err := f.a.updatePackage(f.p.ID, mediaAction{ItemID: x.ID, Title: "Different title"}); err == nil {
		t.Fatal("changed submitted copy")
	}
	duplicate := x
	duplicate.ID = "otherVersion"
	if !alreadySent([]mediaItem{got}, duplicate) {
		t.Fatal("reuploading identical media")
	}
}

func TestYouTubeUncertainResult(t *testing.T) {
	for _, mode := range []string{"revoke", "ambiguous"} {
		t.Run(mode, func(t *testing.T) {
			f, x := testStudioVersion(t)
			f.upload(x.ID, f.target, 200)
			got := f.process(mode)
			if got.YouTubeStatus != "uncertain" || got.YouTubeURL != "" {
				t.Fatalf("uncertain upload reported as %s", got.YouTubeStatus)
			}
			if mode == "revoke" {
				if _, err := f.a.studioSession(f.p.ID, testChannel); err == nil {
					t.Fatal("grant remained after revoke")
				}
				f.allow()
			}
			f.upload(x.ID, f.target, 400)
		})
	}
}

func TestYouTubeMediaChanged(t *testing.T) {
	f, x := testStudioVersion(t)
	if err := os.WriteFile(x.Path, []byte("replacement"), 0600); err != nil {
		t.Fatal(err)
	}
	f.upload(x.ID, f.target, 200)
	f.idle()
	if got := mediaVersion(t, f.a, f.p, x.ID); got.YouTubeStatus != "blocked" || got.YouTubeURL != "" {
		t.Fatal("modified media was not blocked before staging")
	}
}

func TestYouTubeRenderAndUpload(t *testing.T) {
	for _, cmd := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(cmd); err != nil {
			t.Skip("FFmpeg and ffprobe required")
		}
	}
	folder := t.TempDir()
	cmd := exec.CommandContext(t.Context(), "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=blue:s=320x180:d=1", "-frames:v", "1", filepath.Join(folder, "test.png"))
	if b, err := cmd.CombinedOutput(); err != nil {
		t.Fatal(err, string(b))
	}
	var plan mediaPlan
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		if strings.Contains(prompt, testChannel) || strings.Contains(prompt, testGrant) {
			t.Error("model saw channel or access grant")
		}
		mockModelText(w, modelData(plan))
	})
	p := Project{ID: "test", Kind: "creative", Name: "Render", Sources: []string{folder}}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	sources := a.mediaSources(p)
	if len(sources) != 1 {
		t.Fatal("missing synthetic still")
	}
	plan = mediaPlan{Kind: "video", Title: "Studio fixture", Description: "Synthetic motion", Tags: []string{"one", "two"}, Clips: []mediaClip{{Source: sources[0].ID, Duration: 1}}}
	f := pairStudio(t, a, p)
	q := mediaAction{ProjectID: p.ID, Kind: "video", Prompt: "Make a short film.", YouTube: f.target, StudioGrant: f.grantID()}
	if err := a.submitMedia(p, q); err != nil {
		t.Fatal(err)
	}
	got := f.process("render")
	if got.Status != "complete" || got.YouTubeStatus != "saved" || got.YouTubeURL != "https://youtu.be/abcdefghijk" {
		t.Fatalf("unexpected result %+v", got)
	}
}

func TestYouTubeUnchangedPackage(t *testing.T) {
	for _, status := range []string{"saved", "uncertain", "uploading"} {
		t.Run(status, func(t *testing.T) {
			a := &App{dir: t.TempDir()}
			x := mediaItem{ID: "video", Kind: "video", Status: "complete", YouTubeStatus: status,
				Title: "Title", Description: "Description", Tags: []string{"tag"}}
			if err := a.save("media-items-project", []mediaItem{x}); err != nil {
				t.Fatal(err)
			}
			q := mediaAction{ItemID: x.ID, Title: x.Title, Description: x.Description, Tags: x.Tags}
			if err := a.updatePackage("project", q); err != nil {
				t.Fatalf("unchanged copy blocked export or handoff: %v", err)
			}
			q.Tags = []string{"edited"}
			if err := a.updatePackage("project", q); err == nil {
				t.Fatal("allowed a change to submitted copy")
			}
		})
	}
}

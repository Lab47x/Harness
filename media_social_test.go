package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/zalando/go-keyring"
)

const socialTestToken = "synthetic-connect-token-123"

type socialMock struct {
	t                                            *testing.T
	profile, page, processing                    string
	redirects, timeout, badReceipt, badContainer bool
	lookups, creates, uploads, publishes         int
	video                                        []byte
}

func (s *socialMock) RoundTrip(r *http.Request) (*http.Response, error) {
	t := s.t
	t.Helper()
	auth := "Bearer "
	if r.URL.Host == "rupload.facebook.com" {
		auth = "OAuth "
	}
	if r.Header.Get("Authorization") != auth+socialTestToken || strings.Contains(r.URL.String(), socialTestToken) {
		t.Fatal("wrong token scope")
	}
	response := &http.Response{StatusCode: 200, Header: http.Header{}}
	body := ""
	if s.redirects {
		if r.URL.Host != "api.linkedin.com" {
			t.Fatal("followed redirect")
		}
		response.StatusCode = 307
		response.Header.Set("Location", "https://untrusted.invalid")
		body = socialTestToken
	} else {
		switch {
		case r.URL.String() == socialProfile && r.Method == "GET":
			s.lookups++
			body = fmt.Sprintf(`{"sub":"%s","name":"Test User"}`, s.profile)
		case r.URL.String() == socialPosts && r.Method == "POST":
			s.publishes++
			var post struct{ Author, Commentary, LifecycleState, Visibility string }
			if json.NewDecoder(r.Body).Decode(&post) != nil || post.Author != "urn:li:person:member1" || post.Commentary != `A \#day \@work \(hello\)` || post.Visibility != "PUBLIC" || post.LifecycleState != "PUBLISHED" || r.Header.Get("Linkedin-Version") == "" || r.Header.Get("X-Restli-Protocol-Version") != "2.0.0" {
				t.Fatal("incorrect public LinkedIn request", post)
			}
			if s.timeout {
				return nil, errors.New("timeout " + socialTestToken)
			}
			response.StatusCode = 201
			if !s.badReceipt {
				response.Header.Set("X-RestLi-Id", "urn:li:share:982")
			}
		case r.URL.String() == socialGraph+"me?fields=id%2Cinstagram_business_account%7Bid%2Cusername%7D" && r.Method == "GET":
			s.lookups++
			body = fmt.Sprintf(`{"id":"%s","instagram_business_account":{"id":"123","username":"reviewer"}}`, s.page)
		case r.URL.String() == socialGraph+"123/media" && r.Method == "POST":
			s.creates++
			if r.FormValue("caption") != "Reel & caption" || r.FormValue("media_type") != "REELS" || r.FormValue("upload_type") != "resumable" || r.FormValue("share_to_feed") != "false" {
				t.Fatal("wrong stage")
			}
			body = `{"id":"455","uri":"https://untrusted.invalid"}`
			if s.badContainer {
				body = `{"id":"../../me"}`
			}
		case r.URL.String() == socialUpload+"455" && r.Method == "POST":
			s.uploads++
			payload, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(payload, s.video) || r.Header.Get("file_size") != strconv.Itoa(len(payload)) || r.Header.Get("offset") != "0" {
				t.Fatal("wrong upload")
			}
			body = `{"success":true}`
		case r.URL.String() == socialGraph+"455?fields=id,status_code" && r.Method == "GET":
			body = fmt.Sprintf(`{"id":"455","status_code":"%s"}`, s.processing)
		case r.URL.String() == socialGraph+"123/media_publish" && r.Method == "POST":
			if r.FormValue("creation_id") != "455" || s.processing != "FINISHED" {
				t.Fatal("wrong container")
			}
			s.publishes++
			body = `{"id":"9001"}`
		default:
			t.Fatal("unexpected request", r.Method, r.URL)
		}
	}
	response.Body = io.NopCloser(strings.NewReader(body))
	return response, nil
}

type socialFixture struct {
	t       *testing.T
	app     *App
	backend *socialMock
	item    mediaItem
	dest    string
}

func newSocialFixture(t *testing.T, dest string) *socialFixture {
	t.Helper()
	keyring.MockInit()
	t.Cleanup(keyring.MockRestore)
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	s := &socialMock{t: t, profile: "member1", page: "444", processing: "IN_PROGRESS"}
	a.social.transport = s
	if err := a.save("projects", []Project{{ID: "first", Kind: "creative"}, {ID: "second", Kind: "creative"}}); err != nil {
		t.Fatal(err)
	}
	x := mediaItem{ID: "v1", Kind: "text", WorkflowID: "flow", Status: "complete", Plan: mediaPlan{Drafts: map[string]string{"linkedin": "A #day @work (hello)", "instagram": "Reel & caption"}}}
	if dest == "instagram" {
		x.Kind = "video"
		x.Plan.Clips = []mediaClip{{Duration: 4}}
		x.Path = filepath.Join(a.mediaDir("first"), "v1.mp4")
		if err := os.MkdirAll(filepath.Dir(x.Path), 0700); err != nil {
			t.Fatal(err)
		}
		s.video = []byte("\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom")
		if err := os.WriteFile(x.Path, s.video, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(filepath.Dir(x.Path), "v1.jpg"), []byte("\xff\xd8\xff"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := a.sealMedia(t.Context(), "first", &x); err != nil {
			t.Fatal(err)
		}
	}
	if err := a.save("media-items-first", []mediaItem{x}); err != nil {
		t.Fatal(err)
	}
	return &socialFixture{t, a, s, x, dest}
}

func (f *socialFixture) call(action, ticket, confirm string, ok bool) socialResult {
	t := f.t
	t.Helper()
	mux := http.NewServeMux()
	f.app.registerSocial(mux)
	q := map[string]string{"action": action, "projectId": "first", "itemId": f.item.ID, "destination": f.dest, "ticket": ticket, "confirm": confirm}
	if action == "connect" {
		q["token"] = socialTestToken
	}
	b, _ := json.Marshal(q)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/social", bytes.NewReader(b)))
	if strings.Contains(w.Body.String(), socialTestToken) || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("unsafe response")
	}
	if (w.Code == 200) != ok {
		t.Fatalf("%s: %d %s", action, w.Code, w.Body.String())
	}
	var result socialResult
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	return result
}
func (f *socialFixture) prepare() socialResult {
	return f.call("prepare", "", "", true)
}
func TestSocialLinkedIn(t *testing.T) {
	f := newSocialFixture(t, "linkedin")
	if s := f.call("status", "", "", true); s.Status != "disabled" || f.backend.lookups != 0 {
		t.Fatal(s)
	}
	f.call("prepare", "", "", false)
	f.call("publish", "invented", "PUBLISH", false)
	f.call("connect", "", "", true)
	f.call("connect", "", "", false)
	if f.backend.publishes != 0 {
		t.Fatal("published at connect")
	}
	s := f.prepare()
	if s.Action != "publish" || s.Account.ID != "member1" || s.Text != f.item.Plan.Drafts[f.dest] || s.Ticket == "" {
		t.Fatal(s)
	}
	f.call("publish", s.Ticket, "UPLOAD", false)
	f.call("publish", s.Ticket, "PUBLISH", false)
	s = f.prepare()
	f.app.social.review.Until = time.Now().Add(-time.Second)
	f.call("publish", s.Ticket, "PUBLISH", false)
	s = f.prepare()
	f.backend.profile = "changed"
	f.call("publish", s.Ticket, "PUBLISH", false)
	f.backend.profile = "member1"
	s = f.prepare()
	f.item.Plan.Drafts[f.dest] = "Another post"
	if err := f.app.save("media-items-first", []mediaItem{f.item}); err != nil {
		t.Fatal(err)
	}
	f.call("publish", s.Ticket, "PUBLISH", false)
	f.item.Plan.Drafts[f.dest] = "A #day @work (hello)"
	if err := f.app.save("media-items-first", []mediaItem{f.item}); err != nil {
		t.Fatal(err)
	}
	if f.backend.publishes != 0 {
		t.Fatal("published without exact approval")
	}
	s = f.prepare()
	result := f.call("publish", s.Ticket, "PUBLISH", true)
	if result.Status != "published" || result.Post != "urn:li:share:982" {
		t.Fatal(result)
	}
	f.call("publish", s.Ticket, "PUBLISH", false)
	f.call("disconnect", "", "", true)
	if key, err := f.app.getSecret(socialKey("social-linkedin-first", s.Account)); err != nil || key != "" {
		t.Fatal("token retained")
	}
	f.call("connect", "", "", true)
	if s := f.prepare(); s.Status != "published" || s.Ticket != "" || f.backend.publishes != 1 {
		t.Fatal("duplicate")
	}
	files, err := os.ReadDir(f.app.dir)
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		b, err := os.ReadFile(filepath.Join(f.app.dir, file.Name()))
		if err != nil || bytes.Contains(b, []byte(socialTestToken)) {
			t.Fatal("unsafe local storage")
		}
	}
}

func TestSocialUncertainSurvivesRestart(t *testing.T) {
	for _, timeout := range []bool{false, true} {
		t.Run(fmt.Sprint("timeout-", timeout), func(t *testing.T) {
			f := newSocialFixture(t, "linkedin")
			f.backend.timeout, f.backend.badReceipt = timeout, !timeout
			f.call("connect", "", "", true)
			result := f.call("publish", f.prepare().Ticket, "PUBLISH", true)
			if result.Status != "uncertain" {
				t.Fatal(result)
			}
			f.app = &App{dir: f.app.dir, ctx: t.Context()}
			f.app.social.transport = f.backend
			f.item.ID = "another"
			if err := f.app.save("media-items-first", []mediaItem{f.item}); err != nil {
				t.Fatal(err)
			}
			if s := f.prepare(); s.Ticket != "" || s.Status != "uncertain" || f.backend.publishes != 1 {
				t.Fatal(s)
			}
		})
	}
}

func TestSocialExactReel(t *testing.T) {
	f := newSocialFixture(t, "instagram")
	f.call("connect", "", "", true)
	s := f.prepare()
	if s.Action != "stage" || s.Digest != f.item.Digest || s.Video == "" || s.Account.Page != "444" || s.Account.ID != "123" {
		t.Fatal(s)
	}
	f.call("publish", s.Ticket, "PUBLISH", false)
	s = f.prepare()
	if err := os.WriteFile(f.item.Path, append(f.backend.video, 1), 0600); err != nil {
		t.Fatal(err)
	}
	f.call("stage", s.Ticket, "UPLOAD", false)
	if err := os.WriteFile(f.item.Path, f.backend.video, 0600); err != nil {
		t.Fatal(err)
	}
	if f.backend.creates != 0 {
		t.Fatal("staged changed render")
	}
	f.backend.badContainer = true
	f.call("stage", f.prepare().Ticket, "UPLOAD", false)
	f.backend.badContainer = false
	if s = f.call("stage", f.prepare().Ticket, "UPLOAD", true); s.Status != "processing" || s.Ticket != "" || f.backend.uploads != 1 {
		t.Fatal(s)
	}
	if s = f.prepare(); s.Status != "processing" || s.Ticket != "" || f.backend.publishes != 0 {
		t.Fatal("published without confirmation")
	}
	f.backend.processing = "FINISHED"
	s = f.prepare()
	if s.Action != "publish" {
		t.Fatal(s)
	}
	f.backend.page = "1111"
	f.call("publish", s.Ticket, "PUBLISH", false)
	f.backend.page = "444"
	s = f.prepare()
	f.backend.processing = "IN_PROGRESS"
	if result := f.call("publish", s.Ticket, "PUBLISH", true); result.Status != "processing" || f.backend.publishes != 0 {
		t.Fatal(result)
	}
	f.backend.processing = "FINISHED"
	result := f.call("publish", f.prepare().Ticket, "PUBLISH", true)
	if result.Status != "published" || result.Post != "9001" || f.backend.publishes != 1 {
		t.Fatal(result)
	}
}

func TestSocialRejectsRedirectsAndInvalidDestinations(t *testing.T) {
	f := newSocialFixture(t, "linkedin")
	f.backend.redirects = true
	f.call("connect", "", "", false)
	f.dest = "https://untrusted.invalid"
	f.call("connect", "", "", false)
}

func TestSocialRejectsChangedStagingAndWrongProject(t *testing.T) {
	f := newSocialFixture(t, "instagram")
	f.call("connect", "", "", true)
	stage := f.prepare()
	if _, err := f.app.socialAction(t.Context(), socialRequest{Action: "stage", ProjectID: "second", ItemID: f.item.ID, Destination: f.dest, Ticket: stage.Ticket, Confirm: "UPLOAD"}); err == nil {
		t.Fatal("approval reused across projects")
	}
	f.call("stage", stage.Ticket, "UPLOAD", false)
	f.call("stage", f.prepare().Ticket, "UPLOAD", true)
	files, err := filepath.Glob(filepath.Join(f.app.dir, "social-delivery-*.json"))
	if err != nil || len(files) != 1 {
		t.Fatal(files, err)
	}
	if err := os.WriteFile(files[0], []byte(`{"container":"999"}`), 0600); err != nil {
		t.Fatal(err)
	}
	f.backend.processing = "FINISHED"
	if s := f.prepare(); s.Ticket != "" || s.Status != "unverified" || f.backend.publishes != 0 {
		t.Fatal(s)
	}
	if s := f.prepare(); s.Action != "stage" {
		t.Fatal(s)
	}
}

func TestSocialWorkflowOnly(t *testing.T) {
	f := newSocialFixture(t, "linkedin")
	f.call("connect", "", "", true)
	for _, bad := range []string{"", "copy\u202e", "[redacted]"} {
		f.item.Plan.Drafts[f.dest] = bad
		if err := f.app.save("media-items-first", []mediaItem{f.item}); err != nil {
			t.Fatal(err)
		}
		f.call("prepare", "", "", false)
	}
	f.item.Plan.Drafts[f.dest] = "Valid copy"
	f.item.WorkflowID = ""
	if err := f.app.save("media-items-first", []mediaItem{f.item}); err != nil {
		t.Fatal(err)
	}
	f.call("prepare", "", "", false)
	if f.backend.lookups != 1 || f.backend.publishes != 0 {
		t.Fatal("invalid workflow contacted provider")
	}
}

func TestSocialTerminalStages(t *testing.T) {
	for _, code := range []string{"PUBLISHED", "EXPIRED", "ERROR"} {
		t.Run(code, func(t *testing.T) {
			f := newSocialFixture(t, "instagram")
			f.call("connect", "", "", true)
			f.call("stage", f.prepare().Ticket, "UPLOAD", true)
			f.backend.processing = code
			s := f.prepare()
			if s.Ticket != "" || f.backend.publishes != 0 {
				t.Fatal(s)
			}
			if code == "PUBLISHED" {
				if s.Status != "uncertain" || f.prepare().Ticket != "" {
					t.Fatal(s)
				}
			} else if s.Status != "failed" || f.prepare().Action != "stage" {
				t.Fatal(s)
			}
		})
	}
}

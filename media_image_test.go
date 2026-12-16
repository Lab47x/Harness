package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/zalando/go-keyring"
)

func imageFixture(t *testing.T) (*App, []byte, string) {
	t.Helper()
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	if err := a.save("projects", []Project{{ID: "film", Kind: "creative"}}); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	return a, buf.Bytes(), `{"data":[{"b64_json":"` + base64.StdEncoding.EncodeToString(buf.Bytes()) + `"}]}`
}

func TestImageTransportProxy(t *testing.T) {
	transport := imageTransport()
	if transport.Proxy == nil {
		t.Fatal("image requests ignore the environment proxy")
	}
	for _, address := range []string{"http://127.0.0.1:8000", "https://[::1]:8000"} {
		req := httptest.NewRequest(http.MethodPost, address, nil)
		if proxy, err := transport.Proxy(req); err != nil || proxy != nil {
			t.Errorf("expected a direct connection to %s", address)
		}
	}
}

func TestImageBaseURLs(t *testing.T) {
	for _, invalid := range []string{"https://localhost.example/v1", "http://192.168.1.2", "file:///tmp", "http://127.0.0.1:65536", "http://127.0.0.1/v1/../other", "http://user@localhost", "http://localhost/?x=y", "http://localhost/#hello"} {
		if _, err := (imageProvider{Kind: "local", URL: invalid}).baseURL(); err == nil {
			t.Errorf("accepted %s", invalid)
		}
	}
	for _, invalid := range []string{"http://example.com", "https://user:pass@example.com", "https://example.com/token?secret=x", "https://example.com/api%2Fkey"} {
		if _, err := (imageProvider{Kind: "compatible", URL: invalid}).baseURL(); err == nil {
			t.Errorf("accepted %s", invalid)
		}
	}
	for input, want := range map[string]string{"http://localhost:8000": "http://127.0.0.1:8000/v1", "https://[::1]:8000/custom/v1/": "https://[::1]:8000/custom/v1"} {
		got, err := (imageProvider{Kind: "local", URL: input}).baseURL()
		if err != nil || got != want {
			t.Fatal(got, err)
		}
	}
}

func TestImageSettingsMigrationAndKeyScope(t *testing.T) {
	keyring.MockInit()
	defer keyring.MockRestore()
	a, _, _ := imageFixture(t)
	if err := a.putSecret("media-image-film", "old-secret"); err != nil {
		t.Fatal(err)
	}
	if err := a.save("media-settings-film", map[string]any{"imageModel": "legacy", "hasImageKey": true}); err != nil {
		t.Fatal(err)
	}
	s, err := a.readImageSettings("film")
	if err != nil || !s.ImageReady || len(s.ImageProviders) != 1 || s.ImageProviders[0].Model != "legacy" {
		t.Fatal(s, err)
	}
	p, reason, err := a.reserveImage("film", s, 0)
	if err != nil || reason != "" || p.Key != "old-secret" {
		t.Fatal("legacy key not available at OpenAI")
	}
	p.Key = ""
	p.Kind, p.URL = "compatible", "https://example.org/v1"
	if err = a.saveImageSettings("film", []imageProvider{p}); err == nil {
		t.Fatal("reused OpenAI key on new server")
	}
	p.Key = "new-secret"
	if err = a.saveImageSettings("film", []imageProvider{p}); err != nil {
		t.Fatal(err)
	}
	raw, err := os.ReadFile(filepath.Join(a.dir, "media-settings-film.json"))
	if err != nil || bytes.Contains(raw, []byte("secret")) {
		t.Fatal("key persisted in project data")
	}
	if old, err := a.getSecret("media-image-film"); err != nil || old != "" {
		t.Fatal("old key retained")
	}
	if _, _, err := a.reserveImage("film", s, 0); err == nil {
		t.Fatal("stale approval reused")
	}
	p.Key = ""
	p.URL = "https://example.org/v2"
	if err = a.saveImageSettings("film", []imageProvider{p}); err == nil {
		t.Fatal("reused key on changed path")
	}
	p.Kind, p.URL = "local", "http://127.0.0.1:3333/v1"
	if err = a.saveImageSettings("film", []imageProvider{p}); err != nil {
		t.Fatal(err)
	}
	s, err = a.readImageSettings("film")
	if err != nil || !s.ImageReady || s.ImageProviders[0].HasKey {
		t.Fatal("keyless local model did not lose prior key")
	}
}

func TestImageGenerationEditAndReservation(t *testing.T) {
	a, pngData, response := imageFixture(t)
	var attempts atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts.Add(1)
		if r.Method != http.MethodPost || r.Header.Get("Authorization") != "" {
			t.Error("unexpected image request headers")
		}
		switch r.URL.Path {
		case "/v1/images/generations":
			var fields map[string]string
			if err := json.NewDecoder(r.Body).Decode(&fields); err != nil || fields["prompt"] != "new" || fields["model"] != "fixture" || fields["response_format"] != "b64_json" {
				t.Error("invalid generation payload")
			}
		case "/v1/images/edits":
			f, h, err := r.FormFile("image")
			if err != nil {
				t.Error(err)
				return
			}
			defer f.Close()
			b, err := io.ReadAll(f)
			if err != nil || !bytes.Equal(b, pngData) || r.FormValue("prompt") != "edit" || h.Filename != "reference-0.png" {
				t.Error("invalid edit payload")
			}
		default:
			t.Error("unexpected image route")
		}
		io.WriteString(w, response)
	}))
	defer srv.Close()
	if err := a.save("providers-film", ProviderSettings{ProjectID: "film", LocalOnly: true}); err != nil {
		t.Fatal(err)
	}
	providers := []imageProvider{
		{Kind: "local", URL: srv.URL, Model: "fixture", MaxRequests: 2, Enabled: true},
	}
	if err := a.saveImageSettings("film", providers); err != nil {
		t.Fatal(err)
	}
	state, err := a.readImageSettings("film")
	if err != nil || !state.ImageReady || !state.ImageLocalOnly {
		t.Fatal(state, err)
	}
	target := filepath.Join(a.dir, "private-file.png")
	if err = a.generateImage(t.Context(), "film", state, "new", nil, target); err != nil {
		t.Fatal(err)
	}
	next := filepath.Join(a.dir, "second.png")
	if err = a.generateImage(t.Context(), "film", state, "edit", []string{target}, next); err != nil {
		t.Fatal(err)
	}
	if b, err := os.ReadFile(next); err != nil || !bytes.Equal(b, pngData) {
		t.Fatal("unexpected output")
	}
	if err = a.saveImageSettings("film", state.ImageProviders); err != nil {
		t.Fatal(err)
	}
	state, err = a.readImageSettings("film")
	if err != nil || state.ImageReady || state.ImageProviders[0].Used != 2 {
		t.Fatal("stale form refunded request limits")
	}
	if err = a.generateImage(t.Context(), "film", state, "new", nil, target); err == nil || !strings.Contains(err.Error(), "limit") {
		t.Fatal(err)
	}
	if attempts.Load() != 2 {
		t.Fatal("exceeded request cap")
	}
}

func TestImageFallbackBoundaries(t *testing.T) {
	for _, mode := range []string{"refused", "ambiguous", "malformed", "redirect", "different policy"} {
		t.Run(mode, func(t *testing.T) {
			a, _, response := imageFixture(t)
			var attempts atomic.Int32
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				n := attempts.Add(1)
				if n == 1 {
					if r.URL.Path != "/first/images/generations" {
						t.Error("wrong first rank")
					}
					switch mode {
					case "refused":
						w.WriteHeader(429)
					case "ambiguous":
						w.WriteHeader(500)
					case "malformed":
						io.WriteString(w, "{")
					case "redirect":
						http.Redirect(w, r, "/other", 307)
					}
				} else {
					if r.URL.Path != "/second/images/generations" {
						t.Error("unexpected second request")
					}
					io.WriteString(w, response)
				}
			}))
			defer srv.Close()
			providers := []imageProvider{
				{Kind: "local", URL: srv.URL + "/first", Model: "one", Enabled: true},
				{Kind: "local", URL: srv.URL + "/second", Model: "two", Enabled: true},
			}
			if err := a.saveImageSettings("film", providers); err != nil {
				t.Fatal(err)
			}
			state, err := a.readImageSettings("film")
			if err != nil {
				t.Fatal(err)
			}
			if mode == "different policy" {
				if err = a.save("providers-film", ProviderSettings{ProjectID: "film", LocalOnly: true}); err != nil {
					t.Fatal(err)
				}
			}
			err = a.generateImage(t.Context(), "film", state, "new", nil, filepath.Join(a.dir, "out.png"))
			switch mode {
			case "refused":
				if err != nil || attempts.Load() != 2 {
					t.Fatal(err, attempts.Load())
				}
			case "different policy":
				if err == nil || attempts.Load() != 0 {
					t.Fatal("used route after policy changed")
				}
			default:
				if err == nil || attempts.Load() != 1 {
					t.Fatal("unexpected retry", err)
				}
			}
			if (mode == "ambiguous" || mode == "malformed") && !errors.Is(err, errModelUncertain) {
				t.Fatal("uncertain outcome missing", err)
			}
		})
	}
}
func TestImageLocalOnlySkipsRemote(t *testing.T) {
	a, _, _ := imageFixture(t)
	if err := a.save("media-settings-film", map[string]any{"imageModel": "legacy", "hasImageKey": true}); err != nil {
		t.Fatal(err)
	}
	if err := a.save("providers-film", ProviderSettings{ProjectID: "film", LocalOnly: true}); err != nil {
		t.Fatal(err)
	}
	s, err := a.readImageSettings("film")
	if err != nil || s.ImageReady {
		t.Fatal("remote key marked eligible")
	}
	p, reason, err := a.reserveImage("film", s, 0)
	if err != nil || reason != "local models only" || p.Key != "" {
		t.Fatal("remote route reserved")
	}
}

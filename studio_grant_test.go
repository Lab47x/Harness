package main

import (
	"encoding/json"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

// Keep the desktop decoder's fixture aligned with the HTTP response. The
// extension's private token and Unix millisecond deadline must stay off it.
func TestStudioGrantHTTPStatus(t *testing.T) {
	a := &App{dir: t.TempDir()}
	if err := a.save("projects", []Project{{ID: "demo", Kind: "creative"}}); err != nil {
		t.Fatal(err)
	}
	a.bridge.tabs = map[string]*pairedTab{
		"demo": {
			origin: studioOrigin,
			studio: studioPermission{
				channel: testChannel, token: testGrant, id: "grant1",
				expires: time.Date(2099, time.June, 1, 12, 0, 0, 0, time.UTC),
			},
		},
	}
	mux := http.NewServeMux()
	a.registerBrowser(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/browser", strings.NewReader(`{"projectId":"demo","action":"status"}`)))
	var got, want map[string]string
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &got) != nil {
		t.Fatalf("unexpected browser status %d %s", w.Code, w.Body.String())
	}
	fixture, err := os.ReadFile("testdata/studio-grant.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(fixture, &want); err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(got, want) {
		t.Fatalf("browser status %v differs from desktop fixture %v", got, want)
	}
}

package main

import (
	"encoding/json"
	"flag"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

var liveCatalogue bool

func init() {
	flag.BoolVar(&liveCatalogue, "live-catalogue", false, "read public catalogue indexes and preview one skill from each")
}

// Run explicitly to validate the live, public, unauthenticated GitHub catalogues.
// No downloaded instruction is installed or executed.
func TestPublicCollections(t *testing.T) {
	if testing.Short() {
		t.Skip("public catalogue")
	}
	if !liveCatalogue {
		t.Skip("use -args -live-catalogue to check public GitHub collections")
	}
	const route = "/api/skills"
	a := &App{dir: t.TempDir()}
	router := http.NewServeMux()
	a.registerSkills(router)
	for _, repo := range []string{"anthropics/skills", "openai/plugins", "vercel-labs/agent-skills"} {
		t.Run(repo, func(t *testing.T) {
			call := func(msg any, dest any) {
				t.Helper()
				r := httptest.NewRequest("POST", route, strings.NewReader(modelData(msg)))
				w := httptest.NewRecorder()
				router.ServeHTTP(w, r)
				if w.Code != 200 {
					t.Fatalf("catalogue request failed %d %s", w.Code, w.Body.String())
				}
				if err := json.Unmarshal(w.Body.Bytes(), dest); err != nil {
					t.Fatal(err)
				}
			}
			var skills []skill
			call(map[string]string{"action": "browse", "repo": repo}, &skills)
			if len(skills) == 0 {
				t.Fatal("empty catalogue")
			}
			var preview skill
			call(map[string]string{"action": "preview", "repo": repo, "revision": skills[0].Revision, "path": skills[0].Path}, &preview)
			if preview.Revision != skills[0].Revision || preview.Text == "" || preview.ID != skillID(preview) {
				t.Fatal("invalid pinned preview")
			}
			t.Logf("%d indexed, pinned preview verified", len(skills))
		})
	}
}

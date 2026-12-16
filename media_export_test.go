package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func exportFixture(t *testing.T) (*App, mediaItem, string) {
	t.Helper()
	a := &App{dir: t.TempDir(), ctx: t.Context()}
	if err := a.save("projects", []Project{{ID: "first", Kind: "creative"}, {ID: "second", Kind: "creative"}}); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(a.mediaDir("first"), 0700); err != nil {
		t.Fatal(err)
	}
	x := mediaItem{ID: "version", Path: filepath.Join(a.mediaDir("first"), "version.png"), Kind: "image", Status: "complete", Title: "../../unsafe title", Description: "Reviewed copy", Tags: []string{"one", "two"}, Prompt: "PRIVATE_PROMPT"}
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(x.Path, buf.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	if err := a.sealMedia(t.Context(), "first", &x); err != nil {
		t.Fatal(err)
	}
	if err := a.save("media-items-first", []mediaItem{x}); err != nil {
		t.Fatal(err)
	}
	return a, x, t.TempDir()
}

func TestNativeMediaExportHTTP(t *testing.T) {
	a, x, folder := exportFixture(t)
	mux := http.NewServeMux()
	a.registerMedia(mux)
	call := func() *httptest.ResponseRecorder {
		body := modelData(mediaAction{ProjectID: "first", Action: "export", ItemID: x.ID, Folder: folder})
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("POST", "/api/media", strings.NewReader(body)))
		return w
	}
	if w := call(); w.Code != 400 {
		t.Fatal("export without native folder permission")
	}
	var previous string
	for range 2 {
		a.allowMediaExport(folder)
		w := call()
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
		var result struct{ Path string }
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if filepath.Dir(result.Path) != folder || result.Path == previous {
			t.Fatal("export escaped folder or overwrote an existing package")
		}
		if previous != "" {
			if b, err := os.ReadFile(filepath.Join(previous, "post.json")); err != nil || string(b) != "user edits" {
				t.Fatal("existing sidecar overwritten")
			}
		}
		files, err := os.ReadDir(result.Path)
		if err != nil || len(files) != 2 {
			t.Fatal(files, err)
		}
		src, _ := os.ReadFile(x.Path)
		dst, err := os.ReadFile(filepath.Join(result.Path, "image.png"))
		if err != nil || !bytes.Equal(src, dst) {
			t.Fatal("image bytes differ")
		}
		sidecar := filepath.Join(result.Path, "post.json")
		body, err := os.ReadFile(sidecar)
		if err != nil || bytes.Contains(body, []byte("PRIVATE_PROMPT")) || bytes.Contains(body, []byte(a.dir)) {
			t.Fatal("invalid publishing copy")
		}
		var copy mediaItem
		if err := json.Unmarshal(body, &copy); err != nil || copy.Title != x.Title || copy.Description != x.Description || len(copy.Tags) != 2 {
			t.Fatalf("metadata missing %s", body)
		}
		if err := os.WriteFile(sidecar, []byte("user edits"), 0600); err != nil {
			t.Fatal(err)
		}
		previous = result.Path
		if w = call(); w.Code != 400 {
			t.Fatal("folder grant could be reused")
		}
	}
}

func TestMediaExportRejectsInvalidSelection(t *testing.T) {
	a, x, folder := exportFixture(t)
	invalid := func(project, id, target string) {
		t.Helper()
		if _, err := a.exportMedia(t.Context(), project, id, target); err == nil {
			t.Fatalf("accepted %q / %q", project, id)
		}
	}
	for _, pick := range [][3]string{
		{"first", "../version", folder}, {"../first", x.ID, folder}, {"second", x.ID, folder}, {"first", x.ID, folder + "/../elsewhere"}, {"first", x.ID, t.TempDir()},
	} {
		a.allowMediaExport(folder)
		invalid(pick[0], pick[1], pick[2])
	}
	a.allowMediaExport(folder)
	a.studio.export.expires = time.Now().Add(-time.Minute)
	invalid("first", x.ID, folder)
	a.allowMediaExport(folder)
	moved := filepath.Join(t.TempDir(), "moved")
	if err := os.Rename(folder, moved); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(folder, 0700); err != nil {
		t.Fatal(err)
	}
	invalid("first", x.ID, folder)
	for _, mutation := range []func(*mediaItem){
		func(x *mediaItem) { x.Path = filepath.Join(a.dir, "somewhere.png") },
		func(x *mediaItem) { x.Kind = "video" },
		func(x *mediaItem) { x.Status = "running" },
		func(x *mediaItem) { x.Digest = "" },
	} {
		changed := x
		mutation(&changed)
		if err := a.save("media-items-first", []mediaItem{changed}); err != nil {
			t.Fatal(err)
		}
		a.allowMediaExport(folder)
		invalid("first", x.ID, folder)
	}
	if err := a.save("media-items-first", []mediaItem{x}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(x.Path)
	if err != nil {
		t.Fatal(err)
	}
	data[len(data)-1] ^= 1
	for _, b := range [][]byte{data, []byte("not an image")} {
		if err := os.WriteFile(x.Path, b, 0600); err != nil {
			t.Fatal(err)
		}
		a.allowMediaExport(folder)
		invalid("first", x.ID, folder)
	}
	if err := a.sealMedia(t.Context(), "first", &x); err == nil {
		t.Fatal("file type was not checked at render time")
	}
	if err := os.Rename(x.Path, x.Path+".old"); err != nil {
		t.Fatal(err)
	}
	if os.Symlink(x.Path+".old", x.Path) == nil {
		a.allowMediaExport(folder)
		invalid("first", x.ID, folder)
	}
	if files, e := os.ReadDir(folder); e != nil || len(files) != 0 {
		t.Fatal("incomplete package left behind", files, e)
	}
}

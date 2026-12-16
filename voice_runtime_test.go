package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
)

func TestVoiceRuntimeTracksOnlySelectedExecutable(t *testing.T) {
	a := App{dir: t.TempDir()}
	path := filepath.Join(a.dir, "whisper-cli")
	if runtime.GOOS == "windows" {
		path += ".exe"
	}
	if _, err := inspectVoiceRuntime("whisper-cli"); err == nil {
		t.Fatal("relative executable accepted")
	}
	if _, err := inspectVoiceRuntime(path); err == nil {
		t.Fatal("nonexistent executable accepted")
	}
	if err := os.WriteFile(path, []byte("fixture"), 0700); err != nil {
		t.Fatal(err)
	}
	if _, err := inspectVoiceRuntime(path + "-backup"); err == nil {
		t.Fatal("unrelated file accepted")
	}
	selected, err := inspectVoiceRuntime(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = a.save("dictation-runtime", selected); err != nil {
		t.Fatal(err)
	}
	check := func(want bool) {
		state, err := a.voiceStatus("")
		if err != nil || state.Installed != want || !state.SelectedEngine || state.EnginePath != path {
			t.Fatal("unexpected engine state", state, err)
		}
	}
	check(true)
	if err = os.WriteFile(path, []byte("changed"), 0700); err != nil {
		t.Fatal(err)
	}
	check(false)
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	check(false)
}
func TestVoiceEditingUsesOnlyPinnedLocalProvider(t *testing.T) {
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		prompt := readModelPrompt(r)
		if !strings.Contains(prompt, "fix duplicate words") || strings.Contains(prompt, "private-vocabulary") {
			t.Error("wrong transcript scope")
		}
		mockModelText(w, "Fix duplicate words.")
	}))
	defer server.Close()
	a := App{dir: t.TempDir()}
	if err := a.save("projects", []Project{{ID: "one"}}); err != nil {
		t.Fatal(err)
	}
	provider := Provider{ID: "local", Kind: "local", Enabled: true, Name: "Loopback", URL: server.URL, MaxRequests: 1, Roles: map[string]ModelChoice{"orchestrator": {Model: "fixture"}}}
	save := func() {
		if err := a.save("providers-one", ProviderSettings{ProjectID: "one", LocalOnly: true, Providers: []Provider{provider}}); err != nil {
			t.Fatal(err)
		}
	}
	save()
	state, err := a.voiceStatus("one")
	if err != nil || len(state.Editors) != 1 {
		t.Fatal(err)
	}
	q := voiceRequest{ProjectID: "one", Text: "fix duplicate words"}
	for id := range state.Editors {
		q.Project.Editor = id
	}
	blocked := func() {
		if _, err := a.editVoice(context.Background(), q, state); err == nil {
			t.Fatal("accepted unapproved editor or input")
		}
	}
	blocked()
	state.Project.Editor = q.Project.Editor
	state.Project.Dictionary = "private-vocabulary"
	q.Text = "password=sample"
	blocked()
	q.Text = "fix duplicate words"
	provider.URL = server.URL + "/changed"
	save()
	blocked()
	provider.URL = server.URL
	save()
	result, err := a.editVoice(context.Background(), q, state)
	if err != nil || result != "Fix duplicate words." {
		t.Fatal(result, err)
	}
	blocked()
	if requests.Load() != 1 {
		t.Fatal("unexpected editor request count")
	}
	provider.Available = true
	provider.Kind = "openai"
	if localVoiceEditor(provider) != "" {
		t.Fatal("cloud editor accepted")
	}
	provider.Kind = "local"
	provider.URL = "https://example.com"
	if localVoiceEditor(provider) != "" {
		t.Fatal("non-loopback editor accepted")
	}
}

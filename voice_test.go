package main

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"
)

func TestVoiceAudioBoundaries(t *testing.T) {
	for _, pcm := range [][]byte{nil, make([]byte, 3200), make([]byte, 3201), make([]byte, 32000*300+2)} {
		if _, err := voiceWave(pcm); err == nil {
			t.Fatal("accepted invalid or silent recording")
		}
	}
	data := make([]byte, 32000)
	data[1] = 1
	w, err := voiceWave(data)
	if err != nil || string(w[:4]) != "RIFF" || binary.LittleEndian.Uint32(w[24:28]) != 16000 || len(w) != 32044 {
		t.Fatal("bad wave header")
	}
	a := &App{dir: t.TempDir()}
	req := voiceRequest{Language: "ar", PCM: data, Project: voiceProject{Provider: "remote"}}
	if _, err := a.transcribe(context.Background(), req, voiceStatus{}); err == nil {
		t.Fatal("changed provider accepted")
	}
	if _, err := a.transcribe(context.Background(), req, voiceStatus{Project: req.Project}); !errors.Is(err, errCloudVoice) {
		t.Fatal("cloud enabled without permission")
	}
}
func TestVoiceChecksLocalOnlyAndBudget(t *testing.T) {
	keyring.MockInit()
	defer keyring.MockRestore()
	a := &App{dir: t.TempDir()}
	if err := a.save("projects", []Project{{ID: "one"}}); err != nil {
		t.Fatal(err)
	}
	p := Provider{Kind: "openai", ID: "cloud", Name: "Test", Enabled: true, HasKey: true, MaxRequests: 1}
	if err := a.putSecret(p.keyRef("one"), "fiction"); err != nil {
		t.Fatal(err)
	}
	prefs := ProviderSettings{ProjectID: "one", LocalOnly: true, Providers: []Provider{p}}
	if err := a.save("providers-one", prefs); err != nil {
		t.Fatal(err)
	}
	status, err := a.voiceStatus("one")
	if err != nil || len(status.Providers) > 0 {
		t.Fatal("local-only settings not respected")
	}
	if _, err := a.voiceKey("one", "cloud"); err == nil {
		t.Fatal("local only allowed network")
	}
	prefs.LocalOnly = false
	if err := a.save("providers-one", prefs); err != nil {
		t.Fatal(err)
	}
	if key, err := a.voiceKey("one", "cloud"); err != nil || key != "fiction" {
		t.Fatal("approved provider unavailable")
	}
	if _, err := a.voiceKey("one", "cloud"); err == nil {
		t.Fatal("exceeded request budget")
	}
}

type voiceFixture func(*http.Request) (*http.Response, error)

func (f voiceFixture) RoundTrip(req *http.Request) (*http.Response, error) { return f(req) }

func TestVoiceModelIntegrity(t *testing.T) {
	a := App{dir: t.TempDir()}
	fixture := voiceFixture(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != voiceModelURL || r.Method != "GET" || r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Fatal("unexpected download request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("fixture"))}, nil
	})
	ctx := context.Background()
	if _, err := a.downloadVoiceModel(ctx, fixture, voiceModelSHA); err == nil {
		t.Fatal("corrupted model accepted")
	}
	files, _ := os.ReadDir(a.dir)
	if len(files) > 0 {
		t.Fatal("partial model retained")
	}
	redirect := voiceFixture(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != voiceModelURL {
			t.Fatal("followed insecure redirect")
		}
		return &http.Response{StatusCode: 307, Header: http.Header{"Location": []string{"http://other.test/model.bin"}}, Body: http.NoBody}, nil
	})
	if _, err := a.downloadVoiceModel(ctx, redirect, voiceModelSHA); err == nil {
		t.Fatal("accepted insecure redirect")
	}
	path, err := a.downloadVoiceModel(ctx, fixture, fmt.Sprintf("%x", sha256.Sum256([]byte("fixture"))))
	if err != nil || !whisperModel(path) {
		t.Fatal("verified model missing")
	}
}

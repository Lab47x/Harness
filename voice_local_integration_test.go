//go:build darwin

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Opt-in offline smoke test. Set HARNESS_TEST_WHISPER_CLI and
// HARNESS_TEST_WHISPER_MODEL to absolute paths to a trusted whisper-cli
// and the multilingual Base model. Requires ffmpeg and two macOS voices.
// No recording hardware, web service, or existing app account is used.
func TestLocalSpeechIntegration(t *testing.T) {
	cli, model := os.Getenv("HARNESS_TEST_WHISPER_CLI"), os.Getenv("HARNESS_TEST_WHISPER_MODEL")
	if cli == "" && model == "" {
		t.Skip("requires explicit local Whisper paths")
	}
	runtime, err := inspectVoiceRuntime(cli)
	if err != nil {
		t.Fatal(err)
	}
	t.Chdir(t.TempDir())
	f, err := os.Open(model)
	if err != nil {
		t.Fatal(err)
	}
	hash := sha256.New()
	_, err = io.Copy(hash, io.LimitReader(f, 150<<20))
	f.Close()
	if err != nil || hex.EncodeToString(hash.Sum(nil)) != voiceModelSHA {
		t.Fatal("expected the pinned multilingual Base model")
	}
	a := &App{ctx: t.Context(), dir: t.TempDir()}
	const project = "speech-test"
	if err := a.save("projects", []Project{{ID: project, Kind: "creative"}}); err != nil {
		t.Fatal(err)
	}
	if err := a.save("providers-"+project, ProviderSettings{ProjectID: project, LocalOnly: true}); err != nil {
		t.Fatal(err)
	}
	if err := a.save("dictation-runtime", runtime); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	a.registerVoice(mux)
	post := func(t *testing.T, q voiceRequest, out any) {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/voice", strings.NewReader(modelData(q))))
		if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(rec.Body.Bytes(), out) != nil {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	var state voiceStatus
	post(t, voiceRequest{ProjectID: project}, &state)
	state.Config.Model = model
	post(t, voiceRequest{ProjectID: project, Op: "save", Config: state.Config}, &state)
	if !state.LocalOnly || !state.SelectedEngine || !state.ModelReady || !state.Installed || state.Project.Provider != "" {
		t.Fatal("expected installed, pinned local speech engine and model")
	}
	for _, sample := range []struct {
		language, voice, sentence string
		keywords                  []string
	}{
		{"en-GB", "Daniel", "Please change the background music at one minute and twenty seconds. Keep the opening scene.", []string{"music", "scene"}},
		{"es-ES", "Mónica", "Por favor, cambia la música de fondo en el primer minuto del vídeo. Conserva la primera escena.", []string{"música", "escena"}},
	} {
		path := filepath.Join(t.TempDir(), "synthetic.aiff")
		say := exec.CommandContext(t.Context(), "/usr/bin/say", "-v", sample.voice, "-r", "148", "-o", path, sample.sentence)
		if output, err := say.CombinedOutput(); err != nil {
			t.Fatal(err, string(output))
		}
		pcm, err := exec.CommandContext(t.Context(), "ffmpeg", "-nostdin", "-v", "error", "-i", path, "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1").Output()
		if err != nil || len(pcm) < 32000 {
			t.Fatal("generate a one-second or longer local speech sample", err)
		}
		for _, language := range []string{sample.language, "auto"} {
			t.Run(sample.language+"_"+language, func(t *testing.T) {
				started := time.Now()
				var result struct{ Text string }
				post(t, voiceRequest{ProjectID: project, Op: "transcribe", PCM: pcm, Language: language}, &result)
				t.Logf("audio %.2fs, transcription %v, %s", float64(len(pcm))/32000, time.Since(started).Round(time.Millisecond), result.Text)
				for _, word := range sample.keywords {
					if !strings.Contains(strings.ToLower(result.Text), word) {
						t.Errorf("missing %q", word)
					}
				}
			})
		}
		clear(pcm)
	}
	if files, err := os.ReadDir("."); err != nil || len(files) != 0 {
		t.Fatal("unexpected output files", files, err)
	}
}

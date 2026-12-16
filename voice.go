package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type voiceConfig struct {
	Model      string `json:"model"`
	Language   string `json:"language"`
	Preferred  string `json:"preferred"`
	Cleanup    string `json:"cleanup"`
	Literal    bool   `json:"literal"`
	Hold       string `json:"hold"`
	Toggle     string `json:"toggle"`
	Dictionary string `json:"dictionary"`
	Snippets   string `json:"snippets"`
}
type voiceProject struct {
	Provider   string `json:"provider"`
	Editor     string `json:"editor"`
	Dictionary string `json:"dictionary"`
	Snippets   string `json:"snippets"`
}
type voiceRequest struct {
	ProjectID string       `json:"projectId"`
	Config    voiceConfig  `json:"config"`
	Project   voiceProject `json:"project"`
	Op        string       `json:"op"`
	PCM       []byte       `json:"pcm"`
	Language  string       `json:"language"`
	Text      string       `json:"text"`
}
type voiceStatus struct {
	Config         voiceConfig       `json:"config"`
	Project        voiceProject      `json:"project"`
	Installed      bool              `json:"installed"`
	Native         bool              `json:"native"`
	EnginePath     string            `json:"enginePath"`
	SelectedEngine bool              `json:"selectedEngine"`
	Editors        map[string]string `json:"editors"`
	ModelReady     bool              `json:"modelReady"`
	LocalOnly      bool              `json:"localOnly"`
	Providers      map[string]string `json:"providers"`
}

var langCode = regexp.MustCompile(`^(auto|[a-z]{2,3}(-[A-Z]{2})?)$`)
var errCloudVoice = errors.New("Cloud dictation is unavailable. Check project restrictions, provider access and request limits.")

func whisperBinary() string {
	path, err := exec.LookPath("whisper-cli")
	if err != nil || !filepath.IsAbs(path) {
		return ""
	}
	return path
}
func whisperModel(path string) bool {
	if !filepath.IsAbs(path) || !strings.HasSuffix(strings.ToLower(path), ".bin") {
		return false
	}
	f, err := os.Stat(path)
	return err == nil && f.Mode().IsRegular() && f.Size() > 0
}
func (a *App) voiceStatus(id string) (voiceStatus, error) {
	state := voiceStatus{
		Config:    voiceConfig{Language: "auto", Preferred: "en-GB, en-US, ar, es, fr", Cleanup: "verbatim", Hold: "Ctrl+Shift+Space", Toggle: "Alt+Shift+D"},
		Providers: map[string]string{},
		Editors:   map[string]string{},
	}
	if err := a.load("dictation", &state.Config); err != nil {
		return state, err
	}
	if err := a.voiceRuntimeStatus(&state); err != nil {
		return state, err
	}
	state.ModelReady = whisperModel(state.Config.Model)
	if id == "" {
		state.LocalOnly = true
		return state, nil
	}
	if _, err := a.project(id); err != nil {
		return state, err
	}
	if err := a.load("dictation-"+id, &state.Project); err != nil {
		return state, err
	}
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	s, err := a.readProviders(id)
	if err != nil {
		return state, err
	}
	state.LocalOnly = s.LocalOnly
	for _, p := range s.Providers {
		if editor := localVoiceEditor(p); editor != "" {
			state.Editors[editor] = p.Name + " · " + p.Roles["orchestrator"].Model
		}
		if !s.LocalOnly && p.Kind == "openai" && p.Enabled && p.HasKey && (p.MaxRequests == 0 || p.Used < p.MaxRequests) {
			state.Providers[p.ID] = p.Name
		}
	}
	return state, nil
}
func (a *App) registerVoice(m *http.ServeMux) {
	m.HandleFunc("/api/voice", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		q := voiceRequest{ProjectID: r.URL.Query().Get("projectId")}
		if r.Method == http.MethodPost {
			r.Body = http.MaxBytesReader(w, r.Body, 15<<20)
			if decode(r, &q) != nil {
				fail(w, errors.New("Invalid dictation request. Limit audio to five minutes."))
				return
			}
		} else if r.Method != http.MethodGet {
			w.WriteHeader(405)
			return
		}
		state, err := a.voiceStatus(q.ProjectID)
		if err != nil {
			fail(w, err)
			return
		}
		switch q.Op {
		case "":
		case "engine", "path":
			if q.Op == "engine" {
				err = a.chooseVoiceRuntime()
			} else {
				err = a.save("dictation-runtime", voiceRuntime{})
			}
			if err == nil {
				err = a.voiceRuntimeStatus(&state)
			}
			if err != nil {
				fail(w, err)
				return
			}
		case "check":
			state.ModelReady = whisperModel(q.Config.Model)
		case "edit":
			text, err := a.editVoice(r.Context(), q, state)
			if err != nil {
				fail(w, err)
				return
			}
			jsonOut(w, map[string]string{"text": text})
			return
		case "install":
			path, err := a.installVoiceModel(r.Context())
			if err != nil {
				fail(w, err)
				return
			}
			jsonOut(w, map[string]string{"path": path})
			return
		case "save":
			c, p := q.Config, q.Project
			if c.Hold == "" || c.Toggle == "" || c.Hold == c.Toggle || !langCode.MatchString(c.Language) || len(c.Model) > 4096 || len(c.Dictionary)+len(c.Snippets)+len(p.Dictionary)+len(p.Snippets) > 128<<10 {
				fail(w, errors.New("Check the language and shortcuts. Keep dictionaries under 128 KB."))
				return
			}
			if p.Provider != "" && state.Providers[p.Provider] == "" {
				fail(w, errCloudVoice)
				return
			}
			if p.Editor != "" && state.Editors[p.Editor] == "" {
				fail(w, errVoiceEditor)
				return
			}
			if c.Cleanup != "verbatim" && c.Cleanup != "light" && c.Cleanup != "smart" {
				fail(w, errors.New("Choose a valid cleanup mode."))
				return
			}
			if err = a.save("dictation", c); err == nil && q.ProjectID != "" {
				err = a.save("dictation-"+q.ProjectID, p)
			}
			if err == nil {
				state, err = a.voiceStatus(q.ProjectID)
			}
			if err != nil {
				fail(w, err)
				return
			}
		case "transcribe":
			defer clear(q.PCM)
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Minute)
			defer cancel()
			result, err := a.transcribe(ctx, q, state)
			if err != nil {
				fail(w, err)
				return
			}
			text := strings.TrimSpace(result)
			if text == "" || text == "[BLANK_AUDIO]" || text == "[Silence]" {
				fail(w, errors.New("No speech detected."))
				return
			}
			jsonOut(w, map[string]string{"text": text})
			return
		default:
			fail(w, errors.New("Unknown dictation action."))
			return
		}
		jsonOut(w, state)
	})
}

// Mono signed 16 kHz, little endian. The WAV header is generated here so the
// local recognizer never receives arbitrary file types or user-chosen flags.
func voiceWave(pcm []byte) ([]byte, error) {
	if len(pcm) < 3200 || len(pcm)%2 != 0 || len(pcm) > 32000*300 {
		return nil, errors.New("Record between 0.1 seconds and five minutes.")
	}
	loud := false
	for i := 0; i < len(pcm); i += 2 {
		sample := int16(binary.LittleEndian.Uint16(pcm[i:]))
		if sample > 60 || sample < -60 {
			loud = true
			break
		}
	}
	if !loud {
		return nil, errors.New("No audio detected. Check the selected microphone.")
	}
	var b bytes.Buffer
	b.Grow(44 + len(pcm))
	b.WriteString("RIFF")
	binary.Write(&b, binary.LittleEndian, uint32(36+len(pcm)))
	b.WriteString("WAVEfmt ")
	binary.Write(&b, binary.LittleEndian, []uint32{16, 0x00010001, 16000, 32000, 0x00100002})
	b.WriteString("data")
	binary.Write(&b, binary.LittleEndian, uint32(len(pcm)))
	b.Write(pcm)
	return b.Bytes(), nil
}
func (a *App) transcribe(ctx context.Context, q voiceRequest, state voiceStatus) (string, error) {
	if q.Project.Provider != state.Project.Provider || !langCode.MatchString(q.Language) {
		return "", errors.New("Dictation settings changed. Start a new recording.")
	}
	wav, err := voiceWave(q.PCM)
	if err != nil {
		return "", err
	}
	defer clear(wav)
	language, _, _ := strings.Cut(q.Language, "-")
	if state.Project.Provider != "" {
		if state.Providers[q.Project.Provider] == "" {
			return "", errCloudVoice
		}
		key, err := a.voiceKey(q.ProjectID, q.Project.Provider)
		if err != nil {
			return "", err
		}
		return cloudVoice(ctx, wav, language, key)
	}
	if !state.Installed || state.EnginePath == "" || !state.ModelReady {
		return "", errors.New("Set up whisper-cli and a local model in Dictation.")
	}
	// whisper.cpp reads a complete WAV from stdin with -f -. No temporary
	// files, audio history or provider credentials in the child environment.
	// With stdin, whisper.cpp 1.9.6 defaults the output basename to "-"
	// and suppresses normal stdout. Supply an inert basename without
	// enabling any output formats, so no transcript file is created.
	cmd := exec.CommandContext(ctx, state.EnginePath, "-m", state.Config.Model, "-l", language, "-nt", "-np", "-of", os.DevNull, "-f", "-")
	cmd.Env = []string{}
	cmd.Stdin = bytes.NewReader(wav)
	data, err := cmd.Output()
	if err != nil {
		return "", errors.New("Local transcription failed. Check the model and language.")
	}
	return string(data), nil
}

// Reserve only the exact speech provider the user selected. Never fail over.
func (a *App) voiceKey(id, provider string) (string, error) {
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	s, err := a.readProviders(id)
	if err != nil || s.LocalOnly {
		return "", errCloudVoice
	}
	for i, p := range s.Providers {
		if p.ID != provider || p.Kind != "openai" || !p.Enabled || !p.HasKey || p.MaxRequests > 0 && p.Used >= p.MaxRequests {
			continue
		}
		key, err := a.getSecret(p.keyRef(id))
		if err != nil || key == "" {
			return "", errCloudVoice
		}
		s.Providers[i].Used++
		if err = a.save("providers-"+id, s); err != nil {
			return "", err
		}
		return key, nil
	}
	return "", errCloudVoice
}
func cloudVoice(ctx context.Context, wav []byte, language, key string) (string, error) {
	var b bytes.Buffer
	defer func() { clear(b.Bytes()) }()
	form := multipart.NewWriter(&b)
	form.WriteField("model", "whisper-1")
	if language != "auto" {
		form.WriteField("language", language)
	}
	file, err := form.CreateFormFile("file", "speech.wav")
	if err != nil {
		return "", err
	}
	file.Write(wav)
	form.Close()
	req, err := http.NewRequestWithContext(ctx, "POST", "https://api.openai.com/v1/audio/transcriptions", &b)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", form.FormDataContentType())
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := client.Do(req)
	failed := errors.New("Cloud transcription failed. Check provider usage before retrying.")
	if err != nil {
		return "", failed
	}
	defer resp.Body.Close()
	var reply struct {
		Text string `json:"text"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&reply) != nil {
		return "", failed
	}
	return reply.Text, nil
}

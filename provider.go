package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

type ModelChoice struct {
	Model     string   `json:"model"`
	Effort    string   `json:"effort"`
	Disabled  bool     `json:"disabled"`
	Rank      int      `json:"rank"`
	Supported []string `json:"supported"`
}

type Provider struct {
	ID          string                 `json:"id"`
	Name        string                 `json:"name"`
	Kind        string                 `json:"kind"`
	URL         string                 `json:"url"`
	Key         string                 `json:"key,omitempty"`
	HasKey      bool                   `json:"hasKey"`
	Enabled     bool                   `json:"enabled"`
	Available   bool                   `json:"available"`
	MaxRequests int                    `json:"maxRequests"`
	Used        int                    `json:"used"`
	Roles       map[string]ModelChoice `json:"roles"`
}

type ProviderSettings struct {
	ProjectID   string          `json:"projectId"`
	Providers   []Provider      `json:"providers"`
	LocalOnly   bool            `json:"localOnly"`
	Parallelism int             `json:"parallelism"`
	Installed   map[string]bool `json:"installed"`
	History     []string        `json:"history"`
}

var modelRoles = []string{"orchestrator", "thread", "reviewer"}
var providerID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)
var secretLine = regexp.MustCompile(`(?im)(?:-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|\z)|https?://[^/@\s]+:[^/@\s]+@|(?:sk-|gh[pousr]_|github_pat_|glpat-|AIza|AKIA|xox[baprs]-)[A-Za-z0-9_-]{12,}|(?:bearer\s+|(?:api[-_]?key|password|passphrase|secret|token|authorization)["']?\s*[:=]\s*["']?(?:bearer\s+)?)[^\s"',}]+)`)

func modelRedact(s string) string { return secretLine.ReplaceAllString(s, "[redacted]") }

func defaultProviders(projectID string) ProviderSettings {
	p := ProviderSettings{ProjectID: projectID, Parallelism: 3, History: []string{}}
	for _, spec := range [][4]string{
		{"codex", "Codex CLI", "", ""},
		{"claude", "Claude Code", "", ""},
		{"openai", "OpenAI", "", "gpt-5.4"},
		{"anthropic", "Anthropic", "", "claude-sonnet-4-6"},
		{"local", "Local server", "http://127.0.0.1:11434/v1", ""},
	} {
		item := Provider{ID: spec[0], Kind: spec[0], Name: spec[1], URL: spec[2], Roles: map[string]ModelChoice{}}
		for _, role := range modelRoles {
			item.Roles[role] = ModelChoice{Model: spec[3]}
		}
		p.Providers = append(p.Providers, item)
	}
	return p
}

func modelEfforts(kind, model string) []string {
	model = strings.ToLower(model)
	switch kind {
	case "codex", "openai":
		if strings.HasPrefix(model, "gpt-5.") && !strings.HasPrefix(model, "gpt-5.1") || strings.HasPrefix(model, "gpt-6") {
			return []string{"medium", "high", "extra"}
		}
		if strings.HasPrefix(model, "gpt-5") || strings.HasPrefix(model, "o3") || strings.HasPrefix(model, "o4") {
			return []string{"medium", "high"}
		}
	case "claude", "anthropic":
		if strings.HasPrefix(model, "claude-opus-4-7") || strings.HasPrefix(model, "claude-opus-4-8") {
			return []string{"medium", "high", "extra"}
		}
		if strings.HasPrefix(model, "claude-opus-4-6") || strings.HasPrefix(model, "claude-sonnet-4-6") || strings.HasPrefix(model, "claude-opus-4-5") {
			return []string{"medium", "high"}
		}
	}
	// A custom server or a CLI default may not advertise capabilities.
	return []string{}
}

func (p Provider) keyRef(projectID string) string {
	return fmt.Sprintf("model-%x", sha256.Sum256([]byte(projectID+"\x00"+p.ID+"\x00"+p.Kind+"\x00"+p.URL)))
}

func (p Provider) endpoint() (string, error) {
	switch p.Kind {
	case "codex", "claude":
		return "", nil
	case "openai":
		return "https://api.openai.com/v1/responses", nil
	case "anthropic":
		return "https://api.anthropic.com/v1/messages", nil
	case "local", "compatible":
		u, err := url.Parse(p.URL)
		if err != nil || u.User != nil || u.Hostname() == "" || u.RawQuery != "" || u.Fragment != "" {
			return "", errors.New("enter a base URL without credentials or query parameters")
		}
		if p.Kind == "local" {
			if u.Hostname() == "localhost" {
				u.Host = strings.Replace(u.Host, "localhost", "127.0.0.1", 1)
			}
			if !net.ParseIP(u.Hostname()).IsLoopback() || (u.Scheme != "http" && u.Scheme != "https") {
				return "", errors.New("local servers require a loopback address")
			}
		} else if u.Scheme != "https" {
			return "", errors.New("remote providers require HTTPS")
		}
		if u.Path == "" || u.Path == "/" {
			u.Path = "/v1"
		}
		u.Path = strings.TrimRight(u.Path, "/")
		if !strings.HasSuffix(u.Path, "/chat/completions") {
			u.Path += "/chat/completions"
		}
		return u.String(), nil
	}
	return "", errors.New("unknown provider")
}

// Access is serialized with request reservations so editing settings cannot
// accidentally refund requests that started while the settings page was open.
func (a *App) readProviders(id string) (ProviderSettings, error) {
	var s ProviderSettings
	err := a.load("providers-"+id, &s)
	if err != nil {
		return s, err
	}
	if s.ProjectID == "" {
		s = defaultProviders(id)
	}
	s.Installed = map[string]bool{}
	for _, kind := range []string{"codex", "claude"} {
		_, err := exec.LookPath(kind)
		s.Installed[kind] = err == nil
	}
	for i := range s.Providers {
		p := &s.Providers[i]
		switch p.Kind {
		case "codex", "claude":
			p.Available = s.Installed[p.Kind]
		case "openai", "anthropic":
			p.Available = p.HasKey
		default:
			_, err := p.endpoint()
			p.Available = err == nil
		}
		for role, c := range p.Roles {
			c.Supported = modelEfforts(p.Kind, c.Model)
			p.Roles[role] = c
		}
	}
	return s, nil
}

func (a *App) localOnly(projectID string) bool {
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	s, err := a.readProviders(projectID)
	return err != nil || s.LocalOnly
}

func (a *App) saveProviders(s ProviderSettings) error {
	old, err := a.readProviders(s.ProjectID)
	if err != nil {
		return err
	}
	s.History = old.History
	if s.Parallelism == 0 {
		s.Parallelism = 3
	}
	if s.Parallelism < 1 || s.Parallelism > 8 || len(s.Providers) > 32 {
		return errors.New("choose 1–8 parallel workers and at most 32 providers")
	}
	seen := map[string]bool{}
	for i := range s.Providers {
		p := &s.Providers[i]
		if p.ID == "" {
			p.ID = uid()
		}
		if !providerID.MatchString(p.ID) || seen[p.ID] || p.MaxRequests < 0 || len(p.Name) > 128 {
			return errors.New("invalid provider identity or request limit")
		}
		seen[p.ID] = true
		if p.Name == "" {
			p.Name = p.Kind
		}
		if _, err := p.endpoint(); err != nil && (p.Enabled || p.URL != "") {
			return err
		}
		for _, role := range modelRoles {
			c, ok := p.Roles[role]
			if !ok {
				continue
			}
			if c.Effort != "" && c.Effort != "medium" && c.Effort != "high" && c.Effort != "extra" {
				return errors.New("invalid model effort")
			}
			supported := modelEfforts(p.Kind, c.Model)
			if c.Effort != "" && len(supported) > 0 && !slices.Contains(supported, c.Effort) {
				return fmt.Errorf("%s does not support %s effort for %s. Choose default or %s", c.Model, c.Effort, role, strings.Join(supported, ", "))
			}
			if strings.HasPrefix(c.Model, "-") || len(c.Model) > 180 || strings.ContainsAny(c.Model, "\n\x00\r") || c.Rank < 0 {
				return errors.New("invalid model name or rank")
			}
		}
		p.Used = 0
		p.HasKey = false
		for _, before := range old.Providers {
			if before.ID == p.ID {
				p.Used = before.Used
				p.HasKey = before.HasKey && before.keyRef(s.ProjectID) == p.keyRef(s.ProjectID)
			}
		}
	}
	for i := range s.Providers {
		p := &s.Providers[i]
		if p.Key != "" {
			if err := a.putSecret(p.keyRef(s.ProjectID), p.Key); err != nil {
				return err
			}
			p.HasKey = true
			p.Key = ""
		}
	}
	return a.save("providers-"+s.ProjectID, s)
}

func (a *App) providersHTTP(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("projectId")
	var incoming ProviderSettings
	if r.Method == http.MethodPost {
		if err := decode(r, &incoming); err != nil {
			fail(w, err)
			return
		}
		if incoming.ProjectID != "" {
			id = incoming.ProjectID
		}
		incoming.ProjectID = id
	}
	if _, err := a.project(id); err != nil {
		fail(w, err)
		return
	}
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	if r.Method == http.MethodPost {
		if err := a.saveProviders(incoming); err != nil {
			fail(w, err)
			return
		}
	}
	s, err := a.readProviders(id)
	if err != nil {
		fail(w, err)
		return
	}
	jsonOut(w, s)
}

type providerEventKey struct{}

func (a *App) providerEvent(ctx context.Context, id, message string) {
	a.engine.providers.Lock()
	if s, err := a.readProviders(id); err == nil {
		s.History = append([]string{time.Now().UTC().Format(time.RFC3339) + " " + message}, s.History...)
		if len(s.History) > 80 {
			s.History = s.History[:80]
		}
		_ = a.save("providers-"+id, s)
	}
	a.engine.providers.Unlock()
	if emit, ok := ctx.Value(providerEventKey{}).(func(string)); ok {
		emit(message)
	}
}

func (a *App) reserveProvider(projectID, role string, attempted map[string]bool) (Provider, ModelChoice, error) {
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	s, err := a.readProviders(projectID)
	if err != nil {
		return Provider{}, ModelChoice{}, err
	}
	var order []int
	for i, p := range s.Providers {
		c, ok := p.Roles[role]
		if !attempted[p.ID] && p.Enabled && ok && !c.Disabled && (!s.LocalOnly || p.Kind == "local") {
			order = append(order, i)
		}
	}
	if len(order) == 0 {
		return Provider{}, ModelChoice{}, errors.New("no more approved providers")
	}
	rank := func(i int) int {
		v := s.Providers[i].Roles[role].Rank
		if v == 0 {
			return i + 1
		}
		return v
	}
	sort.SliceStable(order, func(i, j int) bool { return rank(order[i]) < rank(order[j]) })
	p := &s.Providers[order[0]]
	c := p.Roles[role]
	if p.MaxRequests > 0 && p.Used >= p.MaxRequests {
		return *p, c, errors.New("request limit reached")
	}
	if !p.Available {
		return *p, c, errors.New("tool unavailable or key missing")
	}
	if p.Kind != "codex" && p.Kind != "claude" && c.Model == "" {
		return *p, c, errors.New("choose a model")
	}
	var key string
	if p.HasKey {
		key, err = a.getSecret(p.keyRef(projectID))
		if err != nil || key == "" {
			return *p, c, errors.New("unlock the provider key")
		}
	}
	p.Used++
	if err := a.save("providers-"+projectID, s); err != nil {
		return Provider{}, ModelChoice{}, err
	}
	chosen := *p
	chosen.Key = key
	return chosen, c, nil
}

func (a *App) generate(ctx context.Context, projectID, role, prompt string) (string, error) {
	attempted := map[string]bool{}
	var failures []string
	for len(attempted) < 32 {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		p, choice, err := a.reserveProvider(projectID, role, attempted)
		if p.ID == "" {
			if err != nil && len(failures) == 0 {
				failures = append(failures, err.Error())
			}
			break
		}
		attempted[p.ID] = true
		label := role + " · " + p.Name
		if choice.Model != "" {
			label += " / " + choice.Model
		}
		if err == nil {
			a.providerEvent(ctx, projectID, label+" requested")
			call, cancel := context.WithTimeout(ctx, 5*time.Minute)
			result, requestErr := p.call(call, choice, modelRedact(prompt))
			cancel()
			if ctx.Err() != nil {
				return "", ctx.Err()
			}
			if requestErr == nil {
				return modelRedact(result), nil
			}
			err = requestErr
		}
		reason := label + " · " + err.Error()
		failures = append(failures, reason)
		a.providerEvent(ctx, projectID, reason)
		if errors.Is(err, errModelUncertain) {
			break
		}
	}
	return "", fmt.Errorf("paused %s. %s. Check provider settings before resuming", role, strings.Join(failures, ". "))
}

var errModelUncertain = errors.New("request outcome unknown, check usage before retrying")

func (p Provider) call(ctx context.Context, c ModelChoice, prompt string) (string, error) {
	target, err := p.endpoint()
	if err != nil {
		return "", err
	}
	effort := c.Effort
	if effort == "extra" {
		effort = "xhigh"
	}
	if target == "" {
		return p.cli(ctx, c.Model, effort, prompt)
	}
	body := map[string]any{"model": c.Model}
	if p.Kind == "openai" {
		body["input"] = prompt
		body["store"] = false
		if effort != "" {
			body["reasoning"] = map[string]string{"effort": effort}
		}
	} else {
		body["messages"] = []map[string]string{{"role": "user", "content": prompt}}
		if p.Kind == "anthropic" {
			body["max_tokens"] = 8192
			if effort != "" {
				body["output_config"] = map[string]string{"effort": effort}
			}
		} else if effort != "" {
			body["reasoning_effort"] = effort
		}
	}
	data, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", target, bytes.NewReader(data))
	if err != nil {
		return "", errors.New("invalid provider URL")
	}
	req.Header.Set("Content-Type", "application/json")
	if p.Kind == "anthropic" {
		req.Header.Set("x-api-key", p.Key)
		req.Header.Set("anthropic-version", "2023-06-01")
	} else if p.Key != "" {
		req.Header.Set("Authorization", "Bearer "+p.Key)
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		var op *net.OpError
		if errors.As(err, &op) && op.Op == "dial" {
			return "", errors.New("provider unreachable")
		}
		return "", errModelUncertain
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return "", fmt.Errorf("provider returned HTTP %d", res.StatusCode)
	}
	data, err = io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil {
		return "", errModelUncertain
	}
	return modelText(data)
}

type outputPart struct {
	Text string `json:"text"`
	Type string `json:"type"`
}

func modelText(data []byte) (string, error) {
	var res struct {
		Status string `json:"status"`
		Stop   string `json:"stop_reason"`
		Output []struct {
			Content []outputPart `json:"content"`
		} `json:"output"`
		Content []outputPart `json:"content"`
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
			Finish string `json:"finish_reason"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(data, &res); err != nil {
		return "", errors.New("invalid provider response")
	}
	if res.Status != "" && res.Status != "completed" || res.Stop == "max_tokens" || len(res.Choices) > 0 && res.Choices[0].Finish == "length" {
		return "", errors.New("incomplete provider response")
	}
	var b strings.Builder
	for _, out := range res.Output {
		res.Content = append(res.Content, out.Content...)
	}
	for _, part := range res.Content {
		if part.Type == "text" || part.Type == "output_text" {
			b.WriteString(part.Text)
		}
	}
	if len(res.Choices) > 0 {
		b.WriteString(res.Choices[0].Message.Content)
	}
	if strings.TrimSpace(b.String()) == "" {
		return "", errors.New("no model text returned")
	}
	return b.String(), nil
}

func (p Provider) cli(ctx context.Context, model, effort, prompt string) (string, error) {
	dir, err := os.MkdirTemp("", "harness-model-*")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	var args []string
	last := filepath.Join(dir, "response")
	switch p.Kind {
	case "codex":
		args = []string{"exec", "--ignore-user-config", "--ignore-rules", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "--disable", "shell_tool", "--disable", "unified_exec", "--disable", "apps", "--disable", "hooks", "-c", `web_search="disabled"`, "-c", `approval_policy="never"`, "-o", last}
		if effort != "" {
			args = append(args, "-c", fmt.Sprintf("model_reasoning_effort=%q", effort))
		}
	case "claude":
		args = []string{"-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--permission-mode", "dontAsk", "--no-session-persistence", "--output-format", "text"}
		if effort != "" {
			args = append(args, "--effort", effort)
		}
	default:
		return "", errors.New("unknown tool")
	}
	if model != "" {
		args = append(args, "--model", model)
	}
	if p.Kind == "codex" {
		args = append(args, "-")
	}
	cmd := exec.CommandContext(ctx, p.Kind, args...)
	cmd.Dir = dir
	cmd.Stdin = strings.NewReader("Reply only with the requested text. Do not use tools.\n" + prompt)
	cmd.WaitDelay = 2 * time.Second
	var out bytes.Buffer
	if p.Kind == "claude" {
		cmd.Stdout = &out
	}
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", errModelUncertain
		}
		return "", errors.New("CLI failed. Check version, model and sign-in")
	}
	if p.Kind == "codex" {
		file, err := os.Open(last)
		if err != nil {
			return "", errors.New("missing CLI response")
		}
		defer file.Close()
		if _, err := io.Copy(&out, io.LimitReader(file, 4<<20)); err != nil {
			return "", err
		}
	}
	if strings.TrimSpace(out.String()) == "" {
		return "", errors.New("empty CLI response")
	}
	return out.String(), nil
}

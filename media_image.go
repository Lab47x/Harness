package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
)

type imageProvider struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	URL         string `json:"url"`
	Model       string `json:"model"`
	Enabled     bool   `json:"enabled"`
	Key         string `json:"key,omitempty"`
	HasKey      bool   `json:"hasKey"`
	ClearKey    bool   `json:"clearKey,omitempty"`
	Used        int    `json:"used"`
	MaxRequests int    `json:"maxRequests"`
}

type mediaSettings struct {
	// The first beta stored one OpenAI model and its keychain flag.
	ImageModel     string          `json:"imageModel,omitempty"`
	HasImageKey    bool            `json:"hasImageKey,omitempty"`
	ImageProviders []imageProvider `json:"imageProviders"`
	ImageRevision  string          `json:"imageRevision"`
	ImageReady     bool            `json:"imageReady"`
	ImageLocalOnly bool            `json:"imageLocalOnly"`
}

const openAIImageBase = "https://api.openai.com/v1"

func (p imageProvider) baseURL() (string, error) {
	if p.Kind == "openai" {
		return openAIImageBase, nil
	}
	u, err := url.Parse(p.URL)
	if err != nil || len(p.URL) > 1024 || u.Hostname() == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery || strings.ContainsAny(p.URL, "%?#\\ \r\n\t") || modelRedact(p.URL) != p.URL {
		return "", errors.New("enter the server base URL without credentials, query parameters or fragments")
	}
	if u.Port() != "" {
		n, err := strconv.Atoi(u.Port())
		if err != nil || n < 1 || n > 65535 {
			return "", errors.New("invalid server port")
		}
	}
	if strings.HasSuffix(u.Host, ":") {
		return "", errors.New("invalid server address")
	}
	switch p.Kind {
	case "local":
		if strings.EqualFold(u.Hostname(), "localhost") {
			u.Host = "127.0.0.1" + u.Host[len("localhost"):]
		}
		if (u.Scheme != "http" && u.Scheme != "https") || !net.ParseIP(u.Hostname()).IsLoopback() {
			return "", errors.New("local image servers need a loopback URL such as http://127.0.0.1:8080/v1")
		}
	case "compatible":
		if u.Scheme != "https" {
			return "", errors.New("remote image servers require HTTPS")
		}
	default:
		return "", errors.New("unknown image provider")
	}
	for _, part := range strings.Split(u.Path, "/") {
		if part == "." || part == ".." {
			return "", errors.New("enter an absolute API base without relative paths")
		}
	}
	u.Path = strings.TrimRight(u.Path, "/")
	if u.Path == "" {
		u.Path = "/v1"
	}
	return u.String(), nil
}

func (p imageProvider) secretRef(project string) string {
	// Only the original, fixed OpenAI endpoint can recover a first-beta key.
	if p.ID == "openai" && p.Kind == "openai" {
		return "media-image-" + project
	}
	return "images-" + modelData([]string{project, p.ID, p.Kind, p.URL})
}
func (p imageProvider) unavailable(localOnly bool) string {
	switch {
	case !p.Enabled:
		return "disabled"
	case localOnly && p.Kind != "local":
		return "local models only"
	case p.Kind != "local" && !p.HasKey:
		return "API key missing"
	case p.MaxRequests > 0 && p.Used >= p.MaxRequests:
		return "request limit reached"
	}
	return ""
}

func (a *App) readImageSettings(id string) (mediaSettings, error) {
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	return a.readImageSettingsLocked(id)
}
func (a *App) readImageSettingsLocked(id string) (mediaSettings, error) {
	var s mediaSettings
	if err := a.load("media-settings-"+id, &s); err != nil {
		return s, err
	}
	if s.ImageProviders == nil {
		if s.ImageModel == "" {
			s.ImageModel = "gpt-image-1.5"
		}
		s.ImageProviders = []imageProvider{{ID: "openai", Kind: "openai", URL: openAIImageBase, Model: s.ImageModel, Enabled: s.HasImageKey, HasKey: s.HasImageKey}}
		s.ImageModel, s.HasImageKey = "", false
	}
	prefs, err := a.readProviders(id)
	if err != nil {
		return s, err
	}
	s.ImageLocalOnly = prefs.LocalOnly
	s.ImageReady = false
	for i := range s.ImageProviders {
		p := &s.ImageProviders[i]
		p.Key = ""
		if p.unavailable(prefs.LocalOnly) == "" {
			s.ImageReady = true
		}
	}
	return s, nil
}
func (a *App) saveImageSettings(id string, providers []imageProvider) error {
	if len(providers) == 0 || len(providers) > 8 {
		return errors.New("configure between one and eight image providers")
	}
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	old, err := a.readImageSettingsLocked(id)
	if err != nil {
		return err
	}
	previous := map[string]imageProvider{}
	for _, p := range old.ImageProviders {
		previous[p.ID] = p
	}
	seen := map[string]bool{}
	for i := range providers {
		p := &providers[i]
		if p.ID == "" {
			p.ID = uid()
		} else if _, ok := previous[p.ID]; !ok {
			return errors.New("image settings changed, reopen them")
		}
		if seen[p.ID] || !providerID.MatchString(p.ID) || p.MaxRequests < 0 {
			return errors.New("invalid image provider ID or request limit")
		}
		seen[p.ID] = true
		p.Model = strings.TrimSpace(p.Model)
		if p.Model == "" || len(p.Model) > 180 || strings.ContainsAny(p.Model, "\r\n\x00") || modelRedact(p.Model) != p.Model {
			return fmt.Errorf("check the model for image provider %d", i+1)
		}
		p.URL = strings.TrimSpace(p.URL)
		p.URL, err = p.baseURL()
		if err != nil {
			return fmt.Errorf("image provider %d · %w", i+1, err)
		}
		prior := previous[p.ID]
		p.Used = prior.Used
		p.Key = strings.TrimSpace(p.Key)
		if len(p.Key) > 4096 || strings.ContainsAny(p.Key, "\x00\r\n") || p.ClearKey && p.Key != "" {
			return errors.New("check the image API key")
		}
		p.HasKey = p.Key != "" || (!p.ClearKey && prior.HasKey && prior.secretRef(id) == p.secretRef(id))
		if p.Enabled && p.Kind != "local" && !p.HasKey {
			return fmt.Errorf("enter an API key for image provider %d or disable it", i+1)
		}
	}
	live := map[string]bool{}
	for i := range providers {
		p := &providers[i]
		if p.Key != "" {
			if err := a.putSecret(p.secretRef(id), p.Key); err != nil {
				return err
			}
			p.Key = ""
		}
		p.ClearKey = false
		if p.HasKey {
			live[p.secretRef(id)] = true
		}
	}
	if err := a.save("media-settings-"+id, mediaSettings{ImageProviders: providers, ImageRevision: uid()}); err != nil {
		return err
	}
	for _, p := range old.ImageProviders {
		if p.HasKey && !live[p.secretRef(id)] {
			if err := a.putSecret(p.secretRef(id), ""); err != nil {
				return errors.New("settings saved, but a previous key remains in the system key store")
			}
		}
	}
	return nil
}

// Reservations share the model settings lock. Each network attempt consumes
// one slot, and an older settings form cannot refund previously used slots.
func (a *App) reserveImage(id string, initial mediaSettings, rank int) (imageProvider, string, error) {
	a.engine.providers.Lock()
	defer a.engine.providers.Unlock()
	s, err := a.readImageSettingsLocked(id)
	if err != nil {
		return imageProvider{}, "", err
	}
	if s.ImageRevision != initial.ImageRevision || s.ImageLocalOnly != initial.ImageLocalOnly || rank >= len(s.ImageProviders) {
		return imageProvider{}, "", errors.New("image settings changed during this task, review the route before retrying")
	}
	p := s.ImageProviders[rank]
	if reason := p.unavailable(s.ImageLocalOnly); reason != "" {
		return p, reason, nil
	}
	if _, err := p.baseURL(); err != nil {
		return p, "", err
	}
	if p.HasKey {
		p.Key, err = a.getSecret(p.secretRef(id))
		if err != nil || p.Key == "" {
			return imageProvider{}, "", errors.New("unlock the selected image API key in your system key store")
		}
	}
	s.ImageProviders[rank].Used++
	if err := a.save("media-settings-"+id, s); err != nil {
		return imageProvider{}, "", err
	}
	return p, "", nil
}

func (a *App) generateImage(ctx context.Context, id string, settings mediaSettings, prompt string, inputs []string, target string) error {
	if strings.TrimSpace(prompt) == "" || len(prompt) > 32000 || modelRedact(prompt) != prompt {
		return errors.New("provide a short image prompt without credentials")
	}
	refs, err := readImageReferences(inputs)
	if err != nil {
		return err
	}
	var reasons []string
	for i := range settings.ImageProviders {
		if err := ctx.Err(); err != nil {
			return err
		}
		p, reason, err := a.reserveImage(id, settings, i)
		if err != nil {
			return err
		}
		if !p.Enabled {
			continue
		}
		label := fmt.Sprintf("Image %d · %s · %s", i+1, p.Kind, p.Model)
		if reason == "" {
			a.providerEvent(ctx, id, label+" requested")
			var retry bool
			retry, err = sendImage(ctx, p, prompt, refs, target)
			if err == nil {
				return nil
			}
			reason = err.Error()
			if !retry {
				a.providerEvent(ctx, id, label+" · "+reason)
				return fmt.Errorf("%s · %w", label, err)
			}
		}
		reasons = append(reasons, label+" · "+reason)
		a.providerEvent(ctx, id, label+" · "+reason)
	}
	if len(reasons) == 0 {
		return errors.New("enable an image provider in Creative settings")
	}
	return errors.New("no eligible image provider left. " + strings.Join(reasons, ". "))
}

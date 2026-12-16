package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// Pin both the repository revision and the publisher's SHA-256 for the
// multilingual base model. The installer never fetches or launches a binary.
const (
	voiceModelURL = "https://huggingface.co/ggerganov/whisper.cpp/resolve/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-base.bin"
	voiceModelSHA = "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe"
)

var errModelDownload = errors.New("The local model could not be installed. Check your connection or choose a model file.")

func (a *App) installVoiceModel(ctx context.Context) (string, error) {
	path, err := a.downloadVoiceModel(ctx, nil, voiceModelSHA)
	if err != nil {
		return "", err
	}
	var config voiceConfig
	if err = a.load("dictation", &config); err != nil {
		return "", err
	}
	if config.Hold == "" {
		state, err := a.voiceStatus("")
		if err != nil {
			return "", err
		}
		config = state.Config
	}
	config.Model = path
	if err = a.save("dictation", config); err != nil {
		return "", err
	}
	return path, nil
}

func (a *App) downloadVoiceModel(ctx context.Context, transport http.RoundTripper, expected string) (string, error) {
	client := http.Client{Transport: transport, Timeout: 10 * time.Minute, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 6 || req.URL.Scheme != "https" || req.URL.User != nil {
			return http.ErrUseLastResponse
		}
		return nil
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, voiceModelURL, nil)
	if err != nil {
		return "", errModelDownload
	}
	res, err := client.Do(req)
	if err != nil {
		return "", errModelDownload
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", errModelDownload
	}
	return a.storeVoiceModel(res.Body, expected)
}
func (a *App) storeVoiceModel(src io.Reader, expected string) (string, error) {
	dest, err := filepath.Abs(filepath.Join(a.dir, "ggml-base.bin"))
	if err != nil {
		return "", errModelDownload
	}
	f, err := os.CreateTemp(a.dir, ".model-*")
	if err != nil {
		return "", errModelDownload
	}
	defer os.Remove(f.Name())
	digest := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, digest), io.LimitReader(src, 150<<20))
	closed := f.Close()
	if err != nil || closed != nil {
		return "", errModelDownload
	}
	if hex.EncodeToString(digest.Sum(nil)) != expected {
		return "", errors.New("Model checksum mismatch. Download discarded.")
	}
	if os.Rename(f.Name(), dest) != nil {
		return "", errModelDownload
	}
	return dest, nil
}

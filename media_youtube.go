package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"time"
)

// Created by the user in Creative or Automations. This is intentionally not
// part of the model's mediaPlan. Visibility is fixed, never model-controlled.
type youtubeTarget struct {
	Channel string `json:"channel"`
	Kids    *bool  `json:"kids"`
	Altered *bool  `json:"altered"`
}

func (a *App) approvedStudio(p Project, target *youtubeTarget, grantID string, scheduled bool) (studioSession, error) {
	if target == nil || p.Kind != "creative" || !studioChannelID.MatchString(target.Channel) || target.Kids == nil || target.Altered == nil {
		return studioSession{}, errors.New("select the channel and both YouTube declarations")
	}
	session, err := a.studioSession(p.ID, target.Channel)
	// Only a previously approved schedule can use a renewed channel grant.
	if err != nil || (!scheduled && (grantID == "" || grantID != session.id)) {
		return studioSession{}, errStudioGrant
	}
	return session, nil
}

func (a *App) uploadVersion(p Project, q mediaAction) error {
	session, err := a.approvedStudio(p, q.YouTube, q.StudioGrant, false)
	if err != nil {
		return err
	}
	a.studio.mu.Lock()
	defer a.studio.mu.Unlock()
	if a.studio.active[p.ID] != nil {
		return errors.New("a creative task is already running")
	}
	var items []mediaItem
	if err := a.load("media-items-"+p.ID, &items); err != nil {
		return err
	}
	i := slices.IndexFunc(items, func(x mediaItem) bool { return x.ID == q.ItemID })
	if i < 0 {
		return errors.New("select a finished video")
	}
	return a.queueUploadLocked(p, items, i, q.YouTube, session)
}

func alreadySent(items []mediaItem, x mediaItem) bool {
	for _, other := range items {
		if other.Digest != x.Digest {
			continue
		}
		switch other.YouTubeStatus {
		case "saved", "uncertain", "uploading":
			return true
		}
		for _, h := range other.Handoffs {
			if h.Destination == "youtube" && h.ResultURL != "" && h.Digest == x.Digest {
				return true
			}
		}
	}
	return false
}

// Caller holds studio.mu. Persist the intent before issuing any commands.
// On restart, an unfinished upload is uncertain and never replayed.
func (a *App) queueUploadLocked(p Project, items []mediaItem, i int, target *youtubeTarget, session studioSession) error {
	x := items[i]
	if x.Kind != "video" || x.Status != "complete" || len(x.Digest) != 64 || len(x.ThumbnailDigest) != 64 {
		return errors.New("choose a complete MP4 with a verified thumbnail")
	}
	if alreadySent(items, x) {
		return errors.New("this render already has an upload or an uncertain result. Inspect Studio before continuing")
	}
	x.YouTube = target
	x.YouTubeStatus = "uploading"
	x.YouTubeMessage = "Verifying video and thumbnail…"
	x.invalidateHandoff("Replaced by Unlisted Studio upload")
	items[i] = x
	if err := a.save("media-items-"+p.ID, items); err != nil {
		return err
	}
	if a.studio.active == nil {
		a.studio.active = map[string]*activeMediaJob{}
	}
	parent := a.ctx
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithTimeout(parent, 29*time.Minute)
	a.studio.active[p.ID] = &activeMediaJob{itemID: x.ID, cancel: cancel}
	go func() {
		defer cancel()
		update := func(message string) error {
			x.YouTubeMessage = message
			items[i] = x
			return a.save("media-items-"+p.ID, items)
		}
		videoID, staged, err := a.transferVideo(ctx, p, x, session, update)
		a.studio.mu.Lock()
		defer a.studio.mu.Unlock()
		defer delete(a.studio.active, p.ID)
		switch {
		case err == nil:
			x.YouTubeStatus = "saved"
			x.YouTubeURL = "https://youtu.be/" + videoID
			_ = update("Saved to YouTube as Unlisted.")
		case staged:
			x.YouTubeStatus = "uncertain"
			_ = update("Check YouTube Studio before taking any further action. " + modelRedact(err.Error()))
		default:
			x.YouTubeStatus = "blocked"
			_ = update("Upload stopped before file selection. " + modelRedact(err.Error()))
		}
	}()
	return nil
}

type studioWriter struct {
	ctx           context.Context
	session       studioSession
	kind          string
	offset, limit int64
}

func (w *studioWriter) Write(data []byte) (int, error) {
	if int64(len(data))+w.offset > w.limit {
		return 0, errors.New("asset exceeds approved size")
	}
	payload := map[string]any{"kind": w.kind, "offset": w.offset, "data": data}
	if _, err := w.session.command(w.ctx, "chunk", payload); err != nil {
		return 0, err
	}
	w.offset += int64(len(data))
	return len(data), nil
}

func (a *App) transferVideo(ctx context.Context, p Project, x mediaItem, s studioSession, progress func(string) error) (string, bool, error) {
	if s.channel != x.YouTube.Channel {
		return "", false, errStudioGrant
	}
	copyText := x.Title + "\n" + x.Description + "\n" + strings.Join(x.Tags, "\n")
	if strings.TrimSpace(x.Title) == "" || modelRedact(copyText) != copyText {
		return "", false, errors.New("check the title, description and tags for missing or private data")
	}
	assets, err := a.mediaAssets(p.ID, &x)
	if err != nil {
		return "", false, err
	}
	var sizes [2]int64
	for i, suffix := range []string{".mp4", ".jpg"} {
		info, e := os.Lstat(strings.TrimSuffix(x.Path, ".mp4") + suffix)
		if e != nil || !info.Mode().IsRegular() || info.Size() < 1 || info.Size() > []int64{256 << 20, 2 << 20}[i] {
			return "", false, errors.New("choose a video up to 256 MiB and a thumbnail up to 2 MiB")
		}
		sizes[i] = info.Size()
	}
	if err := a.verifyHandoffMedia(ctx, p, x); err != nil {
		return "", false, err
	}
	tags := x.Tags
	if tags == nil {
		tags = []string{}
	}
	meta := map[string]any{
		"title": x.Title, "description": x.Description, "tags": tags,
		"visibility": "Unlisted", "kids": *x.YouTube.Kids, "altered": *x.YouTube.Altered,
		"videoBytes": sizes[0], "thumbnailBytes": sizes[1],
		"videoHash": x.Digest, "thumbnailHash": x.ThumbnailDigest,
	}
	saved := false
	defer func() {
		if !saved {
			cleanup, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			_, _ = s.command(cleanup, "abort", struct{}{})
		}
	}()
	opening, cancel := context.WithTimeout(ctx, 45*time.Second)
	_, err = s.poll(opening, "start", "ok", meta)
	cancel()
	if err != nil {
		return "", false, err
	}
	for i, asset := range assets {
		kind := []string{"video", "thumbnail"}[i]
		if err = progress(fmt.Sprintf("Sending %s to the paired Studio tab…", kind)); err != nil {
			return "", false, err
		}
		writer := &studioWriter{ctx: ctx, session: s, kind: kind, limit: sizes[i]}
		buf := bufio.NewWriterSize(writer, 512<<10)
		digest, err := a.streamAsset(ctx, p.ID, x.ID, asset, buf)
		if err == nil {
			err = buf.Flush()
		}
		if err != nil {
			return "", false, err
		}
		if digest != *asset.sum || writer.offset != sizes[i] {
			return "", false, errors.New("media changed during transfer")
		}
	}
	latest, err := a.project(p.ID)
	if err != nil || !slices.Equal(latest.Sources, p.Sources) {
		return "", false, errors.New("project sources changed during transfer")
	}
	if err = a.verifyMediaSources(latest, x); err != nil {
		return "", false, err
	}
	if err = progress("Uploading in Studio and checking Unlisted visibility…"); err != nil {
		return "", false, err
	}
	// From this point even a lost acknowledgement can mean YouTube received
	// the file. Never reissue stage or initiate another upload automatically.
	if _, err = s.command(ctx, "stage", meta); err != nil {
		return "", true, err
	}
	receipt, err := s.poll(ctx, "advance", "saved", meta)
	if err != nil {
		return "", true, err
	}
	saved = true
	return receipt.VideoID, true, nil
}

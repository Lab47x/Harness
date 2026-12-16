package main

import (
	"context"
	"errors"
	"io"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"time"
)

// Handoffs are local user decisions. They are never part of a mediaPlan, so a
// model cannot create a handoff, authorise Public or see account identifiers.
type mediaHandoff struct {
	ID                string     `json:"id"`
	ProjectID         string     `json:"projectId"`
	ItemID            string     `json:"itemId"`
	CreatedAt         time.Time  `json:"createdAt"`
	Destination       string     `json:"destination"`
	Channel           string     `json:"channel"`
	Visibility        string     `json:"visibility"`
	Title             string     `json:"title"`
	Description       string     `json:"description"`
	Tags              []string   `json:"tags"`
	Digest            string     `json:"digest,omitempty"`
	ThumbnailDigest   string     `json:"thumbnailDigest,omitempty"`
	PublicConfirmedAt *time.Time `json:"publicConfirmedAt,omitempty"`
	ResultURL         string     `json:"resultUrl,omitempty"`
	RecordedAt        *time.Time `json:"recordedAt,omitempty"`
	Changed           string     `json:"changed,omitempty"`
}

func (x *mediaItem) invalidateHandoff(reason string) {
	if len(x.Handoffs) > 0 && x.Handoffs[0].Changed == "" {
		x.Handoffs[0].Changed = reason
	}
}

func newHandoff(p Project, x mediaItem, q mediaAction) (mediaHandoff, error) {
	var visibility []string
	switch q.Destination {
	case "youtube":
		visibility = []string{"Unlisted", "Private", "Public"}
	case "instagram", "linkedin":
		visibility = []string{"Draft", "Public"}
	default:
		return mediaHandoff{}, errors.New("choose a publishing destination")
	}
	channel := strings.TrimSpace(q.Channel)
	if channel == "" || len(channel) > 200 || strings.ContainsAny(channel, "\r\n\x00") || modelRedact(channel) != channel {
		return mediaHandoff{}, errors.New("enter the account or channel name without credentials")
	}
	if q.Visibility == "" {
		q.Visibility = visibility[0]
	}
	if !slices.Contains(visibility, q.Visibility) {
		return mediaHandoff{}, errors.New("choose a supported visibility")
	}
	return mediaHandoff{ID: uid(), ProjectID: p.ID, ItemID: x.ID, CreatedAt: time.Now().UTC(), Destination: q.Destination, Channel: channel, Visibility: q.Visibility,
		Title: x.Title, Description: x.Description, Tags: x.Tags, Digest: x.Digest, ThumbnailDigest: x.ThumbnailDigest}, nil
}

func handoffLink(destination, raw string) (string, error) {
	invalid := errors.New("enter an HTTPS post link for the selected destination")
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || len(raw) > 2048 || u.Scheme != "https" || u.User != nil || u.Port() != "" || strings.Trim(u.Path, "/") == "" || strings.ContainsAny(u.Path, "\\\r\n\x00") || modelRedact(u.Path) != u.Path {
		return "", invalid
	}
	domains := map[string][]string{"youtube": {"youtube.com", "youtu.be"}, "instagram": {"instagram.com"}, "linkedin": {"linkedin.com", "lnkd.in"}}
	host := strings.ToLower(u.Hostname())
	if !slices.ContainsFunc(domains[destination], func(d string) bool { return host == d || strings.HasSuffix(host, "."+d) }) {
		return "", invalid
	}
	// Keep the video identifier when needed. Drop fragments, access parameters
	// and tracking codes, and never fetch a supplied result link.
	video := u.Query().Get("v")
	u.RawQuery = ""
	u.ForceQuery = false
	u.Fragment = ""
	u.RawFragment = ""
	if destination == "youtube" && u.Path == "/watch" {
		if !providerID.MatchString(video) {
			return "", invalid
		}
		u.RawQuery = url.Values{"v": {video}}.Encode()
	}
	return u.String(), nil
}

func (a *App) verifyMediaSources(p Project, x mediaItem) error {
	if len(x.SourceIDs) > 0 {
		sources := a.mediaSources(p)
		for _, id := range x.SourceIDs {
			if !slices.ContainsFunc(sources, func(s mediaSource) bool { return s.ID == id }) {
				return errors.New("source changed, make a fresh preview before handing off")
			}
		}
	}
	return nil
}

func (a *App) verifyHandoffMedia(ctx context.Context, p Project, x mediaItem) error {
	if x.Kind == "text" && x.Path == "" {
		return nil
	}
	if err := a.verifyMediaSources(p, x); err != nil {
		return err
	}
	assets, err := a.mediaAssets(p.ID, &x)
	if err != nil {
		return err
	}
	for _, asset := range assets {
		sum, err := a.streamAsset(ctx, p.ID, x.ID, asset, io.Discard)
		if err != nil {
			return err
		}
		if sum != *asset.sum {
			return errors.New("rendered media changed, make a fresh preview before handing off")
		}
	}
	return nil
}

// Verify large media outside the studio lock. Re-read the selected version
// before writing so a stale dialog cannot confirm a concurrently changed copy.
func (a *App) changeHandoff(ctx context.Context, p Project, q mediaAction) error {
	if p.ID != q.ProjectID || p.Kind != "creative" {
		return errors.New("select a Creative project")
	}
	key := "media-items-" + p.ID
	var items []mediaItem
	if err := a.load(key, &items); err != nil {
		return err
	}
	match := func(x mediaItem) bool { return x.ID == q.ItemID && x.Status == "complete" }
	i := slices.IndexFunc(items, match)
	if i < 0 {
		return errors.New("select a completed version")
	}
	before := items[i]
	if q.Action != "prepare-handoff" {
		if len(before.Handoffs) == 0 || before.Handoffs[0].ID != q.HandoffID {
			return errors.New("select the current handoff")
		}
		h := before.Handoffs[0]
		if h.Changed != "" || h.ProjectID != p.ID || h.ItemID != before.ID {
			return errors.New("prepare this version again")
		}
	}
	verification := a.verifyHandoffMedia(ctx, p, before)
	if err := ctx.Err(); err != nil {
		return err
	}
	a.studio.mu.Lock()
	defer a.studio.mu.Unlock()
	if a.studio.active[p.ID] != nil {
		return errors.New("wait for the current preview to finish")
	}
	items = nil
	if err := a.load(key, &items); err != nil {
		return err
	}
	i = slices.IndexFunc(items, match)
	if i < 0 || !reflect.DeepEqual(items[i], before) {
		return errors.New("version changed during verification, reopen Prepare post")
	}
	x := &items[i]
	if verification != nil {
		x.invalidateHandoff("Media or source changed")
		if err := a.save(key, items); err != nil {
			return err
		}
		return verification
	}
	if q.Action == "prepare-handoff" {
		h, err := newHandoff(p, *x, q)
		if err != nil {
			return err
		}
		x.invalidateHandoff("Replaced by a new handoff")
		x.Handoffs = append([]mediaHandoff{h}, x.Handoffs...)
		return a.save(key, items)
	}
	h := &x.Handoffs[0]
	if h.Title != x.Title || h.Description != x.Description || !slices.Equal(h.Tags, x.Tags) || h.Digest != x.Digest || h.ThumbnailDigest != x.ThumbnailDigest {
		x.invalidateHandoff("Package changed")
		if err := a.save(key, items); err != nil {
			return err
		}
		return errors.New("package changed, prepare this version again")
	}
	if h.ResultURL != "" {
		return errors.New("a post link was already recorded")
	}
	now := time.Now().UTC()
	if h.Visibility == "Public" && h.PublicConfirmedAt == nil {
		if q.Action != "confirm-handoff" || !q.ConfirmPublic {
			return errors.New("confirm Public separately for this version and channel")
		}
		h.PublicConfirmedAt = &now
		return a.save(key, items)
	}
	switch q.Action {
	case "check-handoff":
		return nil
	case "record-handoff":
		link, err := handoffLink(h.Destination, q.ResultURL)
		if err != nil {
			return err
		}
		h.ResultURL = link
		h.RecordedAt = &now
		return a.save(key, items)
	default:
		return errors.New("unsupported handoff action")
	}
}

package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"time"
)

// The extension can grant five minutes on a single local document. No URL,
// script, selector, coordinates or arbitrary page content crosses this API.
const previewTTL = 5 * time.Minute

var errLocalPreview = errors.New("Local browser access ended. Pair an active localhost tab and allow checks and scrolling in the extension.")

type previewGrant struct {
	id      string
	until   time.Time
	pending *previewOperation
}
type previewOperation struct {
	request string
	result  chan *layoutReport
}
type layoutReport struct {
	Width, Height                                         int
	Mains, Headings, MissingAlt, EmptyLinks, EmptyButtons int
	Overflow, Moved, AtTop, AtBottom                      bool
}

func (r *layoutReport) format(action string) (string, error) {
	if r == nil || r.Width < 1 || r.Height < 1 || r.Width > 65535 || r.Height > 65535 {
		return "", errLocalPreview
	}
	for _, n := range []int{r.Mains, r.Headings, r.MissingAlt, r.EmptyLinks, r.EmptyButtons} {
		if n < 0 || n > 999 {
			return "", errLocalPreview
		}
	}
	return fmt.Sprintf("Local preview %s. Viewport %d × %d. Horizontal overflow %t. Main landmarks %d, H1 headings %d, images missing alt %d, empty links without labels %d, empty buttons without labels %d. Scrolled %t, at top %t, at bottom %t.", action, r.Width, r.Height, r.Overflow, r.Mains, r.Headings, r.MissingAlt, r.EmptyLinks, r.EmptyButtons, r.Moved, r.AtTop, r.AtBottom), nil
}
func loopbackTab(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	canonical, err := browserOrigin(origin)
	return err == nil && origin == canonical && (u.Hostname() == "localhost" || net.ParseIP(u.Hostname()).IsLoopback())
}

// All methods ending in Locked require pairedTab.mu.
func (t *pairedTab) allowedLocked() bool {
	return t.login == "" && t.grant.id != "" && time.Now().Before(t.grant.until) && loopbackTab(t.origin)
}
func (t *pairedTab) revokeLocked() {
	if op := t.grant.pending; op != nil {
		close(op.result)
	}
	t.grant = previewGrant{}
}
func (t *pairedTab) grantEvent(action, request string, ok bool, report *layoutReport) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	switch action {
	case "allow":
		permitted := len(request) == 36 && t.login == "" && loopbackTab(t.origin)
		t.revokeLocked()
		if permitted {
			t.grant = previewGrant{id: request, until: time.Now().Round(0).Add(previewTTL)}
		}
		return t.send(map[string]any{"action": "allowed", "request": request, "ok": permitted, "until": t.grant.until.UnixMilli()})
	case "revoke":
		t.revokeLocked()
	case "layout":
		op := t.grant.pending
		if op != nil && op.request == request {
			if !ok || !t.allowedLocked() || report == nil {
				t.revokeLocked()
				return nil
			}
			t.grant.pending = nil
			op.result <- report
		}
	}
	return nil
}
func (a *App) browserAvailable(projectID string) bool {
	t := a.authorizedTab(projectID)
	if t == nil {
		return false
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.allowedLocked()
}
func (a *App) localBrowser(ctx context.Context, projectID, action string) (string, error) {
	if action != "inspect" && action != "scroll-up" && action != "scroll-down" {
		return "", errors.New("Only inspect, scroll-up and scroll-down are available.")
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if _, err := a.project(projectID); err != nil {
		return "", errLocalPreview
	}
	b := &a.bridge
	b.Lock()
	t := b.tabs[projectID]
	if t == nil {
		b.Unlock()
		return "", errLocalPreview
	}
	t.mu.Lock()
	b.Unlock()
	if !t.allowedLocked() || t.grant.pending != nil {
		t.mu.Unlock()
		return "", errLocalPreview
	}
	op := &previewOperation{request: uid(), result: make(chan *layoutReport, 1)}
	grant := t.grant.id
	t.grant.pending = op
	deadline := min(5*time.Second, time.Until(t.grant.until))
	err := t.send(map[string]string{"action": "local", "operation": action, "grant": grant, "origin": t.origin, "request": op.request})
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		if t.grant.pending == op {
			t.grant.pending = nil
		}
		t.mu.Unlock()
	}()
	if err != nil {
		return "", errLocalPreview
	}
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case <-time.After(deadline):
		return "", errLocalPreview
	case <-t.done:
		return "", errLocalPreview
	case r := <-op.result:
		if r == nil || ctx.Err() != nil {
			return "", errLocalPreview
		}
		b.Lock()
		defer b.Unlock()
		t.mu.Lock()
		defer t.mu.Unlock()
		if b.tabs[projectID] != t || t.grant.id != grant || !t.allowedLocked() {
			return "", errLocalPreview
		}
		return r.format(action)
	}
}

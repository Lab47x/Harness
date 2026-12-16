package main

import (
	"context"
	"errors"
	"regexp"
	"time"
)

const studioOrigin = "https://studio.youtube.com"

var studioChannelID = regexp.MustCompile("^UC[A-Za-z0-9_-]{22}$")
var studioVideoID = regexp.MustCompile("^[A-Za-z0-9_-]{11}$")
var errStudioGrant = errors.New("Pair the signed-in Studio dashboard and allow Unlisted uploads for the selected channel.")

type studioPermission struct {
	channel, token, id string
	expires            time.Time
	pending            *studioRequest
}
type studioRequest struct {
	id    string
	reply chan studioResponse
}
type studioResponse struct{ State, VideoID, Reason string }

func (t *pairedTab) studioAllowedLocked() bool {
	return t.origin == studioOrigin && t.login == "" && t.studio.token != "" && time.Now().Before(t.studio.expires)
}
func (t *pairedTab) clearStudioLocked() {
	if r := t.studio.pending; r != nil {
		close(r.reply)
	}
	t.studio = studioPermission{}
}

func (t *pairedTab) studioMessage(action, request, channel string, reply studioResponse) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.origin != studioOrigin || len(request) > 80 {
		return errStudioGrant
	}
	switch action {
	case "studio-allow":
		ok := t.login == "" && studioChannelID.MatchString(channel) && len(request) == 36 && t.studio.pending == nil
		if ok {
			t.studio = studioPermission{channel: channel, token: request, id: uid(), expires: time.Now().Round(0).Add(4 * time.Hour)}
		}
		return t.send(map[string]any{"action": "studio-allowed", "request": request, "ok": ok, "channel": channel, "until": t.studio.expires.UnixMilli()})
	case "studio-revoke":
		t.clearStudioLocked()
	case "studio-reply":
		if op := t.studio.pending; op != nil && op.id == request {
			t.studio.pending = nil
			op.reply <- reply
		}
	}
	return nil
}

type studioSession struct {
	tab                     *pairedTab
	grant, channel, job, id string
}

func (a *App) studioSession(project, channel string) (studioSession, error) {
	t := a.authorizedTab(project)
	if t == nil {
		return studioSession{}, errStudioGrant
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if !t.studioAllowedLocked() || t.studio.channel != channel {
		return studioSession{}, errStudioGrant
	}
	return studioSession{t, t.studio.token, channel, uid(), t.studio.id}, nil
}

func (s studioSession) command(ctx context.Context, op string, payload any) (studioResponse, error) {
	var empty studioResponse
	if err := ctx.Err(); err != nil {
		return empty, err
	}
	t := s.tab
	t.mu.Lock()
	if !t.studioAllowedLocked() || s.id != t.studio.id || s.grant != t.studio.token || t.studio.channel != s.channel || t.studio.pending != nil {
		t.mu.Unlock()
		return empty, errStudioGrant
	}
	req := &studioRequest{uid(), make(chan studioResponse, 1)}
	t.studio.pending = req
	deadline := min(40*time.Second, time.Until(t.studio.expires))
	err := t.send(map[string]any{"action": "studio", "operation": op, "origin": studioOrigin, "request": req.id, "grant": s.grant, "channel": s.channel, "job": s.job, "payload": payload})
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		if t.studio.pending == req {
			t.studio.pending = nil
		}
		t.mu.Unlock()
	}()
	if err != nil {
		return empty, errStudioGrant
	}
	select {
	case <-ctx.Done():
		return empty, ctx.Err()
	case <-time.After(deadline):
		return empty, errors.New("Studio did not respond in time.")
	case <-t.done:
		return empty, errStudioGrant
	case result, ok := <-req.reply:
		// The extension revokes the grant immediately after reporting a
		// failed step. Keep the reason, but never accept a stale success.
		if ok && result.State == "blocked" && result.Reason != "" && len(result.Reason) < 220 && modelRedact(result.Reason) == result.Reason {
			return empty, errors.New(result.Reason)
		}
		t.mu.Lock()
		current := ok && t.studioAllowedLocked() && s.id == t.studio.id && s.grant == t.studio.token
		t.mu.Unlock()
		if !current {
			return empty, errStudioGrant
		}
		if result.State == "ok" || (op == "start" || op == "advance") && result.State == "working" ||
			op == "advance" && result.State == "saved" && studioVideoID.MatchString(result.VideoID) {
			return result, nil
		}
		return empty, errors.New("Could not verify the active Studio upload.")
	}
}

func (s studioSession) poll(ctx context.Context, op, want string, payload any) (studioResponse, error) {
	for {
		reply, err := s.command(ctx, op, payload)
		if err != nil || reply.State == want {
			return reply, err
		}
		if reply.State != "working" {
			return reply, errors.New("Unexpected Studio response.")
		}
		select {
		case <-ctx.Done():
			return studioResponse{}, ctx.Err()
		case <-time.After(850 * time.Millisecond):
		}
	}
}

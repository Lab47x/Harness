package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Nothing in the agent or scheduler can create a social job. The active
// review is short-lived, one-shot and bound to the verified account + bytes.
type socialManager struct {
	mu        sync.Mutex
	transport http.RoundTripper
	review    socialReview
}

type socialRequest struct {
	ProjectID, ItemID, Destination, Action, Token, Ticket, Confirm string
}
type socialReview struct {
	Scope, ItemID, Action, Digest, Container string
	Account                                  socialAccount
	Ticket                                   string
	Until                                    time.Time
}
type socialResult struct {
	Account socialAccount `json:"account"`
	Text    string        `json:"text"`
	Status  string        `json:"status"`
	Action  string        `json:"action,omitempty"`
	Ticket  string        `json:"ticket,omitempty"`
	Post    string        `json:"post,omitempty"`
	Video   string        `json:"video,omitempty"`
	Digest  string        `json:"digest,omitempty"`
}
type socialDelivery struct {
	Container string `json:"container,omitempty"`
	Seal      string `json:"seal,omitempty"`
	Post      string `json:"post,omitempty"`
}

// Meta's status check identifies a container, not the exact caption or file.
// Bind those to the original account and upload before trusting a saved ID.
func socialSeal(token, key, page, container string) string {
	mac := hmac.New(sha256.New, []byte(token))
	mac.Write([]byte(strings.Join([]string{"harness-stage-v1", key, page, container}, "\x00")))
	return hex.EncodeToString(mac.Sum(nil))
}

var (
	errSocialReview = errors.New("Review the current draft and account again before confirming.")
	errSocialDraft  = errors.New("Choose a completed creative workflow with a valid draft for this destination.")
	errSocialReel   = errors.New("Choose an unchanged workflow video between 3 seconds and 15 minutes, up to 64 MiB.")
	errSocialStore  = errors.New("Could not access the local delivery record. Check disk access before continuing.")
)

func (a *App) registerSocial(m *http.ServeMux) {
	m.HandleFunc("/api/social", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		r.Body = http.MaxBytesReader(w, r.Body, 16384)
		var q socialRequest
		if err := decode(r, &q); err != nil {
			fail(w, err)
			return
		}
		result, err := a.socialAction(r.Context(), q)
		if err != nil {
			fail(w, err)
			return
		}
		jsonOut(w, result)
	})
}

func (a *App) socialDraft(q socialRequest) (mediaItem, error) {
	var items []mediaItem
	if err := a.load("media-items-"+q.ProjectID, &items); err != nil {
		return mediaItem{}, errSocialDraft
	}
	for _, x := range items {
		if x.ID != q.ItemID || x.Status != "complete" || x.WorkflowID == "" {
			continue
		}
		text := x.Plan.Drafts[q.Destination]
		limit := 3000
		if q.Destination == "instagram" {
			limit = 2200
		}
		if text == "" || strings.TrimSpace(text) != text || utf8.RuneCountInString(text) > limit || modelRedact(text) != text || strings.Contains(text, "[redacted]") || strings.IndexFunc(text, func(r rune) bool {
			return unicode.Is(unicode.Bidi_Control, r) || (unicode.IsControl(r) && r != '\n' && r != '\t')
		}) != -1 {
			return mediaItem{}, errSocialDraft
		}
		return x, nil
	}
	return mediaItem{}, errSocialDraft
}

// Snapshot only when the user approves staging. Bytes are verified before
// any upload, and the verified buffer is the one handed to the transport.
type socialVideo struct {
	bytes.Buffer
	capture bool
	size    int
}

func (v *socialVideo) Write(p []byte) (int, error) {
	if len(p) > (64<<20)-v.size {
		return 0, errSocialReel
	}
	v.size += len(p)
	if v.capture {
		return v.Buffer.Write(p)
	}
	return len(p), nil
}
func (a *App) verifyReel(ctx context.Context, project string, x mediaItem, capture bool) ([]byte, error) {
	assets, err := a.mediaAssets(project, &x)
	var duration float64
	for i, c := range x.Plan.Clips {
		duration += c.Duration
		if i > 0 {
			duration -= c.Fade
		}
	}
	if err != nil || x.Kind != "video" || x.Digest == "" || duration < 3 || duration > 900 {
		return nil, errSocialReel
	}
	out := socialVideo{capture: capture}
	sum, err := a.streamAsset(ctx, project, x.ID, assets[0], &out)
	if err != nil || sum != x.Digest {
		return nil, errSocialReel
	}
	return out.Bytes(), nil
}

func socialKey(scope string, account socialAccount) string {
	return "social:" + scope + ":" + account.Page + ":" + account.ID
}
func (a *App) socialConnect(ctx context.Context, q socialRequest, scope string, current socialAccount) (socialResult, error) {
	var result socialResult
	if q.Action == "disconnect" {
		if current.ID != "" {
			if err := a.putSecret(socialKey(scope, current), ""); err != nil {
				return result, err
			}
		}
	} else {
		if current.ID != "" {
			return result, errors.New("Disconnect the current account before changing tokens.")
		}
		api := socialAPI{transport: a.social.transport, token: q.Token}
		verified, err := api.account(ctx, q.Destination)
		if err != nil {
			return result, err
		}
		if err = a.putSecret(socialKey(scope, verified), q.Token); err != nil {
			return result, err
		}
		result.Account = verified
	}
	if err := a.save(scope, result.Account); err != nil {
		if result.Account.ID != "" {
			_ = a.putSecret(socialKey(scope, result.Account), "")
		}
		return result, errSocialStore
	}
	return result, nil
}

// One immutable attempt marker per account and exact content, even across
// workflow versions, projects and app restarts. Save it before the public
// request. Missing or ambiguous receipts must never trigger a retry.
func (a *App) beginSocialDelivery(key string) error {
	f, err := os.OpenFile(filepath.Join(a.dir, key+".attempt"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return errSocialStore
	}
	err = f.Sync()
	if e := f.Close(); e != nil || err != nil {
		return errSocialStore
	}
	return nil
}

func (a *App) socialAction(ctx context.Context, q socialRequest) (socialResult, error) {
	var result socialResult
	p, err := a.project(q.ProjectID)
	if err != nil || p.Kind != "creative" || !providerID.MatchString(p.ID) || (q.Destination != "linkedin" && q.Destination != "instagram") {
		return result, errSocialDraft
	}
	if !a.social.mu.TryLock() {
		return result, errors.New("A social request is still in progress. Check its status before continuing.")
	}
	defer a.social.mu.Unlock()
	scope := "social-" + q.Destination + "-" + p.ID
	if err = a.load(scope, &result.Account); err != nil {
		return result, errSocialStore
	}
	prior := a.social.review
	a.social.review = socialReview{}
	switch q.Action {
	case "disconnect", "connect":
		return a.socialConnect(ctx, q, scope, result.Account)
	case "status", "prepare":
	case "stage", "publish":
		if q.Ticket == "" || prior.Ticket != q.Ticket || prior.Action != q.Action || prior.Scope != scope || prior.ItemID != q.ItemID || prior.Account != result.Account || time.Now().After(prior.Until) ||
			(q.Action == "stage" && q.Confirm != "UPLOAD") || (q.Action == "publish" && q.Confirm != "PUBLISH") {
			return result, errSocialReview
		}
	default:
		return result, errSocialReview
	}
	x, err := a.socialDraft(q)
	if err != nil {
		return result, err
	}
	result.Text = x.Plan.Drafts[q.Destination]
	if q.Destination == "instagram" {
		if _, err := a.mediaAssets(q.ProjectID, &x); err != nil || x.Kind != "video" || x.Digest == "" {
			result.Status = "needs-video"
			return result, nil
		}
		result.Digest = x.Digest
		result.Video = a.mediaURL(q.ProjectID, x.ID)
	}
	account := result.Account
	if account.ID == "" {
		if q.Action != "status" {
			return result, errSocialReview
		}
		result.Status = "disabled"
		return result, nil
	}
	sum := sha256.Sum256([]byte(strings.Join([]string{q.Destination, account.ID, result.Text, result.Digest}, "\x00")))
	key := "social-delivery-" + hex.EncodeToString(sum[:])
	var record socialDelivery
	if err = a.load(key, &record); err != nil {
		return result, errSocialStore
	}
	_, e := os.Lstat(filepath.Join(a.dir, key+".attempt"))
	switch {
	case record.Post != "":
		result.Status, result.Post = "published", record.Post
		return result, nil
	case e == nil:
		result.Status = "uncertain"
		return result, nil
	case !os.IsNotExist(e):
		return result, errSocialStore
	}
	result.Status = "connected"
	if record.Container != "" {
		result.Status = "processing"
	}
	if q.Action == "status" {
		return result, nil
	}

	action := "publish"
	if q.Destination == "instagram" && record.Container == "" {
		action = "stage"
	}
	if q.Action != "prepare" && (action != q.Action || prior.Digest != key || prior.Container != record.Container) {
		return result, errSocialReview
	}
	var video []byte
	if q.Destination == "instagram" {
		video, err = a.verifyReel(ctx, p.ID, x, q.Action == "stage")
		if err != nil {
			return result, err
		}
	}
	token, err := a.getSecret(socialKey(scope, account))
	if err != nil {
		return result, err
	}
	api := socialAPI{transport: a.social.transport, token: token}
	remote, err := api.account(ctx, q.Destination)
	if err != nil {
		return result, err
	}
	if remote != account {
		return result, errSocialAccount
	}
	if q.Destination == "instagram" && record.Container != "" {
		seal := socialSeal(token, key, account.Page, record.Container)
		if !hmac.Equal([]byte(seal), []byte(record.Seal)) {
			// A rotated token or changed record needs an entirely new stage.
			if err = a.save(key, socialDelivery{}); err != nil {
				return result, errSocialStore
			}
			result.Status = "unverified"
			return result, nil
		}
		result.Status, err = api.processing(ctx, record.Container)
		if err != nil {
			return result, err
		}
		switch result.Status {
		case "failed":
			if err = a.save(key, socialDelivery{}); err != nil {
				return result, errSocialStore
			}
			return result, nil
		case "uncertain":
			if err = a.beginSocialDelivery(key); err != nil {
				return result, err
			}
			return result, nil
		case "ready":
		default:
			return result, nil
		}
	}
	if q.Action == "prepare" {
		result.Action, result.Ticket = action, uid()+uid()
		a.social.review = socialReview{Scope: scope, ItemID: q.ItemID, Action: action, Digest: key, Container: record.Container, Account: account, Ticket: result.Ticket, Until: time.Now().Add(5 * time.Minute)}
		return result, nil
	}
	if time.Now().After(prior.Until) || ctx.Err() != nil {
		return result, errSocialReview
	}
	if action == "stage" {
		record.Container, err = api.upload(ctx, account.ID, result.Text, video)
		if err != nil {
			return result, errors.New("Meta did not confirm staging. The file may have reached Meta. No publish request was sent.")
		}
		record.Seal = socialSeal(token, key, account.Page, record.Container)
		if err = a.save(key, record); err != nil {
			return result, errSocialStore
		}
		result.Status = "processing"
		return result, nil
	}
	if err = a.beginSocialDelivery(key); err != nil {
		return result, err
	}
	receipt, err := api.publish(ctx, q.Destination, account.ID, result.Text, record.Container)
	result.Status = "uncertain"
	if err == nil {
		record.Post = receipt
		if a.save(key, record) == nil {
			result.Post, result.Status = receipt, "published"
		}
	}
	return result, nil
}

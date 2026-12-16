package main

import (
	"context"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func mediaVersion(t *testing.T, a *App, p Project, id string) mediaItem {
	t.Helper()
	state, err := a.mediaData(p)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range state.Items {
		if v.ID == id {
			return v
		}
	}
	t.Fatal("version missing")
	return mediaItem{}
}

func TestMediaHandoffApprovalAndHistory(t *testing.T) {
	a, x, _ := exportFixture(t)
	p, _ := a.project("first")
	ctx := t.Context()
	q := mediaAction{Action: "prepare-handoff", ProjectID: p.ID, ItemID: x.ID, Destination: "youtube"}
	run := func(expect bool) {
		t.Helper()
		err := a.changeHandoff(ctx, p, q)
		if (err == nil) != expect {
			t.Fatalf("action %s unexpected result %v", q.Action, err)
		}
	}
	run(false)
	q.Channel = "My channel"
	run(true)
	h := mediaVersion(t, a, p, x.ID).Handoffs[0]
	if h.Visibility != "Unlisted" || h.ItemID != x.ID || h.Title != x.Title || h.Digest != x.Digest {
		t.Fatalf("wrong package %+v", h)
	}
	q.Destination = "instagram"
	run(true)
	if mediaVersion(t, a, p, x.ID).Handoffs[0].Visibility != "Draft" {
		t.Fatal("expected draft")
	}
	q.Destination = "linkedin"
	run(true)
	if mediaVersion(t, a, p, x.ID).Handoffs[0].Visibility != "Draft" {
		t.Fatal("expected draft")
	}
	q.Visibility = "Unlisted"
	run(false)
	q.Destination = "youtube"
	q.Visibility = "Public"
	q.ConfirmPublic = true
	run(true)
	h = mediaVersion(t, a, p, x.ID).Handoffs[0]
	if h.PublicConfirmedAt != nil {
		t.Fatal("public intent confirmed in same action")
	}
	q.HandoffID = h.ID
	q.ConfirmPublic = false
	q.Action = "check-handoff"
	run(false)
	q.Action = "record-handoff"
	q.ResultURL = "https://youtu.be/demo"
	run(false)
	q.Action = "confirm-handoff"
	run(false)
	q.ConfirmPublic = true
	q.ItemID = "different"
	run(false)
	q.ItemID = x.ID
	q.HandoffID = "stale"
	run(false)
	q.HandoffID = h.ID
	run(true)
	run(false)
	q.Action = "check-handoff"
	run(true)
	q.Action = "record-handoff"
	for _, url := range []string{"http://youtu.be/demo", "https://youtu.be.example.com/demo", "https://www.instagram.com/p/demo", "https://user:pass@youtu.be/demo", "https://youtube.com/watch", "javascript:alert(1)"} {
		q.ResultURL = url
		run(false)
	}
	q.ResultURL = "https://www.youtube.com/watch?v=demo&access_token=secret#ignored"
	run(true)
	run(false)
	h = mediaVersion(t, a, p, x.ID).Handoffs[0]
	if h.PublicConfirmedAt == nil || h.ResultURL != "https://www.youtube.com/watch?v=demo" || h.RecordedAt == nil {
		t.Fatalf("missing confirmation or link %+v", h)
	}
	if err := a.updatePackage(p.ID, mediaAction{ItemID: x.ID, Title: "Revised"}); err != nil {
		t.Fatal(err)
	}
	current := mediaVersion(t, a, p, x.ID).Handoffs[0]
	if current.Changed == "" || current.Title != x.Title || current.ResultURL != h.ResultURL {
		t.Fatal("metadata change did not preserve and invalidate the handoff")
	}
	q.Action = "check-handoff"
	run(false)
	q.Action = "prepare-handoff"
	q.Channel = "New channel"
	run(true)
	current = mediaVersion(t, a, p, x.ID).Handoffs[0]
	if current.PublicConfirmedAt != nil || current.ResultURL != "" || current.Channel != "New channel" || current.Title != "Revised" {
		t.Fatal("old confirmation copied")
	}
	q.Action = "confirm-handoff"
	run(false)
	q.HandoffID = current.ID
	run(true)
	if err := os.WriteFile(x.Path, []byte("substituted file"), 0600); err != nil {
		t.Fatal(err)
	}
	q.Action = "check-handoff"
	run(false)
	if mediaVersion(t, a, p, x.ID).Handoffs[0].Changed == "" {
		t.Fatal("stale file did not invalidate handoff")
	}
}

func waitMediaDone(t *testing.T, a *App, p Project) mediaItem {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); a.mediaActive(p.ID) && time.Now().Before(end); {
		time.Sleep(10 * time.Millisecond)
	}
	state, err := a.mediaData(p)
	if err != nil || len(state.Items) == 0 || state.Items[0].Status != "complete" {
		t.Fatalf("creative task failed %+v %v", state, err)
	}
	return state.Items[0]
}
func TestCreativeProjectLearning(t *testing.T) {
	var requests atomic.Int32
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		if strings.Contains(prompt, "My private account") || strings.Contains(prompt, "youtu.be/hidden") {
			t.Error("handoff data entered plan")
		}
		switch requests.Add(1) {
		case 1:
			mockModelText(w, `{"answer":"Saved","kind":"text","memory":"Use muted greens"}`)
		case 2:
			if !strings.Contains(prompt, "Project note: Use muted greens") {
				t.Error("project decision not remembered")
			}
			mockModelText(w, `{"answer":"Continued","kind":"text"}`)
		case 3:
			if strings.Contains(prompt, "Use muted greens") || strings.Contains(prompt, "include a memory string") {
				t.Error("memory used with learning disabled")
			}
			mockModelText(w, `{"answer":"New brief","kind":"text","memory":"Unwanted decision"}`)
		}
	})
	p := Project{ID: "test", Kind: "creative"}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	makeBrief := func() mediaItem {
		if err := a.submitMedia(p, mediaAction{Prompt: "Make a brief", Kind: "text"}); err != nil {
			t.Fatal(err)
		}
		return waitMediaDone(t, a, p)
	}
	x := makeBrief()
	if x.Plan.Memory != "" {
		t.Fatal("memory is duplicated in version history")
	}
	q := mediaAction{Action: "prepare-handoff", ItemID: x.ID, ProjectID: p.ID, Destination: "youtube", Channel: "My private account"}
	if err := a.changeHandoff(context.Background(), p, q); err != nil {
		t.Fatal(err)
	}
	q.HandoffID = mediaVersion(t, a, p, x.ID).Handoffs[0].ID
	q.Action = "record-handoff"
	q.ResultURL = "https://youtu.be/hidden"
	if err := a.changeHandoff(t.Context(), p, q); err != nil {
		t.Fatal(err)
	}
	makeBrief()
	p.NoMemory = true
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	x = makeBrief()
	var notes []note
	if err := a.load("memory-"+p.ID, &notes); err != nil {
		t.Fatal(err)
	}
	if len(notes) != 1 || !notes[0].Learned || notes[0].Text != "Use muted greens" || x.Plan.Memory != "" {
		t.Fatalf("incorrect project memory %+v", notes)
	}
}

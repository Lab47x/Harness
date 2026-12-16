package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
)

func TestChannelEvidenceChoice(t *testing.T) {
	const channel = "UCaaaaaaaaaaaaaaaaaaaaaa"
	var calls int
	failed := func(context.Context, string) ([]channelSample, error) { calls++; return nil, errors.New("HTTP 503") }
	ok := func(context.Context, string) ([]channelSample, error) {
		calls++
		return []channelSample{{Title: "Fresh"}}, nil
	}
	w := creativeWorkflow{Channel: channel}
	if _, _, err := w.evidence(t.Context(), failed); err == nil || !strings.Contains(err.Error(), "503") {
		t.Fatal("continued despite missing feed", err)
	}
	w.ChannelNotes = "Garden report - July, Field notes - August"
	w.NotesDate = "2026-12-16"
	if samples, notes, err := w.evidence(t.Context(), ok); err != nil || len(samples) != 1 || notes != "" {
		t.Fatal("ignored live material", err)
	}
	if samples, notes, err := w.evidence(t.Context(), failed); err != nil || len(samples) > 0 || notes != w.ChannelNotes {
		t.Fatal("missing approved notes", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, _, err := w.evidence(ctx, failed); !errors.Is(err, context.Canceled) {
		t.Fatal("ignored cancellation")
	}
	count := calls
	w.NotesOnly = true
	if _, notes, err := w.evidence(t.Context(), ok); err != nil || notes != w.ChannelNotes || calls != count {
		t.Fatal("notes-only fetched an external feed")
	}
}

func TestChannelNotesPermissionAndSource(t *testing.T) {
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		prompt := readModelPrompt(r)
		if !strings.Contains(prompt, "Garden footage") || !strings.Contains(prompt, "unverified") {
			t.Error("missing source attribution")
		}
		mockModelText(w, "Original angle")
	})
	p := Project{ID: "test", Kind: "creative"}
	w := creativeWorkflow{Name: "Study", Prompt: "Summarise", Kind: "text", NotesOnly: true}
	save := func() error { return a.changeWorkflow(p, mediaAction{Workflow: &w}) }
	if save() == nil {
		t.Fatal("empty notes")
	}
	w.ChannelNotes = strings.Repeat("X", 6001)
	if save() == nil {
		t.Fatal("oversized notes")
	}
	w.ChannelNotes = "Garden footage"
	w.NotesOnly = false
	if save() == nil {
		t.Fatal("fallback missing channel")
	}
	w.NotesOnly = true
	w.NotesDate = "2000-01-01"
	if err := save(); err != nil {
		t.Fatal(err)
	}
	var all []creativeWorkflow
	if a.load("workflows-test", &all) != nil || len(all) != 1 || all[0].NotesDate == "" || all[0].NotesDate == w.NotesDate {
		t.Fatal("server timestamp missing")
	}
	var x mediaItem
	if err := a.researchBrief(t.Context(), p, all[0], &x, nil); err != nil || !strings.Contains(x.Research, "Original angle") || !strings.Contains(x.Research, all[0].NotesDate) || len(x.Evidence) != 0 {
		t.Fatal("saved material was represented as current uploads", err, x.Research)
	}
}

package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"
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

func TestChannelNotesCopyDate(t *testing.T) {
	a := &App{dir: t.TempDir()}
	p := Project{ID: "test", Kind: "creative"}
	w := creativeWorkflow{Name: "Study", Prompt: "Summarise", Kind: "text", NotesOnly: true, ChannelNotes: "Garden footage", NotesDate: "1999-01-01"}
	save := func() []creativeWorkflow {
		t.Helper()
		if err := a.changeWorkflow(p, mediaAction{Workflow: &w}); err != nil {
			t.Fatal(err)
		}
		var all []creativeWorkflow
		if err := a.load("workflows-"+p.ID, &all); err != nil {
			t.Fatal(err)
		}
		return all
	}
	original := save()
	original[0].NotesDate = "2001-02-03"
	if err := a.save("workflows-"+p.ID, original); err != nil {
		t.Fatal(err)
	}
	w.Prompt = "Change the opening"
	duplicates := save()
	if got := duplicates[0].NotesDate; got != "2001-02-03" {
		t.Fatalf("copy date = %q, want original date", got)
	}
	duplicates[0].NotesDate = "2002-01-01"
	if err := a.save("workflows-"+p.ID, duplicates); err != nil {
		t.Fatal(err)
	}
	if got := save()[0].NotesDate; got != "2001-02-03" {
		t.Fatalf("copy date = %q, want earliest date", got)
	}
	checkFresh := func() {
		t.Helper()
		before := time.Now().UTC().Format(time.DateOnly)
		if got := save()[0].NotesDate; got != before && got != time.Now().UTC().Format(time.DateOnly) {
			t.Fatalf("new notes date = %q, want today", got)
		}
	}
	p.ID = "other"
	checkFresh()
	p.ID = "test"
	w.ChannelNotes = "Updated garden footage"
	checkFresh()
}

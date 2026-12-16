package main

import (
	"errors"
	"slices"
	"strings"
	"time"
)

// A template stores user-authored instructions and the scope of research.
// Permission to upload never lives in a reusable template.
type creativeWorkflow struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Prompt       string   `json:"prompt"`
	Kind         string   `json:"kind"`
	Channel      string   `json:"channel,omitempty"`
	SourceIDs    []string `json:"sourceIds,omitempty"`
	Cover        bool     `json:"cover,omitempty"`
	Destinations []string `json:"destinations,omitempty"`
	ChannelNotes string   `json:"channelNotes,omitempty"`
	NotesOnly    bool     `json:"notesOnly,omitempty"`
	NotesDate    string   `json:"notesDate,omitempty"`
}

func (a *App) workflowFor(p Project, id string) (creativeWorkflow, error) {
	var all []creativeWorkflow
	if p.Kind == "creative" && id != "" {
		if err := a.load("workflows-"+p.ID, &all); err != nil {
			return creativeWorkflow{}, err
		}
		for _, w := range all {
			if w.ID == id {
				return w, nil
			}
		}
	}
	return creativeWorkflow{}, errors.New("workflow unavailable in this project")
}

func (a *App) changeWorkflow(p Project, q mediaAction) error {
	a.state.Lock()
	defer a.state.Unlock()
	key := "workflows-" + p.ID
	all := []creativeWorkflow{}
	if err := a.load(key, &all); err != nil {
		return err
	}
	if q.Action == "delete-workflow" {
		i := slices.IndexFunc(all, func(w creativeWorkflow) bool { return w.ID == q.WorkflowID })
		if i < 0 {
			return errors.New("workflow no longer exists")
		}
		var schedules []schedule
		if err := a.load("schedules", &schedules); err != nil {
			return err
		}
		for _, s := range schedules {
			if s.ProjectID == p.ID && s.WorkflowID == q.WorkflowID {
				return errors.New("remove linked schedules before deleting this workflow")
			}
		}
		return a.save(key, slices.Delete(all, i, i+1))
	}
	if q.Workflow == nil || len(all) >= 100 {
		return errors.New("choose a workflow, with up to 100 per project")
	}
	w := *q.Workflow
	w.ID = uid()
	w.Name = strings.TrimSpace(w.Name)
	w.Prompt = strings.TrimSpace(w.Prompt)
	w.Channel = strings.TrimSpace(w.Channel)
	w.ChannelNotes = strings.TrimSpace(w.ChannelNotes)
	w.NotesDate = ""
	if w.NotesOnly && (w.ChannelNotes == "" || w.Channel != "") {
		return errors.New("enter channel notes without a feed for notes-only research")
	}
	if w.ChannelNotes != "" {
		if !w.NotesOnly && w.Channel == "" {
			return errors.New("choose a channel for fallback research")
		}
		if len([]rune(w.ChannelNotes)) > 6000 || modelRedact(w.ChannelNotes) != w.ChannelNotes {
			return errors.New("use up to 6000 characters of public research without credentials")
		}
		// Duplicating a workflow does not make its research more recent.
		for _, prior := range all {
			if prior.ChannelNotes != w.ChannelNotes || prior.NotesDate == "" {
				continue
			}
			if w.NotesDate == "" || prior.NotesDate < w.NotesDate {
				w.NotesDate = prior.NotesDate
			}
		}
		if w.NotesDate == "" {
			w.NotesDate = time.Now().UTC().Format(time.DateOnly)
		}
	}
	if w.Name == "" || len(w.Name) > 150 || w.Prompt == "" || len(w.Prompt) > 16000 || modelRedact(w.Name+"\n"+w.Prompt) != w.Name+"\n"+w.Prompt {
		return errors.New("supply a short workflow name and instructions without credentials")
	}
	if w.Kind != "video" && w.Kind != "text" || w.Cover && w.Kind != "video" || w.Channel != "" && !studioChannelID.MatchString(w.Channel) {
		return errors.New("choose a video or brief and a valid public channel ID")
	}
	if len(w.Destinations) > 2 {
		return errors.New("choose Instagram or LinkedIn drafts")
	}
	for i, d := range w.Destinations {
		if (d != "instagram" && d != "linkedin") || slices.Contains(w.Destinations[:i], d) {
			return errors.New("unsupported or duplicate draft destination")
		}
	}
	if len(w.SourceIDs) > 0 {
		src := a.mediaSources(p)
		if len(w.SourceIDs) > len(src) {
			return errors.New("refresh the selected sources")
		}
		for _, id := range w.SourceIDs {
			if !slices.ContainsFunc(src, func(s mediaSource) bool { return s.ID == id }) {
				return errors.New("selected source changed")
			}
		}
	}
	return a.save(key, append([]creativeWorkflow{w}, all...))
}

func (a *App) runWorkflow(p Project, q mediaAction) error {
	w, err := a.workflowFor(p, q.WorkflowID)
	if err != nil {
		return err
	}
	return a.submitMedia(p, mediaAction{ProjectID: p.ID, Prompt: w.Prompt, Kind: w.Kind, Fresh: true, SourceIDs: w.SourceIDs, scheduled: q.scheduled, Workflow: &w, StudioGrant: q.StudioGrant, YouTube: q.YouTube})
}

func prepareWorkflowPlan(w *creativeWorkflow, plan *mediaPlan) error {
	drafts := plan.Drafts
	plan.Drafts = nil
	if w == nil || !w.Cover {
		plan.CoverText = ""
		plan.CoverAt = 0
	}
	if w == nil {
		return nil
	}
	if w.Cover {
		plan.CoverText = strings.Join(strings.Fields(plan.CoverText), " ")
		if len([]rune(plan.CoverText)) > 36 || plan.CoverText == "" || strings.Contains(plan.CoverText, "[redacted]") || plan.CoverAt < 0 {
			return errors.New("request a short thumbnail headline and a valid timestamp")
		}
	}
	if len(w.Destinations) > 0 {
		plan.Drafts = map[string]string{}
	}
	for _, d := range w.Destinations {
		text := strings.TrimSpace(drafts[d])
		limit := 3000
		if d == "instagram" {
			limit = 2200
		}
		if text == "" || len([]rune(text)) > limit || strings.Contains(text, "[redacted]") || modelRedact(text) != text {
			return errors.New("missing or unsafe " + d + " draft. Request a shorter post without confidential text")
		}
		plan.Drafts[d] = text
	}
	return nil
}

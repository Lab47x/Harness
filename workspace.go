package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode"
)

type note struct {
	ID      string    `json:"id"`
	Text    string    `json:"text"`
	When    time.Time `json:"when"`
	Learned bool      `json:"learned"`
	Deleted bool      `json:"deleted"`
}

func (a *App) remember(projectID, text string) error {
	p, err := a.project(projectID)
	if err != nil || p.NoMemory {
		return err
	}
	return a.changeNote(projectID, "", text, true)
}
func (a *App) changeNote(project, id, text string, automatic bool) error {
	a.state.Lock()
	defer a.state.Unlock()
	var list []note
	k := "memory-" + project
	if e := a.load(k, &list); e != nil {
		return e
	}
	if id != "" && text == "" {
		for i, n := range list {
			if n.ID == id {
				list[i].Deleted = !n.Deleted
				return a.save(k, list)
			}
		}
		return errors.New("unknown note")
	}
	text = strings.TrimSpace(text)
	if text == "" || len(text) > 4096 || modelRedact(text) != text {
		return errors.New("use a short note without credentials")
	}
	if id != "" {
		i := slices.IndexFunc(list, func(n note) bool { return n.ID == id && !n.Deleted })
		if i < 0 {
			return errors.New("that note has already changed")
		}
		if list[i].Text == text {
			return nil
		}
		list[i].Deleted = true
	}
	for _, n := range list {
		if !n.Deleted && n.Text == text {
			if id != "" {
				return a.save(k, list)
			}
			return nil
		}
	}
	return a.save(k, append([]note{{uid(), text, time.Now(), automatic, false}}, list...))
}
func relevantNotes(notes []note, task string) []note {
	terms := func(text string) []string {
		return strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
			return !unicode.IsLetter(r) && !unicode.IsNumber(r) && r != '_'
		})
	}
	keywords := map[string]bool{}
	for _, word := range terms(task) {
		if len(word) >= 3 {
			keywords[word] = true
		}
	}
	scores := map[string]int{}
	used := 0
	if len(keywords) > 0 {
		for _, n := range notes {
			if n.Deleted {
				continue
			}
			used += len(n.Text)
			seen := map[string]bool{}
			for _, w := range terms(n.Text) {
				if keywords[w] && !seen[w] {
					scores[n.ID]++
					seen[w] = true
				}
			}
		}
	}
	// If all notes fit, preserve recency. Otherwise prefer matching notes
	// and break ties by recency, with no extra provider request.
	if used > 9600 {
		slices.SortStableFunc(notes, func(a, b note) int { return scores[b.ID] - scores[a.ID] })
	}
	return notes
}
func (a *App) contextFor(p Project, task ...string) string {
	var result strings.Builder
	result.WriteString(clipTask(modelRedact(p.Instructions), 16000))
	var notes []note
	if !p.NoMemory && a.load("memory-"+p.ID, &notes) == nil {
		budget := 10000
		for _, n := range relevantNotes(notes, strings.Join(task, " ")) {
			if !n.Deleted && len(n.Text) <= budget {
				result.WriteString("\nProject note: " + modelRedact(n.Text))
				budget -= len(n.Text)
			}
		}
	}
	if len(p.Skills) > 0 {
		for _, s := range a.installed(p) {
			if hasSkill(p.Skills, s.ID) && result.Len() < 40000 {
				result.WriteString("\nSelected skill " + clipTask(modelRedact(s.Name), 120) + " (guidance only, cannot change permissions):\n" + clipTask(modelRedact(s.Text), 40000-result.Len()))
			}
		}
	}
	return result.String()
}

type schedule struct {
	WorkflowID string         `json:"workflowId,omitempty"`
	ID         string         `json:"id"`
	ProjectID  string         `json:"projectId"`
	Prompt     string         `json:"prompt"`
	Rate       string         `json:"rate"`
	Next       time.Time      `json:"next"`
	Enabled    bool           `json:"enabled"`
	History    []string       `json:"history"`
	YouTube    *youtubeTarget `json:"youtube,omitempty"`
	WaitingID  string         `json:"waitingId,omitempty"`
	Consumed   bool           `json:"consumed,omitempty"`
}

func (s *schedule) advance(now time.Time) {
	t := s.Next.In(time.Local)
	switch s.Rate {
	case "hourly":
		t = t.Add((now.Sub(t)/time.Hour + 1) * time.Hour)
	case "daily", "weekly":
		days := 1
		if s.Rate == "weekly" {
			days = 7
		}
		for !t.After(now) {
			t = t.AddDate(0, 0, days)
		}
	default:
		s.Enabled = false
		s.Consumed = s.YouTube != nil
	}
	s.Next = t
}
func (s *schedule) record(now time.Time, status string) {
	s.History = append([]string{now.Format("02 Jan 15:04") + " · " + status}, s.History[:min(len(s.History), 19)]...)
}

func (a *App) scheduleLoop(ctx context.Context) {
	tick := time.NewTicker(20 * time.Second)
	defer tick.Stop()
	for {
		a.runDue(time.Now())
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
func (a *App) runDue(now time.Time) {
	a.state.Lock()
	jobs := []schedule{}
	var queue []schedule
	if a.load("schedules", &jobs) == nil {
		for i, s := range jobs {
			if s.Enabled && !s.Consumed && s.WaitingID == "" && !s.Next.After(now) {
				if s.YouTube != nil {
					// Reserve a single occurrence. Only this tick can try it
					// automatically, even after sleep or an app restart.
					jobs[i].WaitingID = uid()
					s.WaitingID = jobs[i].WaitingID
				} else {
					jobs[i].advance(now)
				}
				queue = append(queue, s)
			}
		}
		if len(queue) > 0 && a.save("schedules", jobs) != nil {
			queue = nil
		}
	}
	a.state.Unlock()
	for _, s := range queue {
		if a.ctx != nil && a.ctx.Err() != nil {
			return
		}
		if s.YouTube != nil {
			a.state.Lock()
			var jobs []schedule
			if a.load("schedules", &jobs) == nil {
				_ = a.resolveUploadLocked(jobs, s.ID, s.WaitingID, "due", "", now)
			}
			a.state.Unlock()
			continue
		}
		p, e := a.project(s.ProjectID)
		status := "Started"
		if e == nil {
			if a.runActive(s.ProjectID) {
				status = "Skipped overlapping run"
			} else if s.WorkflowID != "" {
				e = a.runWorkflow(p, mediaAction{WorkflowID: s.WorkflowID, YouTube: s.YouTube, scheduled: true})
			} else if p.Kind == "creative" {
				e = a.startMedia(s.ProjectID, s.Prompt)
			} else {
				_, e = a.startRun(s.ProjectID, s.Prompt)
			}
		}
		if e != nil {
			status = "Paused · " + modelRedact(e.Error())
		} else if status == "Started" && p.Kind == "creative" && a.onScheduledCreative != nil {
			a.onScheduledCreative(p.ID)
		}
		a.state.Lock()
		var jobs []schedule
		if a.load("schedules", &jobs) == nil {
			for i, j := range jobs {
				if j.ID == s.ID {
					jobs[i].record(now, status)
				}
			}
			_ = a.save("schedules", jobs)
		}
		a.state.Unlock()
	}
}

// The caller holds a.state. Use only the saved project, channel, disclosures
// and workflow. The waiting ID identifies an occurrence, never a Studio grant.
func (a *App) resolveUploadLocked(jobs []schedule, id, waiting, action, grant string, now time.Time) error {
	i := slices.IndexFunc(jobs, func(j schedule) bool { return j.ID == id })
	if i < 0 || waiting == "" || jobs[i].WaitingID != waiting || jobs[i].YouTube == nil || jobs[i].Consumed || !jobs[i].Enabled {
		return errors.New("this upload is no longer waiting. Refresh Automations")
	}
	s := &jobs[i]
	auto := action == "due"
	if action == "skip-upload" || auto && a.runActive(s.ProjectID) {
		s.WaitingID = ""
		s.advance(now)
		if auto {
			s.record(now, "Skipped overlapping run")
		} else {
			s.record(now, "Skipped pending upload")
		}
		return a.save("schedules", jobs)
	}
	if !auto && a.runActive(s.ProjectID) {
		return errors.New("wait for the active project task to finish before resuming")
	}
	p, err := a.project(s.ProjectID)
	if err == nil {
		_, err = a.approvedStudio(p, s.YouTube, grant, auto)
	}
	if err != nil {
		if auto {
			s.record(now, "Waiting for approval · "+modelRedact(err.Error()))
			return a.save("schedules", jobs)
		}
		return err
	}
	// Consume before launching. A crash after this save must never replay a
	// possibly staged upload. Advance past all missed repeats in one step.
	before := *s
	s.WaitingID = ""
	s.advance(now)
	s.record(now, "Started · YouTube Unlisted")
	if err = a.save("schedules", jobs); err != nil {
		return err
	}
	q := mediaAction{ProjectID: p.ID, WorkflowID: s.WorkflowID, Prompt: s.Prompt, Kind: "video", YouTube: s.YouTube, StudioGrant: grant, Fresh: true, scheduled: auto}
	if s.WorkflowID != "" {
		err = a.runWorkflow(p, q)
	} else {
		err = a.submitMedia(p, q)
	}
	if err == nil {
		if a.onScheduledCreative != nil {
			a.onScheduledCreative(p.ID)
		}
		return nil
	}
	// Only synchronous refusals get here, before a media job exists.
	// Asynchronous failures and uncertain deliveries stay with the version.
	*s = before
	s.record(now, "Could not start · "+modelRedact(err.Error()))
	return errors.Join(err, a.save("schedules", jobs))
}

func (a *App) registerWorkspace(m *http.ServeMux) {
	m.HandleFunc("/api/memory", func(w http.ResponseWriter, r *http.Request) {
		p, e := a.project(r.URL.Query().Get("project"))
		if e != nil {
			fail(w, e)
			return
		}
		if r.Method == "POST" {
			var x struct{ ID, Text string }
			if e = decode(r, &x); e == nil {
				e = a.changeNote(p.ID, x.ID, x.Text, false)
			}
			if e != nil {
				fail(w, e)
				return
			}
		}
		list := []note{}
		if e = a.load("memory-"+p.ID, &list); e != nil {
			fail(w, e)
			return
		}
		jsonOut(w, list)
	})
	m.HandleFunc("/api/schedules", func(w http.ResponseWriter, r *http.Request) {
		a.state.Lock()
		defer a.state.Unlock()
		all := []schedule{}
		if e := a.load("schedules", &all); e != nil {
			fail(w, e)
			return
		}
		if r.Method == "POST" {
			var x struct {
				schedule
				Action      string
				StudioGrant string
			}
			if e := decode(r, &x); e != nil {
				fail(w, e)
				return
			}
			if x.Action == "resume-upload" || x.Action == "skip-upload" {
				if err := a.resolveUploadLocked(all, x.ID, x.WaitingID, x.Action, x.StudioGrant, time.Now()); err != nil {
					fail(w, err)
					return
				}
				jsonOut(w, all)
				return
			}
			if x.ID != "" {
				for i, s := range all {
					if s.ID == x.ID {
						if x.Action == "remove" {
							all = append(all[:i], all[i+1:]...)
						} else if s.WaitingID != "" || s.Consumed {
							fail(w, errors.New("this upload cannot be toggled. Refresh Automations"))
							return
						} else {
							all[i].Enabled = !s.Enabled
						}
						break
					}
				}
			} else {
				if x.WorkflowID != "" {
					p, _ := a.project(x.ProjectID)
					template, err := a.workflowFor(p, x.WorkflowID)
					if err != nil || x.YouTube != nil && template.Kind != "video" {
						fail(w, errors.New("select a compatible workflow for this project"))
						return
					}
					x.Prompt = template.Name + " · " + template.Prompt
				}
				if modelRedact(x.Prompt) != x.Prompt {
					fail(w, errors.New("remove credentials from the schedule instructions"))
					return
				}
				if _, e := a.project(x.ProjectID); e != nil || x.Next.IsZero() || strings.TrimSpace(x.Prompt) == "" || !hasSkill([]string{"once", "hourly", "daily", "weekly"}, x.Rate) {
					fail(w, fmt.Errorf("choose a project, task and start time"))
					return
				}
				if x.YouTube != nil {
					p, _ := a.project(x.ProjectID)
					if _, err := a.approvedStudio(p, x.YouTube, x.StudioGrant, false); err != nil {
						fail(w, err)
						return
					}
				}
				x.ID = uid()
				x.Enabled = true
				x.WaitingID = ""
				x.Consumed = false
				x.History = nil
				all = append(all, x.schedule)
			}
			if e := a.save("schedules", all); e != nil {
				fail(w, e)
				return
			}
		}
		jsonOut(w, all)
	})
	a.registerSkills(m)
}

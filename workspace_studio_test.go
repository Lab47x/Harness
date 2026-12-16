package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func scheduleRequest(t *testing.T, a *App, input any, code int) schedule {
	t.Helper()
	mux := http.NewServeMux()
	a.registerWorkspace(mux)
	result := httptest.NewRecorder()
	mux.ServeHTTP(result, httptest.NewRequest(http.MethodPost, "/api/schedules", strings.NewReader(modelData(input))))
	if result.Code != code {
		t.Fatalf("schedule response %d, want %d: %s", result.Code, code, result.Body)
	}
	if code != http.StatusOK {
		return schedule{}
	}
	var schedules []schedule
	if err := json.Unmarshal(result.Body.Bytes(), &schedules); err != nil || len(schedules) != 1 {
		t.Fatalf("unexpected response %s", result.Body)
	}
	return schedules[0]
}

func scheduledJob(t *testing.T, a *App) schedule {
	t.Helper()
	var jobs []schedule
	if err := a.load("schedules", &jobs); err != nil || len(jobs) != 1 {
		t.Fatalf("schedules %v, %v", jobs, err)
	}
	return jobs[0]
}

func uploadSchedule(t *testing.T, f *studioPeer, rate, flow string) schedule {
	t.Helper()
	next := time.Now().Add(-48 * time.Hour)
	grant := f.grantID()
	job := scheduleRequest(t, f.a, map[string]any{
		"projectId": f.p.ID, "prompt": "Render the video.", "rate": rate, "workflowId": flow,
		"next": next, "youtube": f.target, "studioGrant": grant, "waitingId": "not-a-real-occurrence", "consumed": true,
	}, 200)
	if job.WaitingID != "" || job.Consumed || job.ID == "" || !job.Next.Equal(next) || !job.Enabled || job.YouTube.Channel != testChannel {
		t.Fatal(job)
	}
	b, err := os.ReadFile(filepath.Join(f.a.dir, "schedules.json"))
	if err != nil || strings.Contains(string(b), grant) || strings.Contains(string(b), testGrant) {
		t.Fatal("Studio grant persisted")
	}
	return job
}

func TestStudioScheduleWaitResume(t *testing.T) {
	var calls atomic.Int32
	a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		prompt := readModelPrompt(r)
		if !strings.Contains(prompt, "workflow instructions") || strings.Contains(prompt, testChannel) || strings.Contains(prompt, testGrant) {
			t.Error("wrong workflow or leaked destination")
		}
		// Stop here so this test also runs without FFmpeg.
		mockModelText(w, "invalid plan")
	})
	p := Project{ID: "test", Kind: "creative", Name: "Synthetic studio"}
	if err := a.save("projects", []Project{p}); err != nil {
		t.Fatal(err)
	}
	flow := creativeWorkflow{ID: "flow", Name: "Show", Prompt: "workflow instructions", Kind: "video"}
	if err := a.save("workflows-"+p.ID, []creativeWorkflow{flow}); err != nil {
		t.Fatal(err)
	}
	old := pairStudio(t, a, p)
	initial := uploadSchedule(t, old, "once", flow.ID)
	// Restarting loses all tab permissions but retains the approved schedule.
	a = &App{dir: a.dir, ctx: t.Context()}
	a.runDue(time.Now())
	pending := scheduledJob(t, a)
	if pending.WaitingID == "" || !pending.Enabled || !pending.Next.Equal(initial.Next) || len(pending.History) != 1 || !strings.Contains(pending.History[0], "Waiting for approval") {
		t.Fatal(pending)
	}
	a = &App{dir: a.dir, ctx: t.Context()}
	f := pairStudio(t, a, p)
	a.runDue(time.Now())
	if got := scheduledJob(t, a); got.WaitingID != pending.WaitingID || len(got.History) != 1 || calls.Load() != 0 {
		t.Fatal("dispatched after restart or reauthorisation", got)
	}
	req := map[string]any{"id": pending.ID, "action": "resume-upload", "waitingId": pending.WaitingID, "studioGrant": old.grantID()}
	scheduleRequest(t, a, req, 400)
	req["studioGrant"], req["waitingId"] = f.grantID(), "stale"
	scheduleRequest(t, a, req, 400)
	req["waitingId"] = pending.WaitingID
	scheduleRequest(t, a, map[string]string{"id": pending.ID, "action": "toggle"}, 400)
	tab := a.authorizedTab(p.ID)
	tab.mu.Lock()
	tab.studio.channel = "UC" + strings.Repeat("b", 22)
	tab.mu.Unlock()
	scheduleRequest(t, a, req, 400)
	f.allow()
	req["studioGrant"] = f.grantID()
	a.engine.active = map[string]*runJob{p.ID: {}}
	scheduleRequest(t, a, req, 400)
	a.engine.active = nil
	if calls.Load() != 0 || scheduledJob(t, a).WaitingID != pending.WaitingID {
		t.Fatal("stale approval started or discarded the job")
	}
	// Client fields must not change the stored channel, prompt, or workflow.
	req["youtube"] = map[string]any{"channel": "UC" + strings.Repeat("c", 22)}
	req["workflowId"] = "other"
	result := scheduleRequest(t, a, req, 200)
	scheduleRequest(t, a, req, 400)
	scheduleRequest(t, a, map[string]string{"id": pending.ID, "action": "toggle"}, 400)
	f.idle()
	if !result.Consumed || result.Enabled || result.WaitingID != "" || result.YouTube.Channel != testChannel || len(result.History) != 2 {
		t.Fatal(result)
	}
	a.runDue(time.Now().AddDate(0, 0, 10))
	state, err := a.mediaData(p)
	if err != nil || calls.Load() != 1 || len(state.Items) != 1 || state.Items[0].WorkflowID != flow.ID || state.Items[0].YouTube.Channel != testChannel {
		t.Fatal("wrong dispatch or replay", err, state.Items)
	}
}

func TestStudioScheduleSkipAndCoalesce(t *testing.T) {
	f, _ := testStudioVersion(t)
	job := uploadSchedule(t, f, "hourly", "")
	a := &App{dir: f.a.dir, ctx: t.Context()}
	a.runDue(time.Now())
	pending := scheduledJob(t, a)
	a.runDue(time.Now().Add(48 * time.Hour))
	if got := scheduledJob(t, a); got.WaitingID == "" || got.WaitingID != pending.WaitingID || len(got.History) != 1 {
		t.Fatal(got)
	}
	skip := map[string]string{"id": job.ID, "waitingId": pending.WaitingID, "action": "skip-upload"}
	result := scheduleRequest(t, a, skip, 200)
	if !result.Enabled || result.WaitingID != "" || !result.Next.After(time.Now()) || result.Next.After(time.Now().Add(time.Hour)) {
		t.Fatal(result)
	}
	a.runDue(result.Next)
	if got := scheduledJob(t, a); got.WaitingID == "" || got.WaitingID == pending.WaitingID {
		t.Fatal(got)
	}
	scheduleRequest(t, a, skip, 400)
	if a.mediaActive(f.p.ID) {
		t.Fatal("skipping started media work")
	}
}

func TestStudioScheduledDelivery(t *testing.T) {
	for _, binary := range []string{"ffmpeg", "ffprobe"} {
		if _, err := exec.LookPath(binary); err != nil {
			t.Skip("FFmpeg and ffprobe required")
		}
	}
	for _, resume := range []bool{false, true} {
		name := "automatic"
		if resume {
			name = "resumed"
		}
		t.Run(name, func(t *testing.T) {
			folder := t.TempDir()
			cmd := exec.CommandContext(t.Context(), "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=blue:s=320x180:d=1", "-frames:v", "1", filepath.Join(folder, "test.png"))
			if b, err := cmd.CombinedOutput(); err != nil {
				t.Fatal(err, string(b))
			}
			var plan mediaPlan
			var calls atomic.Int32
			a, _ := engineFixture(t, "", func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				mockModelText(w, modelData(plan))
			})
			p := Project{ID: "test", Kind: "creative", Sources: []string{folder}}
			if err := a.save("projects", []Project{p}); err != nil {
				t.Fatal(err)
			}
			sources := a.mediaSources(p)
			if len(sources) != 1 {
				t.Fatal("missing synthetic still")
			}
			plan = mediaPlan{Kind: "video", Title: "Studio fixture", Description: "Synthetic motion", Tags: []string{"one", "two"}, Clips: []mediaClip{{Source: sources[0].ID, Duration: 1}}}
			f := pairStudio(t, a, p)
			job := uploadSchedule(t, f, "daily", "")
			var notices []string
			notify := func(id string) { notices = append(notices, id) }
			a.onScheduledCreative = notify
			if resume {
				a = &App{dir: a.dir, ctx: t.Context(), onScheduledCreative: notify}
				a.runDue(time.Now())
				if len(notices) != 0 {
					t.Fatal("waiting occurrence was reported as started")
				}
				pending := scheduledJob(t, a)
				f = pairStudio(t, a, p)
				scheduleRequest(t, a, map[string]string{"id": job.ID, "waitingId": pending.WaitingID, "action": "resume-upload", "studioGrant": f.grantID()}, 200)
			} else {
				a.runDue(time.Now())
			}
			if s := scheduledJob(t, a); s.WaitingID != "" || !s.Next.After(time.Now()) || !s.Enabled {
				t.Fatal(s)
			}
			got := f.process("render")
			a.runDue(time.Now())
			if len(notices) != 1 || notices[0] != p.ID {
				t.Fatal("incorrect creative start notification", notices)
			}
			if calls.Load() != 1 || got.YouTubeStatus != "saved" || got.YouTubeURL != "https://youtu.be/abcdefghijk" {
				t.Fatal("missing or duplicate delivery", got)
			}
		})
	}
}

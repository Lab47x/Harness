package main

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"image/jpeg"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const journeyName = "Browser journey"

//go:embed review_journey.cjs
var reviewJourneyRunner string

var reviewDockerImage = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_./:@-]{0,299}$`)

type reviewJourney struct {
	Page   string   `json:"page"`
	Steps  []string `json:"steps"`
	Record bool     `json:"record"`
}

func (j *reviewJourney) validate(image string) error {
	if !reviewDockerImage.MatchString(image) {
		return errors.New("choose a preinstalled Docker image with Node, Playwright and Chromium")
	}
	if !workPath(j.Page) || len(j.Page) > 200 || strings.HasPrefix(j.Page, ".") || strings.Contains(j.Page, "/.") || !strings.HasSuffix(j.Page, ".html") || redactReview(j.Page) != j.Page {
		return errors.New("choose a committed static HTML page relative to the repository root")
	}
	if len(j.Steps) == 0 || len(j.Steps) > 8 || !strings.HasPrefix(j.Steps[len(j.Steps)-1], "expect ") {
		return errors.New("enter one to eight steps ending in an expected visible text")
	}
	for _, step := range j.Steps {
		command, value, ok := strings.Cut(step, " ")
		if !ok || command != "click" && command != "expect" || strings.TrimSpace(value) == "" || len(step) > 200 || strings.ContainsAny(step, "\x00\r\n") || strings.Contains(step, ">>") || redactReview(step) != step {
			return errors.New("use click followed by a CSS selector or expect followed by exact visible text")
		}
	}
	return nil
}

type journeyReplay struct {
	Version string   `json:"version"`
	Head    string   `json:"head"`
	Frames  [][]byte `json:"frames"`
}

func runReviewJourney(ctx context.Context, r *review) (reviewCheck, *journeyReplay) {
	j := r.Rules.Journey
	if j == nil || j.validate(r.Rules.Image) != nil {
		return reviewCheck{Name: journeyName, State: "Incomplete", Evidence: "Check the static page, steps and approved image."}, nil
	}
	config, _ := json.Marshal(j)
	c, out := runReviewContainer(ctx, r, journeyName, 2300000,
		`mkdir /tmp/site && tar -C /tmp/site -xf - && exec node -e "$1" "$2"`, reviewJourneyRunner, string(config))
	if c.State != "Passed" {
		c.Evidence += "\nUse a local image with Playwright and Chromium available to user 65534."
		return c, nil
	}
	return j.result(r, out)
}

func (j *reviewJourney) result(r *review, out string) (reviewCheck, *journeyReplay) {
	c := reviewCheck{Name: journeyName, State: "Incomplete", Evidence: "Missing or invalid browser evidence."}
	var v struct {
		Opened    bool
		Passed    bool
		Completed int
		Frames    [][]byte
	}
	if json.Unmarshal([]byte(out), &v) != nil || v.Completed < 0 || v.Completed > len(j.Steps) || v.Passed != (v.Completed == len(j.Steps)) || !v.Opened && v.Completed != 0 {
		return c, nil
	}
	want := 0
	if j.Record && v.Opened {
		want = v.Completed + 1
	}
	if len(v.Frames) != want {
		return c, nil
	}
	var replay *journeyReplay
	if want > 0 {
		replay = &journeyReplay{Version: r.Version, Head: r.Head}
		for _, frame := range v.Frames {
			cfg, err := jpeg.DecodeConfig(bytes.NewReader(frame))
			if err != nil || len(frame) > 180000 || cfg.Width != 960 || cfg.Height != 540 {
				return c, nil
			}
			img, err := jpeg.Decode(bytes.NewReader(frame))
			if err != nil {
				return c, nil
			}
			var buf bytes.Buffer
			if jpeg.Encode(&buf, img, &jpeg.Options{Quality: 60}) != nil {
				return c, nil
			}
			replay.Frames = append(replay.Frames, buf.Bytes())
		}
	}
	c.Frames = want
	c.State = "Failed"
	if !v.Opened {
		c.Evidence = "Could not open " + j.Page + " or capture the initial page."
		return c, nil
	}
	c.Evidence = fmt.Sprintf("Opened %s at %s", j.Page, r.Head)
	for i, step := range j.Steps {
		if i >= v.Completed {
			c.Evidence += "\nStopped · " + step
			return c, replay
		}
		c.Evidence += "\nPassed · " + step
	}
	c.State = "Passed"
	return c, replay
}

func (r *review) recordingKey() string { return "review-journey-" + reviewHash(r.Project+"\x00"+r.ID) }
func (a *App) clearReviewReplay(r *review) error {
	err := os.Remove(filepath.Join(a.dir, r.recordingKey()+".json"))
	if os.IsNotExist(err) {
		return nil
	}
	return err
}

func (a *App) reviewReplay(r *review) (*journeyReplay, error) {
	var recording journeyReplay
	if r.Number != 0 || r.Rules.Journey == nil || !r.Rules.Journey.Record || a.load(r.recordingKey(), &recording) != nil || recording.Version != r.Version || recording.Head != r.Head || len(recording.Frames) == 0 {
		return nil, errors.New("recording unavailable for this revision")
	}
	return &recording, nil
}

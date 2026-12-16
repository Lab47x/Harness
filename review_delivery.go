package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
)

type reviewPayload map[string]any
type hostComment struct {
	ID           int
	Body         string
	User, Author hostPerson
}

func (h reviewHostClient) existing(endpoint, username string) ([]hostComment, error) {
	var all []hostComment
	for page := 1; page <= 100; page++ {
		var notes []hostComment
		if e := h.request("GET", endpoint+"?per_page=50&page="+strconv.Itoa(page), nil, &notes); e != nil {
			return nil, e
		}
		for _, n := range notes {
			if n.User.name()+n.Author.name() == username {
				all = append(all, n)
			}
		}
		if len(notes) < 50 {
			return all, nil
		}
	}
	return nil, errors.New("too many existing comments to reconcile safely")
}
func reviewMarker(notes []hostComment, key string) int {
	for _, n := range notes {
		if strings.Contains(n.Body, key) {
			return n.ID
		}
	}
	return 0
}
func (h reviewHostClient) feedback(r *review) error {
	var user hostPerson
	if e := h.request("GET", "/user", nil, &user); e != nil {
		return e
	}
	if user.name() == "" {
		return errors.New("unable to verify comment author")
	}
	summary := "/issues/" + strconv.Itoa(r.Number) + "/comments"
	inline := h.path(r.Number) + "/comments"
	if h.Provider == "GitLab" {
		summary = h.path(r.Number) + "/notes"
		inline = summary
	}
	notes, e := h.existing(summary, user.name())
	if e != nil {
		return e
	}
	marker := "<!-- harness-review-" + r.ID + " -->"
	body := fmt.Sprintf("%s\n**Harness · %s**\n\nRevision %s · Risk %s · Confidence %d/5\n\n%s", marker, r.State, r.Head, r.Risk, r.Confidence, r.Summary)
	for _, c := range r.Checks {
		if slices.Contains(reviewNames, c.Name) {
			body += "\n\n" + c.Name + " · " + c.State
		}
	}
	for _, f := range r.Findings {
		if f.State != "Open" {
			continue
		}
		if f.Check == "Security review" {
			body += "\n\n" + f.Priority + " · Private security finding. Open Harness for evidence."
			continue
		}
		body += fmt.Sprintf("\n\n%s · %s line %d · %s", f.Priority, f.File, f.Line, f.Fix)
	}
	payload := reviewPayload{"body": redactReview(body)}
	if id := reviewMarker(notes, marker); id != 0 {
		method, path := "PATCH", "/issues/comments/"+strconv.Itoa(id)
		if h.Provider == "GitLab" {
			method, path = "PUT", summary+"/"+strconv.Itoa(id)
		}
		e = h.request(method, path, payload, nil)
	} else {
		e = h.request("POST", summary, payload, nil)
	}
	if e != nil {
		return e
	}
	if h.Provider == "GitHub" {
		notes, e = h.existing(inline, user.name())
		if e != nil {
			return e
		}
	}
	for _, f := range r.Findings {
		if f.State != "Open" || f.Check == "Security review" {
			continue
		}
		key := "<!-- harness-finding-" + f.ID + " -->"
		if reviewMarker(notes, key) != 0 {
			continue
		}
		text := redactReview(fmt.Sprintf("%s\n**%s** · %s\n\n%s\n\nSuggested correction: %s", key, f.Priority, f.Evidence, f.Impact, f.Fix))
		if h.Provider == "GitHub" {
			e = h.request("POST", inline, reviewPayload{"body": text, "commit_id": r.Head, "path": f.File, "side": "RIGHT", "line": f.Line}, nil)
		} else {
			pos := reviewPayload{"base_sha": r.Base, "start_sha": r.Start, "head_sha": r.Head, "position_type": "text", "old_path": f.File, "new_path": f.File, "new_line": f.Line}
			e = h.request("POST", h.path(r.Number)+"/discussions", reviewPayload{"body": text, "position": pos}, nil)
		}
		if e != nil {
			return e
		}
	}
	return nil
}
func (h reviewHostClient) statuses(r *review) error {
	if e := h.current(r); e != nil {
		return e
	}
	if h.Provider == "GitLab" && r.Pipeline == 0 {
		return errors.New("cannot publish statuses without a matching GitLab head pipeline")
	}
	for _, c := range r.Checks {
		if !slices.Contains(reviewNames, c.Name) {
			continue
		}
		state := "failure"
		if c.State == "Passed" {
			state = "success"
		}
		data := reviewPayload{"state": state, "context": "Harness / " + c.Name, "description": c.State}
		if h.Provider == "GitLab" {
			if state == "failure" {
				data["state"] = "failed"
			}
			data["pipeline_id"] = r.Pipeline
			data["ref"] = r.Branch
		}
		if e := h.request("POST", "/statuses/"+r.Head, data, nil); e != nil {
			return e
		}
	}
	return nil
}
func (a *App) createReviewRequest(r *review, q reviewAction) (int, error) {
	a.reviews.publishing.Lock()
	defer a.reviews.publishing.Unlock()
	if err := a.revalidateReview(r); err != nil {
		return 0, err
	}
	h, e := a.reviewHost(r.Project, r.Repo)
	if e != nil {
		return 0, e
	}

	if !h.Push || !h.Create || !r.Own || r.Number != 0 || q.Base == "" || q.Text == "" {
		return 0, errors.New("requires a Harness proposal, target branch, title, push and creation grants")
	}
	if e = a.pushBranch(r.Project, r.Repo, r.Base, r.HeadRef, r.Head); e != nil {
		return 0, e
	}
	body := reviewPayload{"title": q.Text, "head": r.HeadRef, "base": q.Base, "body": redactReview(q.Value)}
	if h.Provider == "GitLab" {
		body = reviewPayload{"title": q.Text, "source_branch": r.HeadRef, "target_branch": q.Base, "description": redactReview(q.Value)}
	}
	var created hostRequest
	if e = h.request("POST", h.path(0), body, &created); e != nil {
		return 0, e
	}
	if created.number() < 1 {
		return 0, errors.New("host accepted request without a number. Sync before retrying")
	}
	return created.number(), nil
}
func (a *App) hostAction(r *review, q reviewAction) (any, error) {
	h, e := a.reviewHost(r.Project, r.Repo)
	if e != nil {
		return nil, e
	}
	if r.Number < 1 || r.Host != h.identity() {
		return nil, errors.New("this change is not associated with the connected host")
	}
	endpoint := h.path(r.Number)
	switch q.Action {
	case "publish":
		if r.State != "Ready" && r.State != "Blocked" {
			return nil, errors.New("complete the review first")
		}
		var failures []error
		if !h.Report && !h.Publish {
			failures = append(failures, errors.New("no posting grants. Results are private"))
		}
		if h.Publish {
			if err := h.feedback(r); err != nil {
				failures = append(failures, err)
			}
		}
		if h.Report {
			if err := h.statuses(r); err != nil {
				failures = append(failures, err)
			}
		}
		e = errors.Join(failures...)
		_ = a.changeReview(r, func(cur *review) error {
			cur.Delivery = "Published granted results"
			if e != nil {
				cur.Delivery = e.Error()
			}
			return nil
		})
		return true, e
	case "merge":
		return true, h.mergeReviewed(r, q.Value)
	case "threads", "replyHost", "resolveHost":
		if q.Action != "threads" {
			if err := h.updateThread(r, q); err != nil {
				return nil, err
			}
		}
		threads, err := h.threads(r)
		if err != nil {
			if q.Action != "threads" {
				return nil, errors.New("host update accepted. Refresh discussions to see the result")
			}
			return nil, err
		}
		return true, a.changeReview(r, func(cur *review) error { cur.Remote = threads; return nil })
	case "protect", "protection":
		return h.protection(r, q)
	case "description", "changes", "comment":
		if !h.Publish || q.Text == "" {
			return nil, errors.New("requires a review comment grant and non-empty text")
		}
		if q.Action == "description" {
			if !h.Create || r.Outside {
				return nil, errors.New("updating descriptions requires creation permission on an internal request")
			}
			if h.Provider == "GitLab" {
				return true, h.request("PUT", endpoint, reviewPayload{"description": q.Text}, nil)
			}
			return true, h.request("PATCH", endpoint, reviewPayload{"body": q.Text}, nil)
		}
		if h.Provider == "GitLab" {
			if q.Action == "changes" {
				q.Text = "Changes requested for " + r.Head + "\n\n" + q.Text
			}
			return true, h.request("POST", endpoint+"/notes", reviewPayload{"body": q.Text}, nil)
		}
		event := "COMMENT"
		if q.Action == "changes" {
			event = "REQUEST_CHANGES"
		}
		return true, h.request("POST", endpoint+"/reviews", reviewPayload{"event": event, "commit_id": r.Head, "body": q.Text}, nil)
	}
	return nil, errors.New("unsupported host action")
}

func (h reviewHostClient) protection(r *review, q reviewAction) (any, error) {
	if h.Provider == "GitLab" {
		var project struct {
			OnlySuccess bool `json:"only_allow_merge_if_pipeline_succeeds"`
		}
		if e := h.request("GET", "", nil, &project); e != nil {
			return nil, e
		}
		return fmt.Sprintf("In-app only. Pipeline success required by project: %t. Commit statuses do not establish external status check enforcement.", project.OnlySuccess), nil
	}
	var rules []struct {
		Type       string
		Parameters struct {
			Checks []struct {
				Context string
				Source  *int `json:"integration_id"`
			} `json:"required_status_checks"`
		}
	}
	if e := h.request("GET", "/rules/branches/"+url.PathEscape(r.Target), nil, &rules); e != nil {
		return nil, e
	}
	var details []string
	for _, rule := range rules {
		if rule.Type == "merge_queue" {
			return "Merge queue coverage unavailable. Use in-app checks only.", nil
		}
		for _, check := range rule.Parameters.Checks {
			if strings.HasPrefix(check.Context, "Harness / ") {
				source := "any publisher"
				if check.Source != nil {
					source = "app " + strconv.Itoa(*check.Source)
				}
				details = append(details, check.Context+" · "+source)
			}
		}
	}
	if q.Action == "protection" {
		return "In-app only until publisher and bypass permissions are verified. Active Harness rules for " + r.Target + " · " + strings.Join(details, ", "), nil
	}
	if !h.Protect || !h.Report || !h.Monitor || !h.Outside || !h.Drafts || h.Label+h.File+h.Branch+h.Author != "" || len(r.Rules.Required) == 0 || q.Value != r.Target || r.Finished == nil || len(details) > 0 {
		return nil, errors.New("requires all PRs including forks and drafts, monitoring without filters, report and protection grants, and a reviewed branch without existing Harness rules")
	}
	for _, c := range r.Checks {
		if c.State == "Incomplete" {
			return nil, errors.New("reviewer unavailable")
		}
	}
	var checks []reviewPayload
	for _, name := range r.Rules.Required {
		checks = append(checks, reviewPayload{"context": "Harness / " + name})
	}
	conditions := reviewPayload{"ref_name": reviewPayload{"include": []string{"refs/heads/" + r.Target}, "exclude": []string{}}}
	params := reviewPayload{"required_status_checks": checks, "strict_required_status_checks_policy": true}
	data := reviewPayload{"name": "Harness for " + r.Target, "target": "branch", "enforcement": "active", "conditions": conditions, "rules": []reviewPayload{{"type": "required_status_checks", "parameters": params}}}
	var response json.RawMessage
	return true, h.request("POST", "/rulesets", data, &response)
}

// Verify permissions, CI, mergeability and the precise approved source immediately
// before submission. The host also receives the expected commit as a condition.
func (h reviewHostClient) mergeReviewed(r *review, approvedHead string) error {
	if r.Number < 1 || r.Host != h.identity() || r.State != "Ready" || r.Head == "" || r.Head != approvedHead {
		return errReviewStale
	}
	if !h.Merge {
		return errors.New("enable the repository merge grant first")
	}
	for _, name := range r.Rules.Tests {
		if h.test(r, name).State != "Passed" {
			return errors.New("required test no longer passing")
		}
	}
	now := review{Number: r.Number}
	meta, err := h.readMeta(&now)
	if err != nil {
		return err
	}
	if !sameReviewSource(&now, r) {
		return errReviewStale
	}
	if meta.Draft || h.Provider == "GitHub" && (meta.Mergeable == nil || !*meta.Mergeable || !slices.Contains([]string{"clean", "has_hooks"}, meta.MergeableState)) || h.Provider == "GitLab" && meta.Detailed != "mergeable" {
		return errors.New("host rules, draft status or pending checks prevent merging")
	}
	var result hostRequest
	if err = h.request("PUT", h.path(r.Number)+"/merge", reviewPayload{"sha": r.Head}, &result); err != nil {
		return err
	}
	if !result.Merged && result.State != "merged" {
		return errors.New("merge not confirmed by host")
	}
	return nil
}

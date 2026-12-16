package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

type reviewHostClient struct {
	reviewGrant
	base, token string
	http        *http.Client
}

func (g reviewGrant) origin() string {
	if g.Provider == "GitHub" {
		return "https://github.com"
	}
	if g.Server == "" {
		return "https://gitlab.com"
	}
	return strings.TrimSuffix(g.Server, "/")
}
func (g reviewGrant) identity() string { return g.origin() + "/" + g.Slug }
func (g reviewGrant) tokenKey(project, repo string) string {
	return "review-" + reviewHash(reviewKey(project, repo)+":"+g.Provider+":"+g.identity())
}

var reviewSlug = regexp.MustCompile(`^[a-zA-Z0-9_.-]+(/[a-zA-Z0-9_.-]+)+$`)

func (g reviewGrant) validate() error {
	if g.Provider == "" || g.Provider == "Local" {
		if g.Monitor || g.Push || g.Create || g.Publish || g.Merge || g.Report || g.Protect {
			return errors.New("choose a host before granting repository actions")
		}
		return nil
	}
	if g.Provider != "GitHub" && g.Provider != "GitLab" {
		return errors.New("unknown Git host")
	}
	if !reviewSlug.MatchString(g.Slug) || strings.Contains(g.Slug, "..") || g.Provider == "GitHub" && strings.Count(g.Slug, "/") != 1 {
		return errors.New("use owner/repository or group/project")
	}
	u, e := url.Parse(g.origin())
	if e != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || strings.Contains(u.Path, "..") {
		return errors.New("enter an HTTPS server URL without credentials or query parameters")
	}
	return nil
}
func (a *App) canPush(project, repo string) bool {
	s, e := a.reviewData()
	return e == nil && s.Grants[reviewKey(project, repo)].Push
}
func (a *App) checkPushURL(project, repo, raw string) error {
	s, e := a.reviewData()
	if e != nil {
		return e
	}
	g := s.Grants[reviewKey(project, repo)]
	u, e := url.Parse(g.identity())
	if e != nil || !g.Push {
		return errors.New("push grant unavailable")
	}
	raw = strings.TrimSuffix(raw, ".git")
	if !slices.Contains([]string{g.identity(), "ssh://git@" + u.Host + u.Path, "git@" + u.Host + ":" + strings.TrimPrefix(u.Path, "/")}, raw) {
		return errors.New("origin differs from the approved repository")
	}
	return nil
}
func (a *App) reviewHost(project, repo string) (reviewHostClient, error) {
	var h reviewHostClient
	if _, err := a.reviewProject(project, repo); err != nil {
		return h, err
	}
	s, e := a.reviewData()
	if e != nil {
		return h, e
	}
	h.reviewGrant = s.Grants[reviewKey(project, repo)]
	if e = h.validate(); e != nil {
		return h, e
	}
	switch h.Provider {
	case "GitHub":
		h.base = "https://api.github.com/repos/" + h.Slug
	case "GitLab":
		h.base = h.origin() + "/api/v4/projects/" + url.PathEscape(h.Slug)
	default:
		return h, errors.New("connect a repository in review settings")
	}
	h.token, e = a.getSecret(h.tokenKey(project, repo))
	if e != nil || h.token == "" {
		return h, errors.New("save the repository access token in review settings")
	}
	h.http = &http.Client{Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return h, nil
}
func (h reviewHostClient) request(method, endpoint string, in, out any) error {
	var payload io.Reader
	if in != nil {
		data, e := json.Marshal(in)
		if e != nil {
			return e
		}
		payload = bytes.NewReader(data)
	}
	u := h.base + endpoint
	if endpoint == "/graphql" && h.Provider == "GitHub" {
		u = "https://api.github.com/graphql"
	}
	if endpoint == "/user" {
		if h.Provider == "GitHub" {
			u = "https://api.github.com/user"
		} else {
			u = h.origin() + "/api/v4/user"
		}
	}
	req, e := http.NewRequest(method, u, payload)
	if e != nil {
		return e
	}
	req.Header.Set("Content-Type", "application/json")
	if h.Provider == "GitHub" {
		req.Header.Set("Authorization", "Bearer "+h.token)
		req.Header.Set("Accept", "application/vnd.github+json")
		if _, ok := out.(*string); ok {
			req.Header.Set("Accept", "application/vnd.github.diff")
		}
	} else {
		req.Header.Set("PRIVATE-TOKEN", h.token)
	}
	resp, e := h.http.Do(req)
	if e != nil {
		return fmt.Errorf("%s %s interrupted. Reconcile before retrying", h.Provider, method)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("%s %s returned %d. Check permissions, repository and revision", h.Provider, method, resp.StatusCode)
	}
	if out == nil {
		return nil
	}
	data, e := io.ReadAll(io.LimitReader(resp.Body, reviewDiffLimit+1))
	if e != nil || len(data) > reviewDiffLimit {
		return errors.New("incomplete or oversized host response")
	}
	if str, ok := out.(*string); ok {
		*str = string(data)
		return nil
	}
	return json.Unmarshal(data, out)
}

type hostPerson struct{ Login, Username string }

func (p hostPerson) name() string { return p.Login + p.Username }

type hostRequest struct {
	Description, Body string
	Number, IID       int
	Title, State, SHA string
	User, Author      hostPerson
	Draft             bool
	MergedAt          *time.Time `json:"merged_at"`
	Merged            bool
	Mergeable         *bool
	MergeableState    string `json:"mergeable_state"`
	Detailed          string `json:"detailed_merge_status"`
	ChangedFiles      int    `json:"changed_files"`
	ChangesCount      string `json:"changes_count"`
	Head, Base        struct {
		Ref, SHA string
		Repo     struct{ ID int }
	}
	SourceProject int    `json:"source_project_id"`
	TargetProject int    `json:"target_project_id"`
	SourceBranch  string `json:"source_branch"`
	TargetBranch  string `json:"target_branch"`
	Refs          struct {
		Base  string `json:"base_sha"`
		Head  string `json:"head_sha"`
		Start string `json:"start_sha"`
	} `json:"diff_refs"`
	Pipeline struct {
		ID  int
		SHA string
	} `json:"head_pipeline"`
	Labels []json.RawMessage
}

func (p hostRequest) number() int { return p.Number + p.IID }
func (h reviewHostClient) path(n int) string {
	p := "/pulls"
	if h.Provider == "GitLab" {
		p = "/merge_requests"
	}
	if n > 0 {
		p += "/" + strconv.Itoa(n)
	}
	return p
}
func (h reviewHostClient) matches(p hostRequest, user string) bool {
	author := p.User.name() + p.Author.name()
	if p.Draft && !h.Drafts || !h.Outside && (user == "" || author != user) || !validReviewPattern(h.Branch, p.Base.Ref+p.TargetBranch) || !validReviewPattern(h.Author, author) {
		return false
	}
	if h.Label == "" {
		return true
	}
	for _, raw := range p.Labels {
		var label struct{ Name string }
		if json.Unmarshal(raw, &label) != nil {
			_ = json.Unmarshal(raw, &label.Name)
		}
		if validReviewPattern(h.Label, label.Name) {
			return true
		}
	}
	return false
}
func (h reviewHostClient) readMeta(r *review) (hostRequest, error) {
	var p hostRequest
	if r.Number <= 0 {
		return p, errors.New("missing pull or merge request number")
	}
	if err := h.request("GET", h.path(r.Number), nil, &p); err != nil {
		return p, err
	}
	if p.number() != r.Number {
		return p, errors.New("host returned a different request")
	}
	if p.State != "open" && p.State != "opened" {
		return p, errors.New("change is no longer open")
	}
	r.Host = h.identity()
	r.Draft = p.Draft
	r.Title = redactReview(p.Title)
	r.Description = redactReview(p.Body + p.Description)
	r.Author = p.User.name() + p.Author.name()
	r.Target = p.Base.Ref + p.TargetBranch
	r.Branch = p.Head.Ref + p.SourceBranch
	r.Base = p.Base.SHA + p.Refs.Base
	r.Head = p.Head.SHA + p.Refs.Head
	r.Start = p.Refs.Start
	r.Outside = p.SourceProject != p.TargetProject || p.Head.Repo.ID != p.Base.Repo.ID
	if r.Head == "" || r.Base == "" || p.SHA != "" && r.Head != p.SHA {
		return p, errors.New("host is preparing the new revision")
	}
	if h.Provider == "GitLab" {
		if r.Start == "" {
			return p, errors.New("GitLab diff references are pending")
		}
		if p.Pipeline.SHA == r.Head {
			r.Pipeline = p.Pipeline.ID
		}
		r.URL = fmt.Sprintf("%s/-/merge_requests/%d", r.Host, r.Number)
	} else {
		r.URL = fmt.Sprintf("%s/pull/%d", r.Host, r.Number)
	}
	return p, nil
}
func (h reviewHostClient) current(r *review) error {
	now := review{Number: r.Number}
	_, err := h.readMeta(&now)
	if err != nil {
		return err
	}
	if !sameReviewSource(&now, r) {
		return errReviewStale
	}
	return nil
}
func (a *App) requestHostedReview(project, repo string, n int) (string, error) {
	h, e := a.reviewHost(project, repo)
	if e != nil {
		return "", e
	}
	return a.importReview(h, project, repo, n, true)
}
func (a *App) importReview(h reviewHostClient, project, repo string, n int, force bool) (string, error) {
	next := review{Project: project, Repo: repo, Number: n, importGrant: h.Revision}
	meta, e := h.readMeta(&next)
	if e != nil {
		return "", e
	}
	s, e := a.reviewData()
	if e != nil {
		return "", e
	}
	for _, old := range s.Items {
		if old.Merged != nil || reviewIdentity(old) != reviewIdentity(&next) {
			continue
		}
		if !sameReviewSource(old, &next) {
			// A filtered, incomplete or oversized replacement patch must not
			// leave the old revision displaying Ready.
			if e = a.invalidateHosted(old, "New host revision or target. A fresh review is required."); e != nil {
				return "", e
			}
			break
		}
		if !force {
			if old.State == "Stale" && old.Reason == "Cancelled by user" {
				return old.ID, nil
			}
			if old.State != "Closed" && old.State != "Stale" {
				if old.Title != next.Title || old.Description != next.Description {
					_ = a.changeReview(old, func(cur *review) error { cur.Title = next.Title; cur.Description = next.Description; return nil })
				}
				if len(old.Rules.Tests) > 0 && old.Finished != nil && old.Merged == nil {
					return old.ID, a.refreshHostedTests(h, old)
				}
				return old.ID, nil
			}
		}
	}
	endpoint := h.path(n)
	if h.Provider == "GitLab" {
		endpoint += "/raw_diffs"
	}
	var diff string
	if e = h.request("GET", endpoint, nil, &diff); e != nil {
		return "", e
	}
	files := reviewFiles(diff)
	count, _ := strconv.Atoi(meta.ChangesCount)
	if len(files) == 0 || meta.ChangedFiles > 0 && len(files) != meta.ChangedFiles || meta.ChangesCount != "" && len(files) != count {
		return "", errors.New("hosted patch incomplete or includes binary files")
	}
	if !force && h.File != "" && !slices.ContainsFunc(files, func(file string) bool { return validReviewPattern(h.File, file) }) {
		return "", nil
	}
	next.Diff, e = reviewPatch(diff)
	if e != nil {
		return "", e
	}
	if e = h.current(&next); e != nil {
		return "", e
	}
	return a.startReview(next, force)
}
func (a *App) invalidateHosted(r *review, reason string) error {
	a.reviews.publishing.Lock()
	defer a.reviews.publishing.Unlock()
	return a.changeReview(r, func(cur *review) error {
		if cur.Merged != nil || cur.State == "Closed" {
			return nil
		}
		if stop := a.reviews.jobs[cur.Version]; stop != nil {
			stop()
		}
		interruptReview(cur, reason)
		return nil
	})
}
func (a *App) syncReviewHost(project, repo string) (err error) {
	a.reviews.syncing.Lock()
	defer a.reviews.syncing.Unlock()
	h, err := a.reviewHost(project, repo)
	defer func() {
		_ = a.reviewWrite(func(s *reviewStore) error {
			key := reviewKey(project, repo)
			g := s.Grants[key]
			if g.Revision != h.Revision {
				return nil
			}
			g.LastError = ""
			if err != nil {
				g.LastError = err.Error()
			}
			s.Grants[key] = g
			return nil
		})
	}()
	if err != nil {
		return err
	}
	var user hostPerson
	if err = h.request("GET", "/user", nil, &user); err != nil {
		return err
	}
	state := "open"
	if h.Provider == "GitLab" {
		state = "opened"
	}
	var failures []error
	seen := map[int]hostRequest{}
	for page := 1; page <= 50; page++ {
		var entries []hostRequest
		err = h.request("GET", fmt.Sprintf("%s?state=%s&per_page=50&page=%d", h.path(0), state, page), nil, &entries)
		if err != nil {
			return err
		}
		for _, p := range entries {
			seen[p.number()] = p
			if h.matches(p, user.name()) {
				if _, e := a.importReview(h, project, repo, p.number(), false); e != nil {
					failures = append(failures, fmt.Errorf("#%d · %w", p.number(), e))
				}
			}
		}
		if len(entries) < 50 {
			break
		}
	}
	s, e := a.reviewData()
	if e != nil {
		return e
	}
	for _, old := range s.Items {
		if old.Project != project || old.Repo != repo || old.Number == 0 || old.Host != h.identity() || old.Merged != nil || old.State == "Closed" {
			continue
		}
		if p, ok := seen[old.Number]; ok {
			if !h.matches(p, user.name()) && (p.Head.SHA+p.SHA != old.Head || p.Draft != old.Draft || p.Base.Ref+p.TargetBranch != old.Target || p.Base.SHA != "" && p.Base.SHA != old.Base) {
				_ = a.invalidateHosted(old, "Change is outside monitoring filters. Open the current request manually.")
			}
			continue
		}
		var remote hostRequest
		if e = h.request("GET", h.path(old.Number), nil, &remote); e != nil {
			failures = append(failures, e)
			continue
		}
		if remote.State != "closed" && remote.State != "merged" {
			continue
		}
		e = a.changeReview(old, func(cur *review) error {
			if stop := a.reviews.jobs[cur.Version]; stop != nil {
				stop()
			}
			interruptReview(cur, "Closed on "+h.Provider)
			cur.State = "Closed"
			if remote.Merged || remote.State == "merged" {
				cur.State = "Merged"
				cur.Reason = "Merged on " + h.Provider
				cur.Merged = remote.MergedAt
				if cur.Merged == nil {
					now := time.Now().UTC()
					cur.Merged = &now
				}
			}
			return nil
		})
		if e != nil {
			failures = append(failures, e)
		}
	}
	return errors.Join(failures...)
}
func (a *App) refreshHostedTests(h reviewHostClient, r *review) error {
	tests := make([]reviewCheck, 0, len(r.Rules.Tests))
	for _, name := range r.Rules.Tests {
		tests = append(tests, h.test(r, name))
	}
	if e := h.current(r); e != nil {
		return e
	}
	return a.changeReview(r, func(cur *review) error {
		if cur.State == "Stale" || cur.State == "Closed" || cur.Merged != nil {
			return errReviewStale
		}
		cur.Checks = append(cur.Checks[:3], tests...)
		cur.decide()
		return nil
	})
}

type hostStatus struct {
	Name, Status, Conclusion, State, Context, SHA string
	HeadSHA                                       string `json:"head_sha"`
	PipelineID                                    int    `json:"pipeline_id"`
}

func (h reviewHostClient) test(r *review, test string) reviewCheck {
	c := reviewCheck{Name: "Test · " + test, State: "Incomplete", Evidence: "No matching result for this revision"}
	var statuses []hostStatus
	if h.Provider == "GitLab" {
		if r.Pipeline == 0 {
			c.Evidence = "No pipeline verified for this revision"
			return c
		}
		endpoint := fmt.Sprintf("/repository/commits/%s/statuses?pipeline_id=%d&per_page=100", r.Head, r.Pipeline)
		if err := h.request("GET", endpoint, nil, &statuses); err != nil {
			c.Evidence = err.Error()
			return c
		}
	} else {
		var runs struct {
			Checks []hostStatus `json:"check_runs"`
		}
		var combined struct{ Statuses []hostStatus }
		if err := h.request("GET", "/commits/"+r.Head+"/check-runs?per_page=100", nil, &runs); err != nil {
			c.Evidence = err.Error()
			return c
		}
		if err := h.request("GET", "/commits/"+r.Head+"/status?per_page=100", nil, &combined); err != nil {
			c.Evidence = err.Error()
			return c
		}
		statuses = append(runs.Checks, combined.Statuses...)
	}
	for _, st := range statuses {
		if st.Name != test && st.Context != test {
			continue
		}
		if st.SHA != "" && st.SHA != r.Head || st.HeadSHA != "" && st.HeadSHA != r.Head || st.PipelineID != 0 && st.PipelineID != r.Pipeline {
			c.State = "Incomplete"
			c.Evidence = "Test result belongs to another revision or pipeline"
			return c
		}
		pass := st.State == "success"
		if h.Provider == "GitLab" {
			pass = st.Status == "success"
		} else if st.Name != "" {
			pass = st.Status == "completed" && st.Conclusion == "success"
		}
		if !pass {
			c.State = "Failed"
			c.Evidence = "Host result did not succeed"
			return c
		}
		c.State = "Passed"
		c.Evidence = "Host reported success for " + r.Head
	}
	return c
}

func sameReviewSource(a, b *review) bool {
	return a.Host == b.Host && a.Number == b.Number && a.Base == b.Base && a.Head == b.Head &&
		a.Start == b.Start && a.Target == b.Target && a.Branch == b.Branch && a.Pipeline == b.Pipeline &&
		a.Outside == b.Outside && a.Draft == b.Draft
}

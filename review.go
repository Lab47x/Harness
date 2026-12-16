package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"
	"path"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

var reviewNames = []string{"Classification", "Code review", "Security review"}
var reviewRisks = []string{"Low", "Medium", "High", "Critical"}

type reviewCoordinator struct {
	sync.Mutex
	jobs       map[string]context.CancelFunc
	publishing sync.Mutex
	syncing    sync.Mutex
}

type reviewPolicy struct {
	Required   []string       `json:"required"`
	Block      []string       `json:"block"`
	Minimum    int            `json:"minimum"`
	Risk       string         `json:"risk"`
	Attempts   int            `json:"attempts"`
	Tests      []string       `json:"tests"`
	Image      string         `json:"image"`
	Journey    *reviewJourney `json:"journey,omitempty"`
	Standards  string         `json:"standards"`
	Threat     string         `json:"threat"`
	Related    []string       `json:"related"`
	Strictness string         `json:"strictness"`
}

type reviewGrant struct {
	Revision  string `json:"revision,omitempty"`
	Provider  string `json:"provider"`
	Server    string `json:"server"`
	Slug      string `json:"slug"`
	Monitor   bool   `json:"monitor"`
	Outside   bool   `json:"outside"`
	Drafts    bool   `json:"drafts"`
	Branch    string `json:"branch"`
	Author    string `json:"author"`
	Label     string `json:"label"`
	File      string `json:"file"`
	Push      bool   `json:"push"`
	Create    bool   `json:"create"`
	Publish   bool   `json:"publish"`
	Report    bool   `json:"report"`
	Merge     bool   `json:"merge"`
	Protect   bool   `json:"protect"`
	LastError string `json:"lastError,omitempty"`
}

type reviewCheck struct {
	Frames     int    `json:"frames,omitempty"`
	Name       string `json:"name"`
	State      string `json:"state"`
	Evidence   string `json:"evidence"`
	Confidence int    `json:"confidence"`
	Risk       string `json:"risk,omitempty"`
}
type reviewFinding struct {
	ID         string `json:"id"`
	Check      string `json:"check"`
	Priority   string `json:"priority"`
	File       string `json:"file"`
	Line       int    `json:"line"`
	Evidence   string `json:"evidence"`
	Impact     string `json:"impact"`
	Fix        string `json:"fix"`
	State      string `json:"state"`
	Resolution string `json:"resolution,omitempty"`
	Feedback   string `json:"feedback,omitempty"`
	Reopened   int    `json:"reopened,omitempty"`
}
type reviewNote struct {
	ID       string    `json:"id"`
	Parent   string    `json:"parent,omitempty"`
	Role     string    `json:"role"`
	Text     string    `json:"text"`
	At       time.Time `json:"at"`
	Resolved bool      `json:"resolved,omitempty"`
}
type reviewRevision struct {
	Version    string          `json:"version"`
	Base       string          `json:"base"`
	Head       string          `json:"head"`
	Start      string          `json:"start,omitempty"`
	Pipeline   int             `json:"pipeline,omitempty"`
	Rules      reviewPolicy    `json:"rules"`
	Checks     []reviewCheck   `json:"checks"`
	Findings   []reviewFinding `json:"findings"`
	Summary    string          `json:"summary"`
	Risk       string          `json:"risk"`
	Confidence int             `json:"confidence"`
	State      string          `json:"state"`
	Reason     string          `json:"reason"`
	Created    time.Time       `json:"created"`
	Finished   *time.Time      `json:"finished,omitempty"`
	Merged     *time.Time      `json:"merged,omitempty"`
}
type review struct {
	importGrant string
	Remote      []reviewThread `json:"remote,omitempty"`
	reviewRevision
	ID          string           `json:"id"`
	Project     string           `json:"project"`
	Repo        string           `json:"repo"`
	Description string           `json:"description,omitempty"`
	Title       string           `json:"title"`
	Author      string           `json:"author"`
	Branch      string           `json:"branch"`
	Target      string           `json:"target"`
	BaseRef     string           `json:"baseRef"`
	HeadRef     string           `json:"headRef"`
	Diff        string           `json:"diff,omitempty"`
	Impact      *reviewImpact    `json:"impact,omitempty"`
	Seen        []string         `json:"seen,omitempty"`
	Host        string           `json:"host"`
	URL         string           `json:"url,omitempty"`
	Number      int              `json:"number,omitempty"`
	Delivery    string           `json:"delivery,omitempty"`
	Own         bool             `json:"own"`
	Outside     bool             `json:"outside"`
	Draft       bool             `json:"draft"`
	Attempts    int              `json:"attempts"`
	Notes       []reviewNote     `json:"notes"`
	History     []reviewRevision `json:"history"`
}
type reviewStore struct {
	Items    []*review               `json:"items"`
	Policies map[string]reviewPolicy `json:"policies"`
	Grants   map[string]reviewGrant  `json:"grants"`
}

func reviewKey(project, repo string) string { return project + "::" + repo }
func reviewHash(s string) string            { return fmt.Sprintf("%x", sha256.Sum256([]byte(s))) }
func defaultReviewPolicy() reviewPolicy {
	return reviewPolicy{
		Required: slices.Clone(reviewNames), Block: []string{"P0", "P1"}, Attempts: 2, Risk: "Critical",
		Strictness: "Standard", Tests: []string{}, Related: []string{},
	}
}
func (p reviewPolicy) validate(project Project) error {
	if p.Journey != nil {
		if err := p.Journey.validate(p.Image); err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	for _, x := range p.Required {
		if !slices.Contains(reviewNames, x) {
			return errors.New("unknown check")
		}
	}
	for _, x := range p.Block {
		if !slices.Contains([]string{"P0", "P1", "P2"}, x) {
			return errors.New("unknown priority")
		}
	}
	for _, x := range p.Related {
		if !slices.Contains(project.Repos, x) {
			return errors.New("related repository is outside this project")
		}
	}
	if p.Minimum < 0 || p.Minimum > 5 || p.Attempts < 0 || p.Attempts > 10 || !slices.Contains(reviewRisks, p.Risk) {
		return errors.New("invalid review thresholds")
	}
	if len(p.Tests) > 20 {
		return errors.New("at most twenty tests per repository")
	}
	for _, test := range p.Tests {
		if seen[test] {
			return errors.New("each required test must have a distinct name")
		}
		seen[test] = true
		if strings.TrimSpace(test) == "" || strings.HasPrefix(test, "Harness /") {
			return errors.New("enter a test name or approved command")
		}
	}
	return nil
}
func (s *reviewStore) policy(project, repo string) reviewPolicy {
	if p, ok := s.Policies[reviewKey(project, repo)]; ok {
		return p
	}
	return defaultReviewPolicy()
}
func (s *reviewStore) byID(id string) *review {
	for _, r := range s.Items {
		if r.ID == id {
			return r
		}
	}
	return nil
}
func (a *App) reviewData() (*reviewStore, error) {
	s := &reviewStore{Policies: map[string]reviewPolicy{}, Grants: map[string]reviewGrant{}}
	err := a.load("reviews", s)
	return s, err
}

// Serialize read-modify-write operations. No provider calls run under this lock.
func (a *App) reviewWrite(fn func(*reviewStore) error) error {
	a.reviews.Lock()
	defer a.reviews.Unlock()
	s, err := a.reviewData()
	if err != nil {
		return err
	}
	if err = fn(s); err != nil {
		return err
	}
	return a.save("reviews", s)
}

var errReviewStale = errors.New("review has changed, refresh before continuing")

func (a *App) changeReview(r *review, fn func(*review) error) error {
	return a.reviewWrite(func(s *reviewStore) error {
		current := s.byID(r.ID)
		if current == nil || current.Version != r.Version {
			return errReviewStale
		}
		return fn(current)
	})
}
func (a *App) reviewProject(project, repo string) (Project, error) {
	p, e := a.project(project)
	if e != nil {
		return p, e
	}
	if !slices.Contains(p.Repos, repo) {
		return p, errors.New("repository is not connected to this project")
	}
	return p, nil
}
func (a *App) reviewCount(project string) int {
	n := 0
	s, e := a.reviewData()
	if e == nil {
		for _, r := range s.Items {
			if (project == "" || r.Project == project) && r.Merged == nil && r.State != "Closed" {
				n++
			}
		}
	}
	return n
}
func (r *review) blockers() []reviewFinding {
	var b []reviewFinding
	for _, f := range r.Findings {
		if f.State == "Open" && slices.Contains(r.Rules.Block, f.Priority) {
			b = append(b, f)
		}
	}
	return b
}
func (r *review) decide() {
	if r.Merged != nil {
		r.State = "Merged"
		return
	}
	r.State = "Blocked"
	for _, name := range append(slices.Clone(r.Rules.Required), r.testNames()...) {
		i := slices.IndexFunc(r.Checks, func(c reviewCheck) bool { return c.Name == name })
		if i < 0 || r.Checks[i].State != "Passed" {
			r.Reason = name + " needs a passing result"
			return
		}
	}
	if len(r.blockers()) > 0 {
		r.Reason = "Resolve blocking findings"
		return
	}
	if r.Confidence < r.Rules.Minimum {
		r.Reason = "Below minimum confidence"
		return
	}
	risk := slices.Index(reviewRisks, r.Risk)
	if risk > slices.Index(reviewRisks, r.Rules.Risk) || risk < 0 && r.Rules.Risk != "Critical" {
		r.Reason = "Risk exceeds policy or is unknown"
		return
	}
	r.State = "Ready"
	r.Reason = "All required checks passed on this revision"
}
func (r *review) testNames() []string {
	var v []string
	for _, t := range r.Rules.Tests {
		v = append(v, "Test · "+t)
	}
	if r.Number == 0 && r.Rules.Journey != nil {
		v = append(v, journeyName)
	}
	return v
}
func (a *App) requestReview(projectID, repo, base, head string) error {
	_, e := a.startReview(review{Project: projectID, Repo: repo, BaseRef: base, HeadRef: head, Own: true}, true)
	return e
}
func (a *App) reviewReady(projectID, repo, base, head string) error {
	s, e := a.reviewData()
	if e != nil {
		return e
	}
	for _, r := range s.Items {
		if r.Project == projectID && r.Repo == repo && r.BaseRef == base && r.HeadRef == head && r.Number == 0 {
			if r.State != "Ready" {
				return errors.New("review required before merging")
			}
			return a.revalidateReview(r)
		}
	}
	return errors.New("no review of this change")
}
func (a *App) revalidateReview(r *review) error {
	if _, e := a.reviewProject(r.Project, r.Repo); e != nil {
		return e
	}
	s, e := a.reviewData()
	if e != nil {
		return e
	}
	saved := s.byID(r.ID)
	if saved == nil || saved.Version != r.Version || saved.State == "Closed" || saved.State == "Stale" || saved.State != r.State || saved.Merged != nil || !reflect.DeepEqual(saved.Rules, s.policy(r.Project, r.Repo)) {
		return errReviewStale
	}
	if saved.State == "Ready" {
		saved.decide()
		if saved.State != "Ready" || saved.Finished == nil {
			return errReviewStale
		}
	}
	if r.Number > 0 {
		h, err := a.reviewHost(r.Project, r.Repo)
		if err != nil {
			return err
		}
		return h.current(r)
	}
	now := *r
	if e = localReviewSnapshot(&now); e != nil {
		return e
	}
	if now.Base != r.Base || now.Head != r.Head || now.Target != r.Target || now.Branch != r.Branch {
		return errReviewStale
	}
	return nil
}
func reviewIdentity(r *review) string {
	key := reviewKey(r.Project, r.Repo)
	if r.Number > 0 {
		return fmt.Sprintf("%s:%s:%d", key, r.Host, r.Number)
	}
	return key + ":" + r.BaseRef + ":" + r.HeadRef
}
func (a *App) startReview(next review, force bool) (string, error) {
	// A new review cannot replace a revision between final validation and merge.
	a.reviews.publishing.Lock()
	defer a.reviews.publishing.Unlock()
	if _, err := a.reviewProject(next.Project, next.Repo); err != nil {
		return "", err
	}
	if next.Number == 0 {
		if err := localReviewSnapshot(&next); err != nil {
			return "", err
		}
	}
	if next.Diff == "" {
		return "", errors.New("no changes between these revisions")
	}
	parent := a.ctx
	if parent == nil {
		parent = context.Background()
	}
	ctx, cancel := context.WithTimeout(parent, 30*time.Minute)
	started := false
	e := a.reviewWrite(func(s *reviewStore) error {
		if a.reviews.jobs == nil {
			a.reviews.jobs = map[string]context.CancelFunc{}
		}
		next.ID = uid()
		next.Rules = s.policy(next.Project, next.Repo)
		if next.Number > 0 {
			g := s.Grants[reviewKey(next.Project, next.Repo)]
			if g.identity() != next.Host || g.Revision != next.importGrant {
				return errReviewStale
			}
		}
		next.Created = time.Now().UTC()
		next.Version = uid()
		next.State = "Reviewing"
		next.Findings = nil
		next.Checks = nil
		next.Delivery = ""
		for _, name := range append(slices.Clone(reviewNames), next.testNames()...) {
			next.Checks = append(next.Checks, reviewCheck{Name: name, State: "Queued"})
		}
		for i, old := range s.Items {
			if reviewIdentity(old) != reviewIdentity(&next) || old.Merged != nil {
				continue
			}
			next.ID = old.ID
			if !force && sameReviewSource(old, &next) && old.State != "Closed" && (old.State != "Stale" || old.Reason == "Cancelled by user") {
				return nil
			}
			if stop := a.reviews.jobs[old.Version]; stop != nil {
				stop()
			}
			if old.Rules.Journey != nil && old.Rules.Journey.Record {
				if err := a.clearReviewReplay(old); err != nil {
					return err
				}
			}
			next.Own = next.Own || (old.Own && old.Head == next.Head && old.Base == next.Base)
			next.History = append(old.History, old.reviewRevision)
			next.Findings = old.Findings
			next.Notes = old.Notes
			next.Remote = old.Remote
			next.Attempts = old.Attempts
			s.Items = slices.Delete(s.Items, i, i+1)
			break
		}
		s.Items = append([]*review{&next}, s.Items...)
		a.reviews.jobs[next.Version] = cancel
		started = true
		return nil
	})
	if e != nil || !started {
		cancel()
		if started {
			a.reviews.Lock()
			delete(a.reviews.jobs, next.Version)
			a.reviews.Unlock()
		}
		return next.ID, e
	}
	go func() {
		defer cancel()
		defer func() { a.reviews.Lock(); delete(a.reviews.jobs, next.Version); a.reviews.Unlock() }()
		a.runReview(ctx, &next)
	}()
	return next.ID, nil
}
func (a *App) monitorReviews(ctx context.Context) {
	_ = a.reviewWrite(func(s *reviewStore) error {
		for _, r := range s.Items {
			if r.State == "Reviewing" && a.reviews.jobs[r.Version] == nil {
				interruptReview(r, "Interrupted by restart. Retry checks on the current revision.")
			}
		}
		return nil
	})
	ticker := time.NewTicker(3 * time.Minute)
	defer ticker.Stop()
	for {
		if s, e := a.reviewData(); e == nil {
			for _, p := range a.projects() {
				for _, repo := range p.Repos {
					if ctx.Err() != nil {
						return
					}
					if s.Grants[reviewKey(p.ID, repo)].Monitor {
						_ = a.syncReviewHost(p.ID, repo)
					}
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
func interruptReview(r *review, reason string) {
	r.State = "Stale"
	r.Reason = reason
	for i, c := range r.Checks {
		if c.State == "Running" || c.State == "Queued" {
			r.Checks[i].State = "Incomplete"
		}
	}
}
func validReviewPattern(pattern, value string) bool {
	if pattern == "" {
		return true
	}
	for _, part := range strings.Split(pattern, ",") {
		if ok, _ := path.Match(strings.TrimSpace(part), value); ok {
			return true
		}
	}
	return false
}

type reviewAction struct {
	Action  string       `json:"action"`
	Project string       `json:"project"`
	Repo    string       `json:"repo"`
	ID      string       `json:"id"`
	Version string       `json:"version"`
	Base    string       `json:"base"`
	Head    string       `json:"head"`
	Policy  reviewPolicy `json:"policy"`
	Grant   reviewGrant  `json:"grant"`
	Token   string       `json:"token"`
	IDs     []string     `json:"ids"`
	Text    string       `json:"text"`
	Parent  string       `json:"parent"`
	Value   string       `json:"value"`
}

func (a *App) registerReviews(m *http.ServeMux) {
	m.HandleFunc("GET /api/reviews", func(w http.ResponseWriter, req *http.Request) {
		s, e := a.reviewData()
		if e != nil {
			fail(w, e)
			return
		}
		project, id := req.URL.Query().Get("project"), req.URL.Query().Get("id")
		if id != "" {
			r := s.byID(id)
			if r == nil || r.Project != project {
				fail(w, errors.New("review unavailable"))
				return
			}
			if r.State == "Ready" && r.Number == 0 {
				if err := a.revalidateReview(r); err != nil {
					interruptReview(r, err.Error())
					_ = a.changeReview(r, func(cur *review) error { interruptReview(cur, r.Reason); return nil })
				}
			}
			jsonOut(w, r)
			return
		}
		items := []*review{}
		for _, r := range s.Items {
			if project == "" || r.Project == project {
				r.Diff = ""
				r.Impact = nil
				r.Seen = nil
				r.History = nil
				r.Remote = nil
				items = append(items, r)
			}
		}
		policies := map[string]reviewPolicy{}
		grants := map[string]reviewGrant{}
		for _, p := range a.projects() {
			if p.ID == project {
				for _, repo := range p.Repos {
					policies[repo] = s.policy(p.ID, repo)
					grants[repo] = s.Grants[reviewKey(p.ID, repo)]
				}
			}
		}
		jsonOut(w, map[string]any{"items": items, "policies": policies, "grants": grants})
	})
	m.HandleFunc("POST /api/reviews", func(w http.ResponseWriter, req *http.Request) {
		var q reviewAction
		if e := decode(req, &q); e != nil {
			fail(w, e)
			return
		}
		result, e := a.handleReview(req.Context(), q)
		if e != nil {
			fail(w, e)
			return
		}
		jsonOut(w, result)
	})
}

func (a *App) handleReview(ctx context.Context, q reviewAction) (any, error) {
	p, err := a.reviewProject(q.Project, q.Repo)
	if err != nil {
		return nil, err
	}
	switch q.Action {
	case "policy":
		if err = q.Policy.validate(p); err != nil {
			return nil, err
		}
		if err = q.Grant.validate(); err != nil {
			return nil, err
		}
		a.reviews.publishing.Lock()
		defer a.reviews.publishing.Unlock()
		if q.Token != "" {
			if err = a.putSecret(q.Grant.tokenKey(q.Project, q.Repo), q.Token); err != nil {
				return nil, err
			}
		}
		return true, a.reviewWrite(func(s *reviewStore) error {
			key := reviewKey(q.Project, q.Repo)
			s.Policies[key] = q.Policy
			q.Grant.Revision = uid()
			q.Grant.LastError = ""
			s.Grants[key] = q.Grant
			for _, r := range s.Items {
				if r.Project == q.Project && r.Repo == q.Repo && r.Merged == nil && r.State != "Closed" {
					if stop := a.reviews.jobs[r.Version]; stop != nil {
						stop()
					}
					interruptReview(r, "Repository settings changed. Run a fresh review.")
					if r.Rules.Journey != nil && r.Rules.Journey.Record {
						if err := a.clearReviewReplay(r); err != nil {
							return err
						}
						for i := range r.Checks {
							r.Checks[i].Frames = 0
						}
					}
					r.Version = uid()
				}
			}
			return nil
		})
	case "import":
		number, err := strconv.Atoi(q.Value)
		if err != nil || number < 1 {
			return nil, errors.New("enter a request number")
		}
		return a.requestHostedReview(q.Project, q.Repo, number)
	case "start":
		return a.startReview(review{Project: q.Project, Repo: q.Repo, BaseRef: q.Base, HeadRef: q.Head}, true)
	case "sync":
		return true, a.syncReviewHost(q.Project, q.Repo)
	}
	s, err := a.reviewData()
	if err != nil {
		return nil, err
	}
	r := s.byID(q.ID)
	if r == nil || q.Project != r.Project || q.Repo != r.Repo || q.Version != r.Version {
		return nil, errReviewStale
	}
	q.Text = redactReview(strings.TrimSpace(q.Text))
	switch q.Action {
	case "replay":
		return a.reviewReplay(r)
	case "deleteReplay":
		return true, a.changeReview(r, func(cur *review) error {
			if err := a.clearReviewReplay(cur); err != nil {
				return err
			}
			for i := range cur.Checks {
				cur.Checks[i].Frames = 0
			}
			return nil
		})
	case "viewed", "unviewed":
		if !slices.Contains(reviewFiles(r.Diff), q.Value) {
			return nil, errors.New("file is outside this revision")
		}
		return true, a.changeReview(r, func(cur *review) error {
			cur.Seen = slices.DeleteFunc(cur.Seen, func(path string) bool { return path == q.Value })
			if q.Action == "viewed" {
				cur.Seen = append(cur.Seen, q.Value)
			}
			return nil
		})
	case "retry":
		if r.Merged != nil {
			return nil, errors.New("already merged")
		}
		if r.Number > 0 {
			if s.Grants[reviewKey(r.Project, r.Repo)].identity() != r.Host {
				return nil, errors.New("reconnect the original host before retrying")
			}
			return a.requestHostedReview(r.Project, r.Repo, r.Number)
		}
		return a.startReview(review{Project: r.Project, Repo: r.Repo, BaseRef: r.BaseRef, HeadRef: r.HeadRef}, true)
	case "stop":
		return true, a.changeReview(r, func(cur *review) error {
			if stop := a.reviews.jobs[cur.Version]; stop != nil && cur.State == "Reviewing" {
				stop()
				interruptReview(cur, "Cancelled by user")
			}
			return nil
		})
	case "feedback", "note", "resolve":
		if q.Action == "feedback" {
			a.reviews.publishing.Lock()
			defer a.reviews.publishing.Unlock()
		}
		return true, a.changeReview(r, func(cur *review) error {
			if q.Action == "resolve" {
				for i, n := range cur.Notes {
					if n.ID == q.Parent {
						cur.Notes[i].Resolved = !n.Resolved
						return nil
					}
				}
				return errors.New("discussion unavailable")
			}
			if q.Action == "feedback" {
				if cur.State == "Reviewing" || cur.State == "Closed" || cur.Merged != nil {
					return errors.New("wait for a completed review")
				}
				if !slices.Contains([]string{"Helpful", "Incorrect", "Already covered", "Reopen"}, q.Value) {
					return errors.New("invalid feedback")
				}
				if !slices.ContainsFunc(cur.Findings, func(f reviewFinding) bool { return f.ID == q.Parent }) {
					return errors.New("finding unavailable")
				}
				for i := range cur.Findings {
					f := &cur.Findings[i]
					if f.ID != q.Parent {
						continue
					}
					f.Feedback = q.Value
					if q.Value == "Incorrect" || q.Value == "Reopen" {
						if q.Text == "" {
							return errors.New("include evidence for this decision")
						}
						if q.Value == "Incorrect" {
							f.State = "Disputed"
						} else {
							f.State = "Open"
							f.Reopened++
						}
						f.Resolution = q.Text
						if cur.State != "Stale" {
							cur.applyFindings()
							cur.decide()
						}
					}
					q.Text = q.Value + " · " + q.Text
				}
			}
			if q.Text == "" {
				return errors.New("write a note first")
			}
			cur.addNote("You", q.Parent, q.Text)
			return nil
		})
	case "send":
		if r.Outside {
			return nil, errors.New("use host comments for an outside contribution")
		}
		return true, a.sendFindings(r, q.IDs, false)
	case "chat":
		if !reflect.DeepEqual(r.Rules, s.policy(r.Project, r.Repo)) {
			return nil, errors.New("repository permissions changed, review this request again before sending context")
		}
		if q.Text == "" {
			return nil, errors.New("enter a question")
		}
		reply, err := a.generate(ctx, r.Project, "reviewer", a.reviewChat(r, q.Text))
		if err != nil {
			return nil, err
		}
		return true, a.changeReview(r, func(cur *review) error {
			cur.addNote("You", "", q.Text)
			cur.addNote("Reviewer", "", reply)
			return nil
		})
	case "open":
		number, e := a.createReviewRequest(r, q)
		if e != nil {
			return nil, e
		}
		return a.requestHostedReview(r.Project, r.Repo, number)
	case "threads", "replyHost", "resolveHost", "merge", "publish", "description", "changes", "comment", "protection", "protect":
		a.reviews.publishing.Lock()
		defer a.reviews.publishing.Unlock()
		if err = a.revalidateReview(r); err != nil {
			return nil, err
		}
		if q.Action == "merge" {
			if r.State != "Ready" || q.Value != r.Head {
				return nil, errors.New("confirm the current, ready revision")
			}
			if r.Number == 0 {
				err = mergeLocalReview(r)
			} else {
				_, err = a.hostAction(r, q)
			}
			if err != nil {
				return nil, err
			}
			return true, a.changeReview(r, func(cur *review) error { now := time.Now().UTC(); cur.Merged = &now; cur.State = "Merged"; return nil })
		}
		return a.hostAction(r, q)
	}
	return nil, errors.New("unknown review action")
}
func (r *review) addNote(role, parent, text string) {
	r.Notes = append(r.Notes, reviewNote{ID: uid(), Parent: parent, Role: role, Text: redactReview(text), At: time.Now().UTC()})
}

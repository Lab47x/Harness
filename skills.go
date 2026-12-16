package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

type skill struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	From        string `json:"from"`
	Text        string `json:"text,omitempty"`
	Path        string `json:"path,omitempty"`
	Revision    string `json:"revision,omitempty"`
}

func hasSkill(list []string, id string) bool { return slices.Contains(list, id) }
func parseSkill(name, from, content string) skill {
	s := skill{ID: hashID(from + content), Name: name, From: from, Text: content}
	if strings.HasPrefix(content, "---") {
		for _, ln := range strings.Split(content[3:], "\n") {
			if strings.TrimSpace(ln) == "---" {
				break
			}
			k, v, _ := strings.Cut(ln, ":")
			v = strings.Trim(strings.TrimSpace(v), "\"'")
			if k == "name" && v != "" {
				s.Name = v
			}
			if k == "description" {
				s.Description = v
			}
		}
	}
	return s
}
func localSkill(dir string) (skill, error) {
	if filepath.Base(dir) == "SKILL.md" {
		dir = filepath.Dir(dir)
	}
	path := filepath.Join(dir, "SKILL.md")
	st, e := os.Lstat(path)
	if e != nil || !st.Mode().IsRegular() || st.Size() > 160000 {
		return skill{}, errors.New("choose a folder containing a regular SKILL.md smaller than 160 KB")
	}
	b, e := os.ReadFile(path)
	if e != nil {
		return skill{}, e
	}
	return parseSkill(filepath.Base(dir), path, string(b)), nil
}
func (a *App) installed(p Project) []skill {
	list := []skill{}
	_ = a.load("skills", &list)
	home, _ := os.UserHomeDir()
	seen := map[string]bool{}
	for _, s := range list {
		seen[s.ID] = true
	}
	for _, base := range append([]string{home}, p.Repos...) {
		if base == "" {
			continue
		}
		for _, folder := range []string{".agents", ".claude", ".codex"} {
			root := filepath.Join(base, folder, "skills")
			items, _ := os.ReadDir(root)
			for _, item := range items {
				if !item.IsDir() {
					continue
				}
				s, e := localSkill(filepath.Join(root, item.Name()))
				if e == nil && !seen[s.ID] {
					list = append(list, s)
					seen[s.ID] = true
				}
			}
		}
	}
	return list
}

var githubSlug = regexp.MustCompile("^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$")
var revisionPattern = regexp.MustCompile("^[a-f0-9]{40}$")

func skillGet(ctx context.Context, uri string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", uri, nil)
	if err != nil {
		return nil, err
	}
	client := http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	if e != nil {
		return nil, e
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("public collection unavailable (%d)", res.StatusCode)
	}
	b, e := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if int64(len(b)) > limit {
		return nil, errors.New("collection too large")
	}
	return b, e
}
func (a *App) registerSkills(m *http.ServeMux) {
	m.HandleFunc("/api/skills", func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Query().Get("project")
		p, err := a.project(id)
		if err != nil && id != "" {
			fail(w, err)
			return
		}
		if r.Method == "GET" {
			jsonOut(w, a.installed(p))
			return
		}
		var x struct {
			Action, Repo, Path, Revision, ID string
			Item                             skill
		}
		if e := decode(r, &x); e != nil {
			fail(w, e)
			return
		}
		repo := strings.TrimSuffix(strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(x.Repo), "https://github.com/"), "/"), ".git")
		switch x.Action {
		case "browse":
			if !githubSlug.MatchString(repo) {
				fail(w, errors.New("use a public GitHub owner/repository"))
				return
			}
			// Raw GitHub downloads need a commit ID. A Git tree ID does not
			// identify the commit reviewed by the user.
			base := "https://api.github.com/repos/" + repo
			latest, e := skillGet(r.Context(), base+"/commits?per_page=1", 1<<20)
			if e != nil {
				fail(w, e)
				return
			}
			var commits []struct{ Sha string }
			if json.Unmarshal(latest, &commits) != nil || len(commits) != 1 || !revisionPattern.MatchString(commits[0].Sha) {
				fail(w, errors.New("invalid catalogue revision"))
				return
			}
			revision := commits[0].Sha
			data, e := skillGet(r.Context(), base+"/git/trees/"+revision+"?recursive=1", 8<<20)
			if e != nil {
				fail(w, e)
				return
			}
			var tree struct {
				Sha       string
				Truncated bool
				Tree      []struct{ Path, Mode string }
			}
			if json.Unmarshal(data, &tree) != nil || !revisionPattern.MatchString(tree.Sha) || tree.Truncated {
				fail(w, errors.New("invalid catalogue index"))
				return
			}
			list := []skill{}
			for _, node := range tree.Tree {
				if (node.Path == "SKILL.md" || strings.HasSuffix(node.Path, "/SKILL.md")) && node.Mode == "100644" {
					name := filepath.Base(filepath.Dir(node.Path))
					if node.Path == "SKILL.md" {
						name = filepath.Base(repo)
					}
					list = append(list, skill{Name: name, From: repo, Revision: revision, Path: node.Path})
				}
			}
			jsonOut(w, list)
		case "preview":
			if repo == "" {
				s, e := localSkill(x.Path)
				if e != nil {
					fail(w, e)
					return
				}
				jsonOut(w, s)
				return
			}
			if !githubSlug.MatchString(repo) || !revisionPattern.MatchString(x.Revision) || !filepath.IsLocal(x.Path) || filepath.Base(x.Path) != "SKILL.md" {
				fail(w, errors.New("invalid skill location"))
				return
			}
			uri := url.URL{Scheme: "https", Host: "raw.githubusercontent.com", Path: "/" + repo + "/" + x.Revision + "/" + x.Path}
			data, e := skillGet(r.Context(), uri.String(), 160000)
			if e != nil {
				fail(w, e)
				return
			}
			s := parseSkill(filepath.Base(filepath.Dir(x.Path)), repo, string(data))
			s.Revision = x.Revision
			s.Path = x.Path
			s.ID = skillID(s)
			jsonOut(w, s)
		case "install":
			s := x.Item
			if s.Text == "" || s.Name == "" || len(s.Text) > 160000 || s.ID != skillID(s) {
				fail(w, errors.New("preview the selected version first"))
				return
			}
			a.state.Lock()
			defer a.state.Unlock()
			var all []skill
			if e := a.load("skills", &all); e != nil {
				fail(w, e)
				return
			}
			for _, v := range all {
				if v.ID == s.ID {
					jsonOut(w, s)
					return
				}
			}
			if e := a.save("skills", append(all, s)); e != nil {
				fail(w, e)
				return
			}
			jsonOut(w, s)
		default:
			fail(w, errors.New("choose a skill action"))
		}
	})
}
func skillID(s skill) string {
	if s.Revision == "" && s.Path == "" {
		return hashID(s.From + s.Text)
	}
	return hashID(strings.Join([]string{s.From, s.Revision, s.Path, s.Text}, "\x00"))
}

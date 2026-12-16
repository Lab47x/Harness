package main

import (
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Connections are lexical hints, never evidence that a call actually executes.
// Keep a short, revision-bound sample alongside the patch, outside inbox lists.
type reviewImpact struct {
	Trees   []impactTree  `json:"trees"`
	Matches []impactMatch `json:"matches"`
	Limited bool          `json:"limited"`
}
type impactTree struct {
	Repo   string `json:"repo"`
	Commit string `json:"commit"`
}
type impactMatch struct {
	Tree    int    `json:"tree"`
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Symbol  string `json:"symbol"`
	Via     string `json:"via,omitempty"`
	Caller  string `json:"caller,omitempty"`
	Snippet string `json:"snippet"`
}

var impactDeclaration = regexp.MustCompile(`^\s*(?:(?:export|default|pub|public|private|protected|static|async)\s+)*(?:func(?:\s+\([^)]*\))?|function|def|fn|class|interface|type)\s+([A-Za-z_][A-Za-z0-9_]{2,79})\b`)
var impactToken = regexp.MustCompile(`[A-Za-z_][A-Za-z0-9_]*`)

func (a *App) reviewImpact(r *review) *reviewImpact {
	graph := &reviewImpact{}
	p, err := a.reviewProject(r.Project, r.Repo)
	if err != nil {
		return graph
	}
	ref := r.Head
	if r.HeadRef == "WORKTREE" {
		ref = r.Base
	}
	// On hosted changes, include local files only if this exact commit object
	// exists in the project's approved checkout. Never fall back to a branch.
	if ref != "" {
		if sha, e := reviewCommit(r.Repo, ref); e == nil && sha == ref {
			graph.Trees = append(graph.Trees, impactTree{r.Repo, sha})
		} else {
			graph.Limited = true
		}
	}
	for _, repo := range r.Rules.Related {
		if repo == r.Repo || !slices.Contains(p.Repos, repo) || slices.ContainsFunc(graph.Trees, func(t impactTree) bool { return t.Repo == repo }) {
			continue
		}
		if len(graph.Trees) >= 9 {
			graph.Limited = true
			break
		}
		sha, e := reviewCommit(repo, "HEAD")
		if e != nil {
			graph.Limited = true
			continue
		}
		graph.Trees = append(graph.Trees, impactTree{repo, sha})
	}
	terms := reviewTerms(r.Diff)
	for _, header := range strings.Split(r.Diff, "\n") {
		if strings.HasPrefix(header, "@@ ") {
			_, body, ok := strings.Cut(header[3:], "@@ ")
			if match := impactDeclaration.FindStringSubmatch(body); ok && match != nil && !slices.Contains(terms, match[1]) {
				terms = append(terms, match[1])
				if len(terms) >= 12 {
					break
				}
			}
		}
	}
	graph.trace(terms, nil)
	var callers []string
	via := map[string]string{}
	for _, hit := range graph.Matches {
		if hit.Caller != "" && via[hit.Caller] == "" && !slices.Contains(terms, hit.Caller) {
			via[hit.Caller] = hit.Symbol
			callers = append(callers, hit.Caller)
			if len(callers) >= 8 {
				break
			}
		}
	}
	graph.trace(callers, via)
	return graph
}

func (g *reviewImpact) trace(terms []string, via map[string]string) {
	args := []string{"grep", "--no-color", "--no-textconv", "-n", "-I", "-F", "-w", "-p", "-z"}
	initial := len(args)
	for _, term := range terms {
		if len(term) <= 80 {
			args = append(args, "-e", term)
		}
	}
	if len(args) == initial {
		return
	}
	for i, tree := range g.Trees {
		if len(g.Matches) >= 36 {
			g.Limited = true
			return
		}
		output, err := reviewGit(tree.Repo, append(args, tree.Commit, "--")...)
		if err != nil {
			continue
		}
		file, caller := "", ""
		count := 0
		for line := range strings.SplitSeq(output, "\n") {
			row, ok := strings.CutPrefix(line, tree.Commit+":")
			if !ok || len(row) > 600 || !utf8.ValidString(row) {
				caller = ""
				continue
			}
			// Git's NUL format keeps punctuation in a path out of line numbers
			// and prevents a sensitive suffix from being treated as source.
			parts := strings.SplitN(row, "\x00", 3)
			if len(parts) != 3 || !workPath(parts[0]) || len(parts[0]) > 240 || redactReview(row) != row {
				caller = ""
				continue
			}
			if file != parts[0] {
				caller = ""
				file = parts[0]
			}
			snippet := parts[2]
			decl := impactDeclaration.FindStringSubmatch(snippet)
			if decl != nil {
				caller = decl[1]
			}
			for _, symbol := range impactToken.FindAllString(snippet, -1) {
				if symbol == caller || !slices.Contains(terms, symbol) {
					continue
				}
				n, e := strconv.Atoi(parts[1])
				if e != nil || n < 1 {
					break
				}
				g.Matches = append(g.Matches, impactMatch{i, file, n, symbol, via[symbol], caller, snippet})
				count++
				break
			}
			if count >= 8 || len(g.Matches) >= 36 {
				g.Limited = true
				break
			}
		}
	}
}

func (g *reviewImpact) describe(p Project, r *review) string {
	var b strings.Builder
	b.WriteString("\nSampled lexical references. Treat caller names as hints, check contracts and tests, and state coverage gaps.")
	if g.Limited {
		b.WriteString(" Some references were unavailable or truncated.")
	}
	for i, tree := range g.Trees {
		if !slices.Contains(p.Repos, tree.Repo) || tree.Repo != r.Repo && !slices.Contains(r.Rules.Related, tree.Repo) {
			continue
		}
		fmt.Fprintf(&b, "\nReferences in %s at %s:\n", filepath.Base(tree.Repo), tree.Commit)
		found := false
		for _, hit := range g.Matches {
			if hit.Tree != i {
				continue
			}
			found = true
			fmt.Fprintf(&b, "%s:%d:%s", hit.Path, hit.Line, hit.Snippet)
			if hit.Caller != "" {
				fmt.Fprintf(&b, " [near %s]", hit.Caller)
			}
			if hit.Via != "" {
				fmt.Fprintf(&b, " [second hop via %s]", hit.Via)
			}
			b.WriteByte('\n')
		}
		if !found {
			b.WriteString("No usable matches in this sample.\n")
		}
	}
	return b.String()
}

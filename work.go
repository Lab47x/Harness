package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

type workerEdit struct {
	Path   string `json:"path"`
	Before string `json:"before"`
	After  string `json:"after"`
}

type repoTree struct {
	Repo, Base, Head, Branch string
	Files                    map[string]treeEntry
	Paths                    []string
}
type treeEntry struct{ Mode, Hash string }

var errWorkConflict = errors.New("overlapping edits. Inspect the separate thread branches before continuing")
var harnessBranch = regexp.MustCompile(`^harness/[a-zA-Z0-9_-]+/[a-zA-Z0-9_-]+$`)

func workPath(path string) bool {
	if !filepath.IsLocal(path) || !utf8.ValidString(path) || strings.ContainsAny(path, "\\:\x00\n\r\t") || filepath.ToSlash(filepath.Clean(path)) != path {
		return false
	}
	for _, component := range strings.Split(strings.ToLower(path), "/") {
		if component == "" || strings.TrimRight(component, " .") != component || strings.HasPrefix(component, ".git") && component != ".gitignore" && component != ".github" || strings.HasPrefix(component, ".env") || strings.Contains(component, "credential") || strings.Contains(component, "secret") || strings.HasSuffix(component, ".pem") || strings.HasSuffix(component, ".key") || strings.HasSuffix(component, ".p12") {
			return false
		}
		switch component {
		case ".ssh", ".aws", ".netrc", ".npmrc", ".pypirc", "id_rsa", "id_ed25519", "node_modules", ".codex", ".claude", ".agents", "git~1":
			return false
		}
	}
	return true
}

// Only the host issues fixed Git operations. Never materialize project files or
// run checkout filters, project hooks, textconv, or model-supplied commands.
func workGit(ctx context.Context, repo, input string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	flags := []string{"-C", repo, "-c", "core.hooksPath=" + os.DevNull, "-c", "core.fsmonitor=false", "-c", "commit.gpgsign=false", "-c", "user.name=Harness", "-c", "user.email=harness@localhost", "-c", "push.followTags=false", "-c", "push.recurseSubmodules=no", "-c", "http.followRedirects=false", "--no-pager"}
	cmd := exec.CommandContext(ctx, "git", append(flags, args...)...)
	for _, pair := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(pair), "GIT_") {
			cmd.Env = append(cmd.Env, pair)
		}
	}
	cmd.Env = append(cmd.Env, "GIT_TERMINAL_PROMPT=0", "GIT_NO_LAZY_FETCH=1", "GIT_ALLOW_PROTOCOL=https:ssh", "GIT_NO_REPLACE_OBJECTS=1")
	cmd.Stdin = strings.NewReader(input)
	out, err := cmd.StdoutPipe()
	if err != nil {
		return "", err
	}
	if err := cmd.Start(); err != nil {
		return "", err
	}
	b, readErr := io.ReadAll(io.LimitReader(out, 16<<20))
	if len(b) >= 16<<20 {
		cancel()
		_ = cmd.Wait()
		return "", errors.New("repository output exceeds the 16 MiB limit")
	}
	err = cmd.Wait()
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if err != nil || readErr != nil {
		return "", fmt.Errorf("git %s failed", args[0])
	}
	return string(b), nil
}

func workHash(ctx context.Context, repo, ref string) (string, error) {
	s, err := workGit(ctx, repo, "", "rev-parse", "--verify", "--end-of-options", ref+"^{commit}")
	return strings.TrimSpace(s), err
}

func inspectRepo(ctx context.Context, repo, base, branch string) (repoTree, error) {
	tree := repoTree{Repo: repo, Base: base, Branch: branch, Files: map[string]treeEntry{}}
	prefix, err := workGit(ctx, repo, "", "rev-parse", "--show-prefix")
	if err != nil || strings.TrimSpace(prefix) != "" {
		return tree, errors.New("select a local Git repository root")
	}
	ref := "HEAD"
	if branch != "" {
		if !harnessBranch.MatchString(branch) {
			return tree, errors.New("only Harness branches can be amended")
		}
		ref = "refs/heads/" + branch
	}
	tree.Head, err = workHash(ctx, repo, ref)
	if err != nil {
		return tree, errors.New("a committed Git revision is required")
	}
	if tree.Base == "" {
		tree.Base = tree.Head
	}
	listing, err := workGit(ctx, repo, "", "ls-tree", "-r", "-z", tree.Head)
	if err != nil {
		return tree, err
	}
	for _, line := range strings.Split(listing, "\x00") {
		meta, path, ok := strings.Cut(line, "\t")
		if !ok {
			continue
		}
		fields := strings.Fields(meta)
		if len(fields) != 3 {
			continue
		}
		tree.Files[path] = treeEntry{fields[0], fields[2]}
		if workPath(path) && strings.HasPrefix(fields[0], "100") {
			tree.Paths = append(tree.Paths, path)
		}
	}
	return tree, nil
}

func (tree repoTree) sources(ctx context.Context, paths []string) map[string]string {
	sources := map[string]string{}
	if len(paths) == 0 {
		paths = tree.Paths
	}
	left := 90000
	for _, path := range paths {
		if left < 1 || len(sources) >= 20 || ctx.Err() != nil {
			break
		}
		e, ok := tree.Files[path]
		if !ok || !strings.HasPrefix(e.Mode, "100") || !workPath(path) {
			continue
		}
		data, err := workGit(ctx, tree.Repo, "", "cat-file", "blob", e.Hash)
		if err == nil && len(data) <= left && utf8.ValidString(data) && !strings.ContainsRune(data, 0) && !secretLine.MatchString(data) {
			sources[path] = data
			left -= len(data)
		}
	}
	return sources
}

// Each thread gets its own detached worktree and private index pinned to the
// planning commit. The user's current branch, index and dirty files stay intact.
func (tree repoTree) isolate(ctx context.Context, fn func(string) error) error {
	dir, err := os.MkdirTemp("", "harness-work-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	wt := filepath.Join(dir, "work")
	if _, err = workGit(ctx, tree.Repo, "", "worktree", "add", "--detach", "--no-checkout", wt, tree.Head); err != nil {
		return err
	}
	defer workGit(context.Background(), tree.Repo, "", "worktree", "remove", "--force", wt)
	if _, err = workGit(ctx, wt, "", "read-tree", tree.Head); err != nil {
		return err
	}
	return fn(wt)
}

func (tree repoTree) edit(ctx context.Context, sources map[string]string, edits []workerEdit, branch string) (string, error) {
	if len(edits) == 0 {
		return "", nil
	}
	if len(edits) > 50 {
		return "", errors.New("split the proposal into smaller changes")
	}
	modified := map[string]string{}
	for _, edit := range edits {
		path := edit.Path
		if !workPath(path) || !utf8.ValidString(edit.After) || strings.ContainsRune(edit.After, 0) || strings.Contains(edit.After, "[redacted]") {
			return "", errors.New("unsafe path or content in proposed edits")
		}
		current, updated := modified[path]
		source, provided := sources[path]
		if !updated {
			current = source
		}
		e, exists := tree.Files[path]
		if exists && (!provided || !strings.HasPrefix(e.Mode, "100")) {
			return "", fmt.Errorf("cannot edit unread file %s", path)
		}
		if !exists && !updated {
			for other := range tree.Files {
				if strings.EqualFold(other, path) || strings.HasPrefix(strings.ToLower(path), strings.ToLower(other)+"/") || strings.HasPrefix(strings.ToLower(other), strings.ToLower(path)+"/") {
					return "", errors.New("proposed path conflicts with existing file")
				}
			}
		}
		if edit.Before == "" {
			if current != "" {
				return "", fmt.Errorf("%s already exists, use an exact replacement", path)
			}
			current = edit.After
		} else {
			if strings.Count(current, edit.Before) != 1 {
				return "", fmt.Errorf("expected one exact match in %s", path)
			}
			current = strings.Replace(current, edit.Before, edit.After, 1)
		}
		if len(current) > 512<<10 || strings.TrimSpace(current) == "" {
			return "", fmt.Errorf("refused empty or oversized file %s", path)
		}
		modified[path] = current
	}
	var commit string
	err := tree.isolate(ctx, func(wt string) error {
		for path, content := range modified {
			mode := tree.Files[path].Mode
			if mode == "" {
				mode = "100644"
			}
			hash, err := workGit(ctx, wt, content, "hash-object", "-w", "--stdin")
			if err != nil {
				return err
			}
			if _, err = workGit(ctx, wt, "", "update-index", "--add", "--cacheinfo", mode, strings.TrimSpace(hash), path); err != nil {
				return err
			}
		}
		var err error
		commit, err = tree.commit(ctx, wt, branch, "Harness thread")
		return err
	})
	return commit, err
}

func (tree repoTree) commit(ctx context.Context, wt, branch, title string) (string, error) {
	if !harnessBranch.MatchString(branch) {
		return "", errors.New("invalid integration branch")
	}
	snapshot, err := workGit(ctx, wt, "", "write-tree")
	if err != nil {
		return "", err
	}
	current, err := workGit(ctx, wt, "", "rev-parse", tree.Head+"^{tree}")
	if err != nil {
		return "", err
	}
	if snapshot == current {
		return "", nil
	}
	commit, err := workGit(ctx, wt, title+"\n", "commit-tree", strings.TrimSpace(snapshot), "-p", tree.Head)
	if err != nil {
		return "", err
	}
	commit = strings.TrimSpace(commit)
	old := ""
	if tree.Branch == branch {
		old = tree.Head
		active, err := workGit(ctx, tree.Repo, "", "worktree", "list", "--porcelain")
		if err != nil || strings.Contains(active, "branch refs/heads/"+branch+"\n") {
			return "", errors.New("review branch is checked out, cannot update it safely")
		}
	}
	_, err = workGit(ctx, wt, "", "update-ref", "refs/heads/"+branch, commit, old)
	if err != nil {
		return "", errors.New("branch moved, refresh before applying further edits")
	}
	return commit, nil
}

func workDiff(ctx context.Context, repo, from, to string) (string, error) {
	return workGit(ctx, repo, "", "diff", "--no-color", "--no-textconv", "--no-ext-diff", "--no-renames", "--full-index", from, to, "--")
}

func (tree repoTree) combine(ctx context.Context, commits []string, branch string) (Change, error) {
	proposal := Change{Repo: tree.Repo, Base: tree.Base, Branch: branch}
	err := tree.isolate(ctx, func(wt string) error {
		for _, rev := range commits {
			patch, err := workDiff(ctx, wt, tree.Head, rev)
			if err != nil {
				return err
			}
			if _, err = workGit(ctx, wt, patch, "apply", "--cached", "--whitespace=nowarn", "-"); err != nil {
				return errWorkConflict
			}
		}
		rev, err := tree.commit(ctx, wt, branch, "Combine Harness thread changes")
		if err != nil {
			return err
		}
		if rev == "" {
			return errors.New("combined proposal made no change")
		}
		proposal.Head = rev
		diff, err := workDiff(ctx, wt, tree.Base, rev)
		if err != nil {
			return err
		}
		if len(diff) > 160000 {
			diff = diff[:160000] + "\n… See branch for complete diff"
		}
		proposal.Diff = modelRedact(diff)
		return nil
	})
	return proposal, err
}

func (a *App) pushBranch(projectID, repo, base, head, expected string) error {
	project, err := a.project(projectID)
	if err != nil || !slices.Contains(project.Repos, repo) || !harnessBranch.MatchString(head) || !a.canPush(projectID, repo) {
		return errors.New("push requires a repository grant and a Harness branch")
	}
	ctx := a.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	ref := "refs/heads/" + head
	rev, err := workHash(ctx, repo, ref)
	if err != nil {
		return err
	}
	if expected != rev {
		return errors.New("proposal changed since review, inspect the new revision before pushing")
	}
	if _, err = workGit(ctx, repo, "", "merge-base", "--is-ancestor", "--", base, rev); err != nil {
		return errors.New("branch no longer contains the reviewed base")
	}
	raw, err := workGit(ctx, repo, "", "remote", "get-url", "--push", "--all", "origin")
	if err != nil {
		return err
	}
	raw = strings.TrimSpace(raw)
	if strings.ContainsAny(raw, "\r\n") || strings.HasPrefix(raw, "-") {
		return errors.New("expected one push URL")
	}
	if err = a.checkPushURL(projectID, repo, raw); err != nil {
		return err
	}
	_, err = workGit(ctx, repo, "", "push", "--no-verify", "--", raw, rev+":"+ref)
	return err
}

package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

const reviewDiffLimit = 2 << 20

var reviewSensitive = regexp.MustCompile(`(?im)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----|(?:authorization|password|passphrase|token|secret|api[_-]?key)["' ]*[:=][^\r\n]*|https?://[^\s/]+:[^\s/]+@|(?:gh[pousr]_|github_pat_|glpat-|sk-|AKIA)[a-z0-9_\-]{12,}`)

func redactReview(s string) string {
	return modelRedact(reviewSensitive.ReplaceAllString(s, "[redacted]"))
}

type reviewOutput struct {
	buf      bytes.Buffer
	limit    int
	exceeded bool
}

func (b *reviewOutput) Write(p []byte) (int, error) {
	if b.buf.Len()+len(p) > b.limit {
		b.exceeded = true
		return 0, errors.New("output exceeds review size limit")
	}
	return b.buf.Write(p)
}
func (b *reviewOutput) String() string { return b.buf.String() }

func reviewGitEnvironment() []string {
	env := []string{"GIT_NO_REPLACE_OBJECTS=1", "GIT_NO_LAZY_FETCH=1", "GIT_TERMINAL_PROMPT=0", "GIT_ALLOW_PROTOCOL="}
	for _, pair := range os.Environ() {
		if !strings.HasPrefix(strings.ToUpper(pair), "GIT_") {
			env = append(env, pair)
		}
	}
	return env
}

// A hidden file cannot be silently dropped from a successful review. Stop
// before persistence or model submission if the complete patch is unsuitable.
func reviewPatch(diff string) (string, error) {
	if strings.Contains(diff, "\nGIT binary patch\n") || strings.Contains(diff, "\nBinary files ") {
		return "", errors.New("binary changes require manual review")
	}
	entries := reviewFilePattern.FindAllStringSubmatch(diff, -1)
	if len(entries) != strings.Count("\n"+diff, "\ndiff --git ") {
		return "", errors.New("an encoded path requires manual review")
	}
	for _, entry := range entries {
		if !workPath(entry[1]) || !workPath(entry[2]) {
			return "", errors.New("a sensitive or unsupported file requires manual review")
		}
	}
	return redactReview(diff), nil
}
func reviewGit(repo string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	opts := []string{"-C", repo, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + os.DevNull, "-c", "core.quotePath=false"}
	cmd := exec.CommandContext(ctx, "git", append(opts, args...)...)
	cmd.Env = reviewGitEnvironment()
	out := &reviewOutput{limit: reviewDiffLimit}
	cmd.Stdout = out
	e := cmd.Run()
	if out.exceeded {
		return "", errors.New("Git output exceeds review size limit")
	}
	if e != nil {
		if !(len(args) > 1 && args[1] == "--no-index" && cmd.ProcessState != nil && cmd.ProcessState.ExitCode() == 1) {
			return "", fmt.Errorf("git %s failed (%w). Verify the repository, revisions and 2 MiB diff limit", args[0], e)
		}
	}
	return out.String(), nil
}
func reviewCommit(repo, ref string) (string, error) {
	sha, err := reviewGit(repo, "rev-parse", "--verify", "--end-of-options", ref+"^{commit}")
	return strings.TrimSpace(sha), err
}

// A commit can be the tip of several branches. Preserve the actual destination
// shown to the user even when an orchestrator supplied a raw base hash.
func reviewTarget(repo, ref, base string) string {
	symbolic, _ := reviewGit(repo, "rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", ref)
	if branch, ok := strings.CutPrefix(strings.TrimSpace(symbolic), "refs/heads/"); ok {
		return branch
	}
	if current, e := reviewCommit(repo, "HEAD"); e == nil && current == base {
		branch, _ := reviewGit(repo, "branch", "--show-current")
		return strings.TrimSpace(branch)
	}
	return ""
}
func localReviewSnapshot(r *review) error {
	if r.BaseRef == "" {
		r.BaseRef = "HEAD"
	}
	if r.HeadRef == "" {
		r.HeadRef = "WORKTREE"
	}
	base, err := reviewCommit(r.Repo, r.BaseRef)
	if err != nil {
		return err
	}
	r.Base = base
	r.Host = "Local"
	r.Target = reviewTarget(r.Repo, r.BaseRef, base)
	r.Branch = r.HeadRef
	args := []string{"diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--binary", base}
	if r.HeadRef != "WORKTREE" {
		ref := r.HeadRef
		if harnessBranch.MatchString(ref) {
			ref = "refs/heads/" + ref
		}
		r.Head, err = reviewCommit(r.Repo, ref)
		if err != nil {
			return err
		}
		args = append(args, r.Head)
		title, _ := reviewGit(r.Repo, "show", "-s", "--format=%s", r.Head)
		author, _ := reviewGit(r.Repo, "show", "-s", "--format=%an", r.Head)
		r.Author = redactReview(strings.TrimSpace(author))
		r.Title = redactReview(strings.TrimSpace(title))
	}
	diff, err := reviewGit(r.Repo, append(args, "--")...)
	if err != nil {
		return err
	}
	if r.HeadRef == "WORKTREE" {
		r.Title = "Working tree changes"
		r.Author = "You"
		branch, _ := reviewGit(r.Repo, "branch", "--show-current")
		r.Branch = strings.TrimSpace(branch)
		extra, e := reviewGit(r.Repo, "ls-files", "--others", "--exclude-standard", "-z")
		if e != nil {
			return e
		}
		for _, file := range strings.Split(extra, "\x00") {
			if file == "" {
				continue
			}
			d, e := reviewGit(r.Repo, "diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--binary", "--", "/dev/null", file)
			if e != nil {
				return e
			}
			if len(d)+len(diff) > reviewDiffLimit {
				return errors.New("working tree diff exceeds 2 MiB")
			}
			diff += d
		}
		r.Head = reviewHash(base + "\n" + diff)
	}
	r.Diff, err = reviewPatch(diff)
	return err
}
func mergeLocalReview(r *review) error {
	if r.HeadRef == "WORKTREE" {
		return errors.New("commit the snapshot on a branch and review that commit before merging")
	}
	base, err := reviewCommit(r.Repo, "HEAD")
	if err != nil || base != r.Base {
		return errors.New("check out the reviewed base branch before merging")
	}
	branch, _ := reviewGit(r.Repo, "branch", "--show-current")
	status, err := reviewGit(r.Repo, "status", "--porcelain")
	if err != nil || status != "" || r.Target == "" || strings.TrimSpace(branch) != r.Target {
		return errors.New("a clean checkout of the base branch is required")
	}
	if _, err = reviewGit(r.Repo, "merge-base", "--is-ancestor", base, r.Head); err != nil {
		return errors.New("cannot fast-forward. Rebase and re-review first")
	}
	if _, err = reviewGit(r.Repo, "merge", "--ff-only", "--no-edit", "--no-overwrite-ignore", r.Head); err != nil {
		return err
	}
	if tip, e := reviewCommit(r.Repo, "refs/heads/"+r.Target); e != nil || tip != r.Head {
		return errors.New("could not confirm the target branch reached the reviewed commit")
	}
	return nil
}

func runReviewTest(ctx context.Context, r *review, command string) reviewCheck {
	c, out := runReviewContainer(ctx, r, "Test · "+command, 64000, "tar -xf - && exec /bin/sh -ec \"$1\"", command)
	c.Evidence = redactReview(out) + "\n" + c.Evidence
	return c
}

// Stream an immutable archive into a disposable, offline container. No host
// directories, browser profiles or credentials are mounted.
func runReviewContainer(ctx context.Context, r *review, label string, limit int, script string, args ...string) (reviewCheck, string) {
	c := reviewCheck{Name: label, State: "Incomplete"}
	if r.HeadRef == "WORKTREE" {
		c.Evidence = "Commit this snapshot to run an isolated test."
		return c, ""
	}
	if r.Number != 0 || !reviewDockerImage.MatchString(r.Rules.Image) {
		c.Evidence = "Choose a locally available Docker image in review policy."
		return c, ""
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	archive := exec.CommandContext(ctx, "git", "-C", r.Repo, "archive", "--format=tar", r.Head)
	archive.Env = reviewGitEnvironment()
	stdin, e := archive.StdoutPipe()
	if e != nil {
		c.Evidence = e.Error()
		return c, ""
	}
	name := "harness-review-" + uid()
	flags := []string{"run", "--rm", "--name", name, "-i", "--pull=never", "--network=none", "--read-only", "--user=65534", "--security-opt=no-new-privileges", "--cap-drop=ALL", "--pids-limit=128", "--cpus=2", "--memory=1g", "--tmpfs", "/tmp:rw,exec,size=512m", "--workdir", "/tmp", "--env", "HOME=/tmp", "--entrypoint", "/bin/sh", r.Rules.Image, "-ec", script, "review"}
	test := exec.CommandContext(ctx, "docker", append(flags, args...)...)
	out := &reviewOutput{limit: limit}
	test.Stdin = stdin
	test.Stdout = out
	if label != journeyName {
		test.Stderr = out
	}
	if e = archive.Start(); e != nil {
		c.Evidence = e.Error()
		return c, ""
	}
	e = test.Run()
	stdin.Close()
	archiveErr := archive.Wait()
	if ctx.Err() != nil || out.exceeded {
		kill, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		_ = exec.CommandContext(kill, "docker", "kill", name).Run()
		c.Evidence = "Test output exceeded the size limit."
		if ctx.Err() != nil {
			c.Evidence = ctx.Err().Error()
		}
		return c, ""
	}
	if e != nil {
		c.State = "Failed"
		c.Evidence = e.Error()
	} else if archiveErr != nil {
		c.Evidence = "Archive unavailable"
	} else {
		c.State = "Passed"
		c.Evidence = "Exit code 0"
	}
	return c, out.String()
}

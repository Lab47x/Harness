# Reviewing changes in Harness

Open **Pull requests** in the sidebar for local Git changes, GitHub.com pull requests and GitLab merge requests. GitLab.com and HTTPS self-managed GitLab installations are supported. These are the three review options in this release.

**You decide whether to merge.** A review marked **Ready** has met the [merge policy](adr/0005-configurable-merge-policy.md) for one revision. The host can still refuse the merge. Harness never merges automatically.

## Start a local review

1. Create or open a **Coding** project. In **Project settings**, add each local Git checkout under **Git repositories**, one absolute path per line. Start with a repository that has a commit. A [local review](adr/0001-support-local-code-review.md) works without a remote.
2. In **Settings → Models & providers**, enable a provider for **Reviewer**, select a model and save. Rank 1 runs first. Enable **Local models only** if your project must use local models. Choosing **Local** as the Git host controls repository access separately from model selection.
3. Open **Pull requests → New review** and choose the repository. Set **Compare from** to a base commit or branch. Choose **Working tree** or **Branch or commit**, then **Start review**.
4. Open **Overview** and expand each result to inspect its evidence. If a reviewer is unavailable, fix the provider settings and choose **Re-review**. This runs a fresh review of the current revision.

For example, to inspect uncommitted work, compare `HEAD` with **Working tree**. This includes tracked changes and untracked files outside Git’s ignore rules. Changing that snapshot invalidates the result. To run local tests or merge, commit the work on a branch and review that branch against its intended base, such as `main`.

The orchestrator requests a review automatically when it combines a proposal. **Review changes** in a coding task opens the inbox.

## Set the policy

Open **Repository settings** from the inbox or select a repository row. Settings belong to the selected project and checkout. A shared checkout can have different settings in another project. Review the effective requirements before selecting **Save rules**. Saving repository settings invalidates outstanding approvals, including when you change a grant.

| Setting | Initial value | Effect |
| --- | --- | --- |
| Required checks | Classification, Code review, Security review | Each can be made optional. Harness still requests all three assessments. |
| Blocking findings | P0 and P1 | P0 covers serious harm, P1 confirmed defects and P2 advisory improvements. Select any combination. An open finding at a blocking priority prevents readiness, even from an optional check. |
| Highest allowed risk | Critical | Lower the ceiling to block changes above it. A High risk change can pass classification. |
| Minimum confidence | 0 | Choose 0–5. Harness uses the lowest rating across the three assessments. An incomplete assessment contributes zero. |
| Automatic fixes | 2 | Set 0–10 attempts for the orchestrator’s own local proposals. Zero pauses automatic repairs. |
| Review strictness | Standard | Standard, Thorough and Extra guide the reviewer. Model effort is configured separately. |
| Approved tests | None | Every listed test must pass. Enter up to 20, one per line. |

Classification covers intent, affected components, risk and coverage needs. Code review and security review then run independently in parallel. A documentation change still gets a security assessment. An interrupted, invalid or missing result cannot satisfy a required check. A high confidence score cannot override a failure.

Under **Standards, related repositories and tests**, describe path-specific conventions and the repository’s threat model. Select only related repositories whose source may be shared with the reviewer. Harness samples caller references at their local `HEAD` when the review starts. Keep these checkouts current. Re-review to refresh the sampled commits.

### Choose test evidence

- **Local commits** use approved shell commands. Choose a preinstalled Docker image with `/bin/sh`, `tar` and the required tools and dependencies. Harness streams a Git archive into a disposable container with no network or mounted checkout. It does not pull images. Each command runs separately with a five-minute timeout. Missing prerequisites or a working-tree snapshot leave the test unsatisfied.
- **Hosted changes** use exact CI check or job names for the reviewed commit. GitHub uses check runs and commit statuses. GitLab requires a matching head pipeline. Pending, missing or unsuccessful results block readiness. Sync to refresh results after CI finishes.
- **One test list serves both paths.** Each entry is a shell command locally and a CI name on the host. Review this list carefully before switching paths. Keep tokens and credentials out of commands and review settings.

### Require a browser journey on a local commit

Use this check to exercise committed static HTML, JavaScript and CSS with synthetic data. The check runs on demand alongside the other local review tests. Dynamic backends, external services, signed-in accounts and production browser profiles are unavailable inside the test. Hosted reviews continue to use the required CI names.

1. Provide a trusted, preinstalled Linux Docker image with `/bin/sh`, `tar`, Node, the `playwright` module and its matching Chromium. Make the module resolvable from `/tmp`, for example with `NODE_PATH` in the image. The browser and its dependencies must be accessible to UID 65534. Prefer an image pinned by digest. Harness does not pull images.
2. In **Repository settings → Standards, related repositories and tests**, enter that image under **Local Docker image**, then select **Require a browser journey for local commits**.
3. Enter a repository-relative path such as `public/index.html`. Supply one to eight steps. Use `click` with a unique CSS selector or `expect` with exact visible text. End with an expectation.

```text
click #continue
expect Welcome
click button[data-action="finish"]
expect All done
```

4. Optionally enable local screenshot recording. Save the rules and start a fresh review of a committed branch. The page and assets come from the reviewed commit, with a 4 MiB limit per served file. A failed step or unavailable runtime keeps the local review blocked. Expand **Browser journey** to inspect the last successful step.
5. In **Overview**, choose **Replay** to inspect the initial page and a frame after each completed step. Advance manually or press **Play**. These JPEG frames stay in the local app data directory, outside model requests and host comments. They can include sensitive text even with form masking. **Delete recording** removes the images and retains the test result. Starting a fresh review of the same change replaces the recording. A replay is a sequence of checkpoints, so brief transitions between them can be missed.

The included fixture runs with `node tools/review-journey-test.mts` in disposable Chrome. To test the complete Docker path, set `HARNESS_TEST_REVIEW_IMAGE` to your approved local image name and run `go test -count=1 -run '^TestReviewBrowserContainer$' .`.

## Connect a Git host

Use **Repository settings → Git host** on the project checkout. For GitHub, enter `owner/repository`. For GitLab, enter `group/project` or a nested group path and use `https://gitlab.com` or the HTTPS base URL of your installation. Omit `.git` and API suffixes. Enter the access token in the token field. Harness stores it in the system keychain. Leaving the field blank keeps the saved token for that connection.

Start with read access and leave posting grants off. The host account and token must allow each requested operation in addition to the Harness grant.

- For GitHub, start with access to [pull requests and contents](https://docs.github.com/en/rest/pulls/pulls). Include read access to checks and [commit statuses](https://docs.github.com/en/rest/commits/statuses) for CI. Comments and request creation need write access to pull requests, reporting needs write access to commit statuses, and merging needs write access to contents. Creating [rulesets](https://docs.github.com/en/rest/repos/rules) requires administration write permission.
- For GitLab, use a token accepted by the API for that project. The [token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/) distinguish `read_api` from broader `api` access for writes. Project roles and branch rules still apply.

Use **Open request** to review a specific number, including one outside your filters. **Sync requests** imports matching open requests. **Monitor every 3 minutes** polls while Harness runs and the computer is awake. By default, discovery is limited to the connected account’s own requests. Enable **Other contributors** and **Include drafts** separately. Filters accept comma-separated glob patterns for target branch, author, label and file. A matching file triggers review of the whole patch.

| Grant | What it allows |
| --- | --- |
| Push Harness branches | Push a Harness proposal to the approved `origin` using the local Git credentials. |
| Open and edit requests | Combine with push permission for **Push and open request**. Check the target branch, title and description before submitting. Editing a description also needs the feedback grant and an internal request. |
| Publish feedback | **Automatically posts** a summary and eligible inline findings when a hosted review finishes. Also allows comments, replies, thread resolution and requests for changes. |
| Report check results | **Automatically posts** the three assessment statuses for the reviewed revision. |
| Allow manual merge | Enables your hosted merge decision on a ready revision. |
| Manage GitHub rules | Makes a separate, branch-specific ruleset confirmation available. Saving the grant alone creates no rule. |

### Delivery and protection

**Overview** shows delivery errors separately from the review decision. **Publish results** retries granted delivery. Harness checks its own existing summary and finding markers before posting. After a timeout, inspect the host before repeating a manual request, push, comment or merge. On GitHub, **Request changes** submits a review. On GitLab, it posts a note.

The reported names are `Harness / Classification`, `Harness / Code review` and `Harness / Security review`. These are individual results. The in-app policy also evaluates risk, minimum confidence, priorities and tests. Three green statuses alone need not mean **Ready**.

- **GitHub** — Choose **Check protection** to inspect active rules. Creating a ruleset requires monitoring, reporting, other contributors, drafts, no filters, at least one required check and a completed review without incomplete checks. Confirm the target branch by typing its name. Harness declines creation when it detects existing Harness requirements or a merge queue. Created rules require the selected status names with an up-to-date branch. They do not pin the publisher. Review [allowed sources and bypasses](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) and [which commit GitHub evaluates](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks). Keep **In-app only** as the assurance level until you verify coverage independently. An offline machine or unsupported patch can leave a required status pending.
- **GitLab** — Harness reports [external commit statuses](https://docs.gitlab.com/ci/ci_cd_for_external_repos/external_commit_statuses/) as jobs on a matching pipeline. **Check protection** reads whether successful pipelines are required. GitLab’s [external merge request status checks](https://docs.gitlab.com/user/project/merge_requests/status_checks/) have separate configuration. Harness does not install them.
- **Local Git** — The policy applies within Harness. Other Git clients can still merge independently.

## Investigate and resolve findings

1. Filter **Inbox** by project, repository, author, branch, risk, state, age or unresolved findings. Use **Findings** to search across changes or narrow the list to Security review.
2. In **Overview**, choose **Walk through changes**. The guide prioritises files with open blocking findings, then other findings, matching references and patch size. Use **J** and **K** to move between files. **Viewed · next** remembers your place on this review and moves to the next unseen file. Mark a file unviewed to revisit it. This personal checklist has no effect on readiness.
3. **Impact** shows possible callers and a second level of references across the sampled commits. Select a changed file to inspect the diff. Open a finding’s file and line, then select lines and choose **Ask reviewer** or **Add note**. **Discussion** holds private notes and chat. **Refresh threads** loads hosted discussions. **Reply on host** publishes externally.
4. **Send selected** or **Send all blockers** passes feedback to the project orchestrator. Local blockers are also delivered automatically. Automatic fixes are limited to the orchestrator’s own local proposal branches. For outside contributions, send feedback on the host.
5. Re-review after a fix. A changed file or a passing test alone leaves a finding open. The reviewer must identify evidence for **Fixed** or **Obsolete** on a new revision. Recurring findings can reopen. Marking a finding **Incorrect** requires evidence and disputes it. **Helpful**, **Already covered** and resolving a discussion do not remove a blocker. **Propose rule** opens editable standards for your approval.
6. Inspect **History** for the previous revision, policy and checks. If a repair stalls or reaches the attempt limit, the unresolved blocker remains. Inspect the task, resolve the issue and re-review.

## Decide whether to merge

Confirm the target and exact revision in **Merge**. Harness rechecks the revision and refuses stale results. For local changes, check out the intended base branch with a clean working tree at the reviewed base commit. Harness supports fast-forward merges only. If the histories diverge, reconcile them and review the new revision. For hosted requests, Harness checks host mergeability, draft state and required CI results and submits the reviewed head SHA. A changed head requires a new review.

## Limits and the Greptile reference

Harness uses the project’s configured reviewer. Greptile’s [review interface](https://www.greptile.com/docs/code-review/review-interface) and [review summaries](https://www.greptile.com/docs/code-review/first-pr-review) informed the workflow. Scores and findings depend on your model. Harness does not reproduce Greptile’s scoring or [automatic approvals](https://www.greptile.com/docs/code-review/auto-approve-prs).

- Review inputs are bounded. Patch and host response limits are 2 MiB. Binary patches, sensitive paths and unsupported filenames can require manual review. Hosted reviews read patch data and selected source files without checking out contributor code. The [cross-repository context](https://www.greptile.com/docs/code-review/cross-repo-context) map follows names in the patch and nearby declarations across up to nine committed trees, with at most 36 reference lines. The main tree uses the reviewed commit if available locally, or the base commit for working-tree reviews. Related commits stay pinned for that review’s discussion. Text matches can be unrelated, and dynamic calls can be absent.
- The [security review](https://www.greptile.com/docs/security-review/overview) in Harness is a model assessment. Configure scanners as required tests where needed. Security finding details stay out of generated host comments. Pattern-based redaction can miss secrets. Treat local review records, provider inputs, chat and exports as sensitive.
- Harness stores [feedback](https://www.greptile.com/docs/code-review/training-the-learning-system) and user-approved standards without training a model. Local commands, configured static-page journeys and CI results supply runtime evidence. The journey uses explicit steps and optional local still frames. Full application provisioning, generated test plans and continuous [TREX-style](https://www.greptile.com/docs/trex/overview) video capture are outside this check.
- **Analytics** covers the filtered local inbox. It shows review and merge times, severity, fixes, reopenings and feedback. Coverage counts changes with results for all three assessments, including changes requested. **Export filtered data** downloads JSON. These figures describe imported and local reviews, with a narrower scope than [organisation-wide analytics](https://www.greptile.com/docs/account/analytics).

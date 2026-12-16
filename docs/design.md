# Harness design

**Phase one is the desktop app.** The [local desktop decision](adr/0004-local-desktop.md) defers the marketing site and Harness user accounts to phase two. The protected website login vault remains part of phase one. The [setup guide](../README.md) describes the implemented preview. The workflow below records the target design, including capabilities still in development.

The user gives a project an outcome, follows the work across parallel threads and reviews the result. A result might be a code change, an image or a video uploaded to a particular channel. The app should stay quick to open and responsive while work is running.

## Confirmed workflow

1. Open a project in a lightweight cross-platform desktop app. Each project has one ongoing orchestrator conversation, its own memory, schedules and browser sessions. Coding projects support multiple repositories. Two projects can use the same repository. See [project identity](adr/0002-projects-and-repositories.md).
2. Connect installed coding tools, direct APIs or local model servers. Choose a model and effort independently for the orchestrator, threads and reviewer. Show which of Medium, High and Extra the selected model supports.
3. Give the orchestrator a task or let a project schedule start it. The orchestrator launches parallel workers automatically. Each has a conversation and isolated edits. Inspect, steer or stop a worker individually. The orchestrator combines compatible changes.
4. Open the project browser on demand for testing and web access. Users and authorised agents can interact with it. Agents need approval to access sites.
5. Let agents make isolated edits and run approved tests. Grant push, pull request creation and review comment permissions per repository. Pause for destructive operations and work outside the project.
6. Follow the selected repositories in one review inbox. The orchestrator automatically requests review of its own changes. Enable monitoring of other contributors' pull requests separately for each repository.
7. The reviewer recommends fixes in GitHub comments for a connected pull request. For a local change, findings go directly to the orchestrator. The orchestrator addresses findings on its own work and requests another review until the change is ready. The user makes the merge decision. See [local review](adr/0001-support-local-code-review.md).

The skills browser supports searching personal and project skills, previewing them, enabling them per project, invoking them by name and importing them from folders or Git repositories. It also includes a searchable public catalogue. See the [glossary](../GLOSSARY.md) for the terms used here.

## Media and account requirements

- Support image generation and video editing in projects. The reference workflow researches a channel, creates a video, writes its title, description and tags, creates its thumbnail and uploads it to YouTube as **Unlisted**.
- The user already works in a signed-in browser. Access to that browser is central to the workflow. A publishing API must not be a prerequisite for preparing the work or handing it to the user in that session.
- Support workflows for Instagram, LinkedIn and additional destinations. Visibility and publishing options vary by destination.
- Include a secure password manager with manual entry and import from Chrome and other sources. Let the user grant multiple projects access to a saved login. See [saved logins and browser sessions](adr/0003-saved-logins-and-browser-sessions.md).
- Protect sensitive information across storage, model requests, browsing, scheduling and imports. See [login safeguards](accounts.md) and [creative workflow](media.md).

## What Claude Code remembers

Claude Code offers two kinds of persistent memory that matter for this design.

| Scope | What a new session gets |
| --- | --- |
| [Code Project](https://code.claude.com/docs/en/claude-projects) | A continuing coordinator delegates to separate threads. Cloud threads start with project instructions and a shared `MEMORY.md` index. They open individual notes as needed. Threads running on a local computer receive project instructions but start without the cloud memory files loaded. |
| [Local repository](https://code.claude.com/docs/en/memory) | Local auto memory is shared by worktrees and subdirectories of the same repository on that machine. It has its own index. Repository instructions in `CLAUDE.md` are a separate source of context. |

Consider a shared library used by two projects. A build command from the library's own instructions applies in both. A decision to delay a release in one project should stay in that project. If both use a local coding tool, its repository memory could cross that boundary. The project decision below determines how to handle this.

## Other reference behaviour

- [Claude Code Desktop](https://code.claude.com/docs/en/desktop) supports both local previews and external sites. Users grant agent access by site. A separate browser profile for each project is an additional requirement for this harness.
- [Claude Code's local scheduler](https://code.claude.com/docs/en/desktop-scheduled-tasks) can catch up once after missed runs. [Cloud schedules](https://code.claude.com/docs/en/routines) can run while the computer is off. A local background helper would still need the computer awake.
- [GitHub's review API](https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request) accepts the exact commit reviewed. Without it, GitHub uses the latest commit, which can change while a review is in progress.

## Workspaces and review

Coding and Creative have distinct workspaces. Coding brings the conversation, thread progress, files, changes and review results together. Creative centres on a source folder or online resources, a chat and an in-app preview. Edits are requested through language. The orchestrator does the editing. Both workspaces share the scheduling, permission, provider and memory features.

Reviews must provide the functionality of Greptile's review experience within the harness. The [review design](reviews.md) maps the reference features to the requested workflow, including a [user-configurable merge policy](adr/0005-configurable-merge-policy.md).

## Design tree

The first round settled the middle column. The last column shows which choices each decision opens up.

| Decision | Agreed direction | Follow-up decisions |
| --- | --- | --- |
| 1. App and execution | Cross-platform desktop | Supported systems, launch and idle resource targets, background work, missed runs |
| 2. Project scope | Ongoing conversation spanning one or more repositories | Who saves memory, what each worker reads, how to isolate overlapping projects |
| 3. Models | Installed coding tools, direct APIs and local model servers, configurable by role | Provider coverage, unavailable effort levels, usage limits and fallback |
| 4. Delegation | Visible, steerable parallel workers with isolated edits | Concurrency, conflicting edits, how to group changes into pull requests |
| 5. Browser | An on-demand panel with a persistent profile per project | Site access, simultaneous use by multiple threads, clearing saved state |
| 6. Reviews | Selected repositories, optional monitoring of outside work, human merge | What qualifies as ready, how to handle new commits during review, when to pause a repeating review |
| 7. Permissions | Repository-specific grants for external actions | Approval prompts, unattended jobs, failed or revoked GitHub access |
| 8. Skills | Search and import personal, project and public skills | Catalogue sources, activation, conflicting names and trust for bundled tools |
| 9. Media | Image generation, video editing and channel research | Media providers, rendering, preview and reusable workflows |
| 10. Publishing | Signed-in browser, starting with YouTube, Instagram and LinkedIn | Channel selection, publishing approval, visibility and retry behaviour |
| 11. Password manager | Add and import reusable sign-ins | Storage, project access, session isolation and unlock behaviour |

## Round two decisions

| Question | Agreed direction |
| --- | --- |
| 9. Password manager | Support both a built-in local vault and external password managers. See [account controls](accounts.md). |
| 10. Account use | Approve a site and account for a specific project. Reuse an authorised session, pause for sign-in or account changes and block agent access on revocation. |
| 11. Browser access | Keep project profiles isolated. Allow explicit pairing of an existing Chrome or Edge tab, with visible controls to take over and disconnect. |
| 12. Projects | Separate Coding and Creative workspaces. |
| 13. Media | Connect local or online sources. Preview images and videos, then dictate changes. Keep the manual editing controls out of the workspace. See the [sample workflow](media.md). |
| 14. Publishing | Prefer the signed-in browser, limit automation to authorised actions, hand control to the user for restricted steps and require separate approval for public posts. |
| 15. Desktop | Target macOS 14+, Windows 11 and current Linux desktops with system webviews. Aim for a usable home screen in under two seconds on the development Mac. Measure launch, idle CPU and memory separately from browser and model use. |
| 16. Schedules | Optional local background helper, one catch-up per schedule after sleep, skip overlapping runs and hold sensitive steps for approval. |
| 17. Memory | Start each thread with editable instructions and an index of relevant notes. Allow the orchestrator to record decisions. Provide history, undo and a switch for learning. Keep memory separate from credentials. |
| 18. Usage | The orchestrator follows the user's strictly ranked list of approved providers. |
| 19. Review | Built-in Greptile-style reviews. Classification, code review and security review are required by default, with the user controlling the merge policy. |
| 20. Catalogue | Search public [Anthropic](https://github.com/anthropics/skills), [OpenAI](https://github.com/openai/plugins) and [Vercel](https://github.com/vercel-labs/agent-skills) collections and user-added sources. Preview, pin and enable a specific version. Skills inherit the project's permissions and cannot grant new ones. |

An early desktop test should open the same origin under two different project profiles, then restart and check that the accounts remain separate. The app uses the system webview for its own interface and a dedicated Chromium profile per project for browsing. If a platform cannot open that profile, the app reports an error.

## Round three decisions

| Choice | Agreed direction |
| --- | --- |
| 21. Review experience | Build [the review features](reviews.md) into the harness with the user's models. Include additional Git hosting services alongside GitHub and local Git in the first release. |
| 22. Passing a review | Users choose their required results, severity cutoffs, tests, confidence thresholds and automatic fix limits. |
| 23. GitHub enforcement | Enforce in the harness and offer repository-level GitHub protection after confirming coverage of every affected PR. |
| 24. Dictation | Include [multilingual dictation](dictation.md) throughout the app for every user, with configurable keyboard shortcuts. |
| 25. Fallback providers | Follow the user's exact ranking. Never reorder providers for price, latency or model preference. Keep data restrictions and spending limits in force. Record each change and its reason. When the list is exhausted, pause. |
| 26. External managers | Use browser extensions for a private sign-in handoff alongside the built-in vault. |

## Final decisions

| Question | Agreed direction |
| --- | --- |
| 27. Git hosts | Cover GitHub, GitLab.com, self-managed GitLab and local Git in the first release. Display the [available enforcement options](reviews.md) for the actual account. |
| 28. Speech processing | Use on-device recognition by default with optional approved cloud providers. Start the recogniser on demand and keep no raw audio history by default. |
| 29. Merge policy | Require all three checks initially. Let authorised users configure which checks are required per repository as well as how they pass. |

## Preview boundaries

The [coding guide](models.md) covers ranked fallback, request caps and isolated Git changes. The [project guide](projects.md) covers scopes, memory, skills and scheduling. A single local process remains alive for background work when requested. Personal skill files are discovered locally. Importing a skill loads its instructions and omits executable scripts.

The [browser](accounts.md) pairs individual documents. Users can share a previewed excerpt or grant time-limited access to inspect a local page or read an approved site. The [creative workflow](media.md) can upload Unlisted videos through the signed-in Studio dashboard with a separate grant. [Optional connectors](social.md) publish LinkedIn text posts and Instagram Reels with developer credentials and explicit approval for each post. Other destinations use a manual handoff. General browser control and automatic sign-in remain outside this build. The [review guide](reviews.md) describes host permissions, review evidence and the limits of the Greptile comparison.

## Cases to test against the design

- Two workers change the same function. The orchestrator needs to identify the conflict before presenting a combined result.
- A reviewer finishes after a newer revision arrives. The user needs to know which revision was reviewed.
- A connected pull request loses GitHub access. The orchestrator needs to distinguish a failed comment from a successfully delivered local finding.
- A scheduled job falls due during sleep and the previous run is still active on wake. The project needs a predictable outcome and a record of what ran.
- One Google account owns two YouTube channels. The signed-in channel changes after the user approves a video.
- A project loses access to an account while an agent has its signed-in page open.
- A provider times out after a remote operation. Reconcile the operation before following the ranked list so a switch does not repeat the upload or create a duplicate charge.
- A user finishes dictating a review comment after switching to another project. Keep the draft with the original review and never post it automatically.

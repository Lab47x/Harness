# Harness

Harness is a desktop workspace for delegating coding tasks, reviewing changes and producing media by instruction. It opens directly into a local project without a Harness account.

**Beta · Personal use only.** [The licence](LICENSE) permits individual, noncommercial use, modification and free sharing under the same terms. Business use, paid client work and monetised channels require separate permission. Harness is source-available. Third-party components retain their own licences.

[Download a desktop build](https://github.com/Lab47x/Harness/releases) or [build from source](#build-and-test-from-source).

## Open the app

| Platform | Instructions |
| --- | --- |
| macOS 14 or later on Apple silicon | Extract the Mac zip. Open `Harness.app`. The development build has an ad hoc signature and has not been notarised by Apple. |
| Windows 11 x64 | Extract the Windows zip. Open `Harness.exe` with Microsoft Edge WebView2 installed. This build is unsigned. The included `Verify.ps1` runs an optional startup check in a temporary workspace. |
| Linux x64 | Extract the Linux archive and run `./Harness` on a desktop with GTK 3 and WebKitGTK 4.1. A Secret Service key store is needed for credentials. |

Keep the included `extension` folder in a stable location if you plan to pair browser tabs. When upgrading from beta.1, update the unpacked extension to the included version 0.4.0, reload it in Chrome or Edge and [pair your tab again](docs/accounts.md#pair-one-existing-tab). You can use the rest of the app without loading the extension.

## First task

1. Choose **Coding → Create project**. Give the project a name, select one or more local Git checkouts and enter any standing instructions. Start with a clean example repository that has an initial commit.
2. Choose **Orchestrator** below the input. Enable a signed-in CLI, an API or a local server. Set models, effort and fallback order for the orchestrator, threads and reviewer. All providers start disabled. For a first run, one provider can serve all roles.
3. Try “Read the README and explain how to run the project.” Open a thread to inspect the result. Then ask for a change. Harness builds proposals on local branches from committed files. It leaves unsaved and uncommitted edits out of the task.
4. Open **Pull requests** for the checks. The three required checks start enabled. Decide which findings, tests and confidence levels should block a merge in **Repository settings**. Only grant external permissions you intend to use. You make the merge decision.
5. For a media task, switch to **Creative** and create a separate project. Choose a folder of clips, configure the creative project's model and ask for a cut. Pause the preview at the desired moment and describe a revision. For authorised YouTube Studio automation, choose [YouTube → Attach to next video](docs/media.md#upload-an-unlisted-video-through-your-browser) before sending the task.

## Guides

| Area | What the guide covers |
| --- | --- |
| [Models and coding](docs/models.md) | Codex, Claude Code, APIs, local models, effort, ranked fallback, request limits, worker isolation and follow-ups |
| [Reviews](docs/reviews.md) | Local Git, GitHub, GitLab.com and self-managed GitLab, classification, code and security checks, suggested fixes, host grants, enforcement and merge |
| [Creative](docs/media.md) | Channel research, reusable workflows, source analysis, image generation, FFmpeg, playhead edits, versions, thumbnails and export |
| [Optional social publishing](docs/social.md) | LinkedIn text posts, Instagram Reels, developer credentials and per-post approval |
| [Browser and logins](docs/accounts.md) | Dedicated browser profiles, pairing a tab, selected text, time-limited local checks, external managers, vault setup, CSV import and revocation |
| [Dictation](docs/dictation.md) | Local multilingual Whisper setup, optional cloud transcription, shortcuts, vocabulary, snippets, cleanup and undo |
| [Projects and schedules](docs/projects.md) | Project memory, installed and public skills, scheduled runs and local background execution |
| [Product decisions](docs/design.md) | Requirements, reference research and boundaries of this build |
| [Validation](docs/validation.md) | Checks already performed, the Windows smoke test and areas needing real devices or accounts |

## Before using real accounts

- Use a test repository and synthetic logins first. The vault has automated tests but has not had an independent security audit. It requires both your passphrase and the device key. There is no cloud recovery. Keep your existing password manager and avoid using the preview as your only copy.
- Password imports use plaintext CSV exports. Keep exports out of project folders. Remove them after verifying the import. Never paste credentials into a task, a memory note or a skill.
- Project records, transcripts, review data, media and local browser profiles are separate from the encrypted credential vault. They can contain sensitive information. Protect the device and backups. Model requests may include repository text, conversation history, research and approved skills. Automatic filtering cannot recognise every secret.
- **Local models only** restricts model routing. Enabling Git host operations, browsing the public skills catalogue, importing an online resource and downloading a speech model are separate network choices.
- YouTube Studio uploads require a separate, time-limited grant for an exact channel on the paired browser tab. The beta supports Unlisted only. Anyone with the link can watch. The browser adapter was tested with simulated Studio pages. Check the result on the channel. LinkedIn and Instagram drafts stay local unless you choose a browser handoff or explicitly approve a post through an optional connector.

## Build and test from source

Use Go 1.26 or later, Git and the native build tools for the target OS. macOS needs Xcode command-line tools including Swift. Windows builds use Git Bash and PowerShell. The desktop shell uses Wails v2 and the system webview. The checked-in frontend assets can be used without Node. For UI development and tests use Node 24, as in CI, or Node 22.18+ with [built-in TypeScript support](https://nodejs.org/api/typescript.html).

For a source build on Ubuntu 24.04, install `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`, `pkg-config` and a C compiler.

```sh
go test ./...
./build.sh
```

The archive appears in `dist/`. Run `Harness -verify-ui` using the packaged executable to check that the native webview reaches the composer and exits. This check creates a temporary app data directory. It does not access a microphone or sign in.

### Edit the TypeScript sources

The desktop frontend, browser extension, review runner and development tools use strict TypeScript. Go embeds the checked-in web assets and review runner. The desktop build and installed app need no Node or TypeScript installation.

| Edit | Runtime |
| --- | --- |
| [Desktop modules](src/web/) | ES modules in `web/` |
| [Browser extension](src/extension/) | Classic scripts in `extension/` |
| [Review runner](src/runner/review_journey.cts) | CommonJS in `review_journey.cjs`, executed inside the review container |
| [Development tools](tools/) | Node executes the `.mts` files directly |

1. Run `npm ci --ignore-scripts` after checkout or a lockfile change.
2. Edit the source and run `npm run generate`. When adding an icon, run `npm run assets` to regenerate both scripts and icons.
3. Run `npm run typecheck` to check the Node tools and compare fresh desktop, extension and review runner compilations, icons and licences with the checked-in outputs. This command never rewrites them. Commit both source and generated output in the same PR.

For example, [Dictation cleanup](src/web/voice-text.ts) produces `web/voice-text.js`. Run `node --test tools/voice-test.mts` to exercise the shipped module. Use relative `.js` imports between web modules. The [generator](tools/typescript.mts) compiles outside the packaged directories and checks for stale or unexpected scripts. Keep TypeScript, fixtures and source maps outside the embedded `web/` directory.

The [desktop transport](src/web/transport.ts) keeps the session token private to requests. The [Studio grant decoder](src/web/studio-grant.ts) checks Project browser status. Run `npm run test:modules` for the desktop and extension tests, and `go test -run TestStudioGrantHTTPStatus .` for the matching Go handler. The Node tests use `#web/` imports to check TypeScript source types and execute the generated JavaScript.

Edit the [paired tab popup](src/extension/pair.ts) under `src/extension/`. The packaged `extension/pair.js` runs as a classic script. Keep Chrome types scoped to the extension and keep the worker and injected functions independent of desktop code. Run `node --test tools/extension-test.mts` for the synthetic tab and permission checks.

Run the main checks with the following commands.

```sh
npm ci --ignore-scripts
npm test
npm run test:studio
npm run test:ui
```

The interface test needs installed Chrome. It starts a temporary loopback server, a mock local model and a disposable Git checkout. Run `go test -race ./...` with a supported C toolchain for additional checks. Install FFmpeg and ffprobe on PATH for the video render test. Use `go test -v ./...` to see any skipped optional tests.

For frontend development, run `npm run dev` and open `http://127.0.0.1:4782`. The development server uses a separate data directory and grants local clients access to development data. Use synthetic data, keep it on loopback and stop the process when finished. Packaged builds disable this server.

## Data and resource use

The desktop stores records in `Harness` under the OS user configuration folder. This is normally `~/Library/Application Support/Harness` on macOS, `%APPDATA%\Harness` on Windows and `$XDG_CONFIG_HOME/Harness` or `~/.config/Harness` on Linux. Website credentials are encrypted separately and provider keys use the operating system key store.

No model, browser, video renderer or speech process is bundled or launched at startup. Browser profiles, generated videos, speech models, job history and Git proposal branches use additional storage as you work. Closing a window can keep schedules running when you enable the background option. A fully stopped app cannot execute jobs until the next launch.

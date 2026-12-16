# Desktop preview validation

## What was exercised

- Desktop CI built and extracted the packages on macOS 15, Windows Server 2025 and Ubuntu 24.04. Each native startup test reached the composer in a temporary workspace. Windows used WebView2 and Linux used WebKitGTK on a virtual display. See the [startup and idle measurements](performance.md) for empty and populated Mac workspaces.
- The packaged app was launched on an Apple silicon Mac with temporary storage. Two sample runs reached a visible composer after 1.175 and 1.149 seconds, measured from desktop host initialisation. This excludes operating system launch overhead. It is a spot check with an empty workspace. The webview reported support for microphone capture and media playback. No speech was recorded.
- Go tests ran with the race detector and again with the native desktop build tags. The suite exercised project scope, interrupted work, versioned notes, skill pinning, schedule catch-up, parallel Git work, conflicting edits, repair limits, provider order and quotas, review policies, browser pairing, account grants, vault tampering, speech handling, media export and handoff invalidation.
- Local FFmpeg and ffprobe rendered and inspected synthetic footage. Package tests checked the media and thumbnail against their digests before export.
- An isolated Chrome session exercised the user interface using a temporary Git checkout and a mock model on loopback. The walkthrough covered project creation, memory edits, model selection, a coding follow-up, scheduling, the review inbox and policy dialog, logins and dictation screens, a Creative brief, default visibility and invalidating a public handoff.
- Fifteen extension tests used the actual scripts with synthetic browser objects. An isolated Chrome fixture exercised Unlisted Studio delivery, including same-document upload and draft URL changes, receipt mismatches and an unexpected switch to Public. No live channel was used. WebSocket tests used a local client. Public GitHub catalogue tests listed the Anthropic, OpenAI and Vercel collections and checked a pinned preview in each. No public skill was installed.
- GitHub and GitLab operations used simulated responses. No host comments, branch changes, protection settings or social posts were sent to external accounts.

## Remaining verification

| Area | What still needs a real environment |
| --- | --- |
| Windows 11 | Test on a physical Windows 11 desktop with microphone access, credential storage, display scaling and background work. |
| Linux | Check audio devices, desktop key store integration and background work in a signed-in desktop session. |
| Browser and vault | Load the unpacked extension on a disposable browser profile. Test two accounts at one origin, navigation, expiry, private sign-in, revocation and OS lock behaviour. Use synthetic credentials pending independent security review. |
| Connected tools | Check real provider sign-in and billing, microphone transcription, image requests, approved container tests, and test-repository GitHub or GitLab permissions before using them for production work. No production credentials are needed for the automated suite. |
| Performance | Measure memory and idle CPU for the host and its webview processes together, both with a populated workspace and while background schedules are enabled. The sample launches do not establish idle resource use or a cross-platform service guarantee. |

## Reproduce

See [the build instructions](../README.md). The standard suite skips live public catalogue access. To enable that single read-only integration check, run the following from the source folder with internet access.

```sh
go test -count=1 -run '^TestPublicCollections$' . -args -live-catalogue
```

On Windows, extract the entire zip and open `Harness.exe`. An optional PowerShell check in the extracted folder launches with isolated app data and returns an error if the composer never loads.

```powershell
.\Verify.ps1
```

If script execution is restricted, the equivalent built-in check is available directly from the executable.

```powershell
$process = Start-Process -FilePath .\Harness.exe -ArgumentList '-verify-ui' -Wait -PassThru
$process.ExitCode
```

A zero exit code means the composer rendered. It does not prove that microphone capture, key storage, model access or Git operations work on that machine.

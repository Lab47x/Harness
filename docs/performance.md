# Desktop startup and idle use

Run the probe from the source checkout with Node 24 or Node 22.18+, Go 1.26 or newer and the [native build prerequisites](../README.md#build-and-test-from-source). Use a logged-in desktop with a display. Leave the test windows untouched. The probe prints progress to stderr and writes a JSON report to stdout.

```sh
node tools/desktop-benchmark.mts --runs=3 --seconds=22 > native.json
```

Each round starts the app twice, alternating the order of the two profiles. The default three rounds take about two and a half minutes plus build time. A quick smoke test can use `--runs=1 --seconds=3`. The supported ranges are 1–20 rounds and 3–120 idle seconds. Use at least 22 seconds to cover a scheduler tick.

For an additional loopback test, install the project’s development dependencies and Chrome, then run the web probe. It opens a new headless browser with a disposable profile. It rejects page requests outside the app origin, fails on page exceptions and verifies that a missing app header, a stale session, a foreign origin on session creation and a write with an invalid session are denied. Use synthetic data only. This check does not audit the vault or test real account access.

```sh
npm ci --ignore-scripts
node tools/desktop-benchmark.mts --web --runs=1 --seconds=3 > web.json
```

## Covered windows

Some webviews suspend animation frames when another window covers the app. The packaged `-verify-ui` check waits for the desktop bridge and a composer with positive dimensions and visible CSS. It rechecks the same element after fonts load. A covered window can therefore pass, while a hidden or unlaid-out composer times out. The following test exercises the embedded check without opening a window. It simulates withheld animation frames, delayed fonts, missing layout, a missing bridge and a composer replacement.

```sh
node --test tools/desktop-ready-test.mts
```

## What the numbers cover

- **Workspaces.** Each launch uses a temporary data directory and a restricted environment without provider credentials. The empty profile starts from scratch. The populated profile has 16 coding and 8 creative projects, 400 completed tasks with 1,200 worker records, a 16-task conversation, 480 memory notes, 120 closed reviews and 24 enabled schedules due in 2099. The probe checks the loaded coding project and worker counts. No account, repository, active model, renderer or live destination is configured.
- **Startup.** Timing starts immediately before creating the app process and ends on receipt of a ready signal from a laid-out composer after its fonts load. Build time and fixture creation are excluded. The native probe uses a temporary Go overlay on the desktop verification path for fixture selection, DOM counts and controlled shutdown. The readiness condition matches the packaged app. This measures interface readiness, which can precede physical display of a frame. The web mode includes opening a page in an already running Chrome instance. The operating system file cache is left intact.
- **Idle.** The probe settles for 1.5 seconds, then samples resident memory at the beginning, midpoint and end of the idle window. The peak is the largest sample. CPU uses the change in cumulative process time over the window as a percentage of one core. A zero can reflect counter resolution. Native figures cover the app host only. The OS can manage system webview, network and GPU helpers separately. In web mode the report additionally sums Chrome resident sizes, which can count shared pages more than once. CPU includes only process IDs present at all three samples.
- **Isolation.** The native probe uses a separate macOS bundle identifier and a temporary app under `dist` on macOS. Other temporary files use the OS temp directory. The script removes its temporary tree on completion and leaves the release executable unchanged. Web mode uses the loopback development server. Run only on a trusted machine.

## Local baseline

On 16 December 2026 the probe ran against source revision `a72be8d` with the covered-window check above on Apple silicon, macOS 27.2.1, Go 1.27.5 and Node 26.15.0. Two rounds used a 22-second idle window per launch.

| Native profile | Composer ready, both launches | Median | Mean host RSS | Largest host sample | Host CPU per idle window |
| --- | --- | --- | --- | --- | --- |
| Empty | 621 and 316 ms | 468 ms | 97.75 MiB | 111.58 MiB | 0.09% of one core |
| Populated | 328 and 311 ms | 320 ms | 112.45 MiB | 122.94 MiB | 0.05–0.09% of one core |

All four native launches reached the composer within the two-second target. The first launch had the highest startup time. This small sample cannot isolate the effect of workspace size, establish cold-start performance or predict other machines.

The Mac app extracted from a fresh package also passed `-verify-ui` twice, reporting 395 and 270 ms from desktop host initialisation. That built-in timer excludes process launch overhead. A separate one-round web smoke test passed both profiles and all eight rejection checks.

Outstanding measurements include total system webview cost, minimised background operation, long-term idle drift and native trials on Windows and Linux. For comparisons use the same hardware, OS, power mode and foreground conditions. Keep the individual launch times alongside the median.

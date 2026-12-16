# Testing Harness

## Before each run

- Start a local run log under `dist/test-runs/` with a unique name. Record the date, commit, exact behaviour under test, commands, working directory, operating system and target device or runner. Redact credentials and private inputs. Keep machine-specific logs out of Git.
- Use a fresh temporary directory per run for builds, unpacked apps, test workspaces, profiles, screenshots and downloads. On macOS use a temporary `.noindex` directory for unpacked apps. Keep test data separate from the user's active Harness data and browser profiles.
- Record the absolute paths and identifiers of everything the run creates, including resources outside that directory, ports, process IDs, containers and registrations. Record any pre-existing state before changing it. Set up cleanup before starting the tests.

## After each run, including failures and interruptions

- Stop only the processes and containers started by the run. Unregister test apps by their exact bundle paths before removing them. Remove temporary files, unpacked apps, profiles and other resources created by that run. Restore any settings the run changed.
- Check ownership and paths against the log before removing anything. Preserve source files, requested deliverables, user data, unrelated processes and pre-existing installations. Never empty Trash, reset a system index or use broad name-based deletion for cleanup. If ownership is uncertain, leave the item alone and report its exact location.
- Verify the recorded resources are gone and no test process or listener remains. On macOS, check Spotlight and Launch Services for the recorded app paths. Log the test result, cleanup checks and any leftovers. Retain only the redacted run record and requested outputs.

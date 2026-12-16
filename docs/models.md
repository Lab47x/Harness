# Coding projects and model providers

Start in **Coding**. Create a project, choose the root folder of each Git checkout and enter any project instructions. A project can share a repository with another project. Each project keeps its own provider settings, conversation and memory. Branches and commits are visible to everyone with access to the checkout.

## Connect a model

Open **Settings → Models & providers** for the project. All providers start disabled. Expand a provider, enable it, choose the roles it can serve and save changes. A single provider can handle all three roles.

| Provider | Setup | How Harness connects |
| --- | --- | --- |
| Codex CLI | Install and sign in to Codex. Check that `codex exec --help` works. Leave the model blank for the CLI default or enter a model ID. | A temporary working directory, ephemeral execution and a read-only sandbox. Harness disables shell tools, apps, hooks and web search. |
| Claude Code | Install and sign in to Claude Code. Check that `claude --help` works. Leave the model blank for the CLI default or enter a model ID. | Non-interactive safe mode with tools disabled and session persistence off. |
| OpenAI | Enter an API key and a model ID available to your account. | The [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) with response storage disabled. |
| Anthropic | Enter an API key and a Claude model ID. | The [Messages API](https://platform.claude.com/docs/en/api/messages/create). |
| Local server | Start a server that implements OpenAI-compatible chat completions. Enter its base URL, for example `http://127.0.0.1:11434/v1`, and the exact installed model ID. | Only loopback addresses are accepted. The API key is optional. |
| Compatible endpoint | Choose **Add compatible endpoint**. Enter a name, HTTPS base URL, any required API key and model IDs. | Harness appends `/chat/completions` to the base URL unless already present. Redirects are blocked. |

Installed CLIs must be visible on the desktop app’s PATH. Restart Harness after changing PATH. Older versions may lack required isolation flags. Check the [Codex CLI reference](https://developers.openai.com/codex/cli/reference/) or [Claude Code CLI reference](https://code.claude.com/docs/en/cli-reference) if an invocation fails. Installation detection checks for the executable. It cannot confirm sign-in or model access.

## Choose roles and fallback order

- **Orchestrator** interprets a task, plans parallel assignments and handles Creative briefs and edit plans.
- **Threads** work on individual coding assignments. Use a model that can reliably return structured JSON.
- **Reviewer** runs the configured checks against a specific revision. Leave this role enabled on at least one provider for automatic review.

Give each enabled provider a distinct rank for each role. Rank 1 runs first. With **Local models only**, only Local server entries qualify. Installed CLIs can use remote services and are excluded by this switch. Check your local server’s own forwarding and logging settings.

**Default** leaves effort to the provider. Medium, High and Extra request `medium`, `high` and `xhigh`. Harness disables known unsupported choices for recognised model families. Unknown models and CLI defaults depend on the actual server or tool. A rejected request can move to the next approved provider. See [Anthropic effort settings](https://platform.claude.com/docs/en/build-with-claude/effort).

A provider’s request limit covers all roles in that project. Zero allows unlimited requests. Harness reserves a request before dispatch, including failed attempts. The counter persists across restarts. Set the limit above the used count to allow more requests. This caps request count only. A CLI invocation can involve several billable operations. Separately configured image and dictation services have their own usage.

Check **Activity** to see recent requests, providers and failure reasons. Each request starts at the highest eligible rank. When a provider fails, Harness tries the next approved entry. An ambiguous network interruption pauses the operation so you can check usage. Exhausting all eligible providers also pauses the task. Update settings before resuming. A malformed plan or unsafe proposed edit may require a different model or a more specific task.

## First coding task

1. Choose a repository with at least one commit. A new task uses the committed snapshot at HEAD. Commit any local work that the model needs to see.
2. Try “Explain how the project starts and point out its tests.” Expand the thread to inspect its assignment, messages and result.
3. Try “Update the README and add a separate example file.” The planner can delegate up to eight assignments. **Max parallel threads** controls simultaneous work, with a default of three.
4. **Steer** a running thread to cancel its current attempt and retry with the additional instruction. **Stop** excludes that thread from integration. Stopping the whole task cancels active work. Existing branches remain available for inspection.
5. Inspect the combined diff and open **Pull requests** to see the [review checks and findings](reviews.md). The user decides whether to merge. Repository permissions for push and creating a pull request are separate.

A thread can propose exact text replacements in supplied files and create new text files. Harness reads committed text from paths chosen by the planner, up to 20 files and 90,000 bytes per assignment. It skips binary data, symlinks and common credential paths. The host validates edits and creates a separate, temporary Git worktree with its own index. It leaves the main checkout and its uncommitted files untouched.

Successful edits produce local branches under `harness/<project-id>/`. Compatible patches combine on a proposal branch. Overlapping patches can cause a conflict even when the intended changes are compatible. Inspect the separate thread branches, then narrow or reassign the work. The model cannot issue shell commands, delete files, or run arbitrary tests. Configure approved tests in the review policy.

## Conversation and privacy

The project stores tasks, thread messages, change summaries and diffs in the local Harness data directory. Restarting the app preserves these records. Each plan receives recent completed turns, the selected conversation context, project instructions, enabled skills and available memory. Long context is truncated. Use **Project memory** for decisions that should persist across many tasks.

A follow-up can build on the selected unmerged proposal. A completed thread retains its messages when continued. If a branch moved since selection, choose the latest version. **New task** starts from the repository’s current HEAD while retaining project conversation context. Resuming an interrupted run replans the task. Stopping a dispatched request may still incur provider charges.

Before approving any fallback, consider what it may receive. Requests can include repository names, file paths, source excerpts, review evidence, task history, memory and skill instructions. Credential filtering is best effort. Keep secrets out of tracked files, prompts and memory. The operating system key store holds saved API keys. Project records, Git branches and generated media use ordinary local files, separate from the encrypted login vault. Protect the device and any backups accordingly.

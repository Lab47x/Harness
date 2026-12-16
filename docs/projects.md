# Projects, memory and scheduled work

## Projects

Use **Coding** for one or more local Git checkouts and **Creative** for media sources. The sidebar shows the current workspace’s projects. Click a project name in the top bar to edit its name, sources and instructions. Click the project selector beside the task input to choose a different project. Search with **⌘K** or **Ctrl+K**. Start a new task with **⌘N** or **Ctrl+N** while the app has focus.

A coding project can be created without a checkout for conversation. A coding task can only delegate file changes to attached repositories. Each project has independent model settings and history, including when the same checkout appears in two projects.

## Memory

**Project memory** in the top bar opens the project's standing instructions and learned or manually saved notes. Use **Edit instructions** to update conventions. **Edit** saves a corrected note while keeping the old wording in history. **Forget** removes a note from future model context. **Restore** brings it back. If two versions disagree, forget the one you no longer want. Disabling **Use and learn project memory** stops injecting notes and saving learned notes. Instructions, recent conversation and enabled skills still apply.

The orchestrator can propose a short durable note during planning. The host checks it for common credential patterns and duplicates. Check the learned notes after important decisions. The model may misinterpret a preference. Use instructions for constraints you always want included. Agents receive bounded context. For long histories, relevant coding notes are prioritised by word overlap with the prompt, then recency. No separate embedding service runs.

Forgetting a note cannot recall earlier prompts from an external provider or remove it from old task history. Avoid private material in notes, task prompts and files you share.

## Skills

1. Open **Skills**. The installed list includes imported instructions and folders under `.agents/skills`, `.claude/skills` and `.codex/skills` in your home directory and attached repositories.
2. Search the list or choose a public collection. The public browser queries GitHub for Anthropic, OpenAI, Vercel or a custom public `owner/repository`. It needs network access and is subject to GitHub's unauthenticated limits. Use **Import skill** to select a local folder containing `SKILL.md`.
3. Preview the instructions, origin and revision. **Install this version** saves the reviewed text on this computer. A remote import is pinned to its commit and file content. Refresh the collection and review a new version explicitly to update.
4. Open the installed copy and choose **Enable for** the current project. This includes the skill's guidance in new model context. **Use in task** starts an editable instruction. A changed auto-discovered local file has a different content ID and must be enabled again.
5. Read skills carefully before enabling them. Harness loads instructions only. Bundled scripts, tools and attachments do not execute or install. Skills cannot grant a repository, browser, payment or login permission. An enabled skill can still influence model responses.

## Automations

Choose **Automations → Schedule task**. Select a project, instructions, time and repetition. Options are once, hourly, daily and weekly. A completed coding task or creative prompt can also open the schedule form. Check the project and edit the prompt before saving. A schedule reuses the prompt with the project's current configuration. It does not replay a browser session or guarantee the same output.

Times use the machine's local clock. Hourly schedules run at elapsed-hour intervals. Daily and weekly schedules follow the local calendar. The app checks at startup and about every 20 seconds. After sleep or a missed interval, each due schedule gets one opportunity to run. Harness advances the next date before dispatch. If a task is already active in the project, the scheduled task is skipped and recorded. A crash between saving that date and starting the task can miss an occurrence. Use **Run history** to check starts, pauses and skips. Inspect the project's task history for results.

Enable **Settings → Keep schedules running when the window closes** to hide the desktop window and keep the local process running. Reopen the app to return. Disable the setting before closing to quit. This does not install an OS service or launch at login. The computer needs to be awake and the process running to start work on time.

Schedules use the project's current provider limits and repository grants. A permitted remote operation may run while the window is hidden. Review the project's permissions before enabling a schedule. An explicitly configured [Unlisted upload](media.md#upload-an-unlisted-video-through-your-browser) can run while the matching Studio tab remains authorised. Browser sign-in, image-generation confirmation, public posting and merge decisions remain interactive.

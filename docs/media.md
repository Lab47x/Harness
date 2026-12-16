# Creative workflows

In **Creative**, describe an outcome, play the preview and request changes in the conversation. Each successful version stays available in the preview selector. The original files stay in their source folders.

## What works in this build

Create a Creative project and choose **Add sources**. Select a folder or individual files, or enter one absolute path or HTTPS link per line. Open a source card to preview it. Use the checkboxes to limit a task to selected sources. With no selection, the planner can consider the project’s source list.

Open an audio or video card and choose **Scan locally** to find likely cuts and quiet intervals in a five-minute window. Choose **Use playhead** to start at a particular point. With local [Dictation](dictation.md) set up, you can also include speech. This step uses FFmpeg and the on-device recogniser. Scene estimates use four samples per second and can miss gradual changes.

Review or edit the private preview, then choose **Attach notes to next task**. Up to four notes can accompany an interactive video or brief request. The attached text goes to the project planner and may reach approved cloud models. Resulting versions may retain details from the notes. The app skips learning from this request. Changing the model settings or deselecting the file invalidates the attachment. Notes expire after 15 minutes and cannot accompany a scheduled run, a saved workflow or an automatic upload.

| Mode | What you can do | Required setup |
| --- | --- | --- |
| Auto | Let the orchestrator choose a brief, a video plan or an image request. | An enabled [orchestrator model](models.md) and the tools required by the chosen output. |
| Brief | Draft a script, outline, research summary or publishing copy. | An orchestrator model. |
| Video | Assemble supplied footage and stills, trim clips, add transitions, music, narration and captions. | An orchestrator model plus FFmpeg and ffprobe. |
| Image | Create an image or revise the selected image version using a prompt and optional reference images. | An enabled image provider for the project. |

### Keep a project preference

With learning enabled, ask the orchestrator to remember a lasting preference, such as “Remember that our videos use short captions and muted greens.” A successful creative plan can add a decision to **Project memory**. Review or remove learned notes there. Turning learning off excludes existing notes from new plans and stops new notes being saved. Earlier completed versions still provide editing context. Direct Image requests bypass the planning step.

Keep private details out of prompts and publishing copy. Handoff records, channel names and recorded result links stay separate from the planner and its memory.

### Video setup

Install [FFmpeg and ffprobe](https://ffmpeg.org/download.html) on the computer running Harness. Choose a build with the libx264 encoder, AAC audio and the drawtext filter for captions. Put both executables on the desktop app’s PATH and restart Harness. Verify installation in a terminal.

```sh
ffmpeg -version
ffprobe -version
```

If either tool is missing, choose **Video → Setup guide → Check again** after installation. For local speech synthesis, use a macOS system voice or install eSpeak NG or eSpeak on other systems. A supplied voice recording works as an audio layer.

The source list recognises MP4, M4V, MOV, WebM and MKV video, PNG, JPEG and WebP images, and WAV, MP3, M4A, FLAC, OGG and AAC audio. Actual playback and decoding depend on the desktop webview and installed codecs. Harness lists up to 250 sources and skips hidden files and symbolic links.

Try “Use the first eight seconds of the courtyard shot, crossfade into the still for four seconds and bring the music in at 00:03.” Pause the preview and say “Change the music here.” Harness sends the selected version and playhead with the request. An explicit time such as “at 01:20” takes precedence. Choose an older version to branch from it, or choose **New task** to start over.

The renderer exports H.264 video and AAC audio in an MP4 at 30 frames per second. Landscape uses 1280 × 720, vertical uses 720 × 1280 and square uses 960 × 960. A plan supports up to 32 sequential clips, 16 additional audio layers, 90 timed captions and 30 minutes of footage. Rendering checks the output duration and tracks, then saves a JPEG thumbnail from the opening seconds.

The planner works from file names, media types, durations, prompt text, prior plans and approved excerpts. Describe important visual moments and timings yourself. The current workflow does not analyse every frame, transcribe source audio, synthesise new video footage or generate music. Local footage stays on the computer during rendering. The chosen planner and its approved fallbacks can receive file names and project context.

### Image setup and revisions

Open the settings button beside **Orchestrator** in Creative. Choose OpenAI, a compatible HTTPS provider or a compatible local server on a loopback address. The default OpenAI model is `gpt-image-1.5`. Other servers must provide the image generation and edit routes under their API base and return base64 PNG data. Enter a model available on the server. Remote connections require a key. Local connections can work without one. The operating system key store holds saved keys, bound to the project and server.

Move providers into the order you approve. Each enabled provider may receive the prompt and selected references. **Local models only** excludes remote connections. Each attempted request uses one slot in that provider’s request limit. Zero means unlimited. A definitive rejection such as a rate limit allows the next eligible provider. A timeout, server error or ambiguous response stops the operation. Check usage before retrying.

Choose **Image** and type a description. For a revision, select an earlier image preview and describe what should change. Check individual image sources to include them as references. The [image API](https://developers.openai.com/api/docs/guides/image-generation) receives the prompt and these images, including the previous preview for an edit. Supply at most four images in total, each up to 12 MiB. The result is a PNG.

Image requests can incur charges separately from model request limits. Auto can also request image generation when configured. Scheduled image generation pauses for an interactive request. If a connection fails while the result is uncertain, check usage before retrying.

### Research and online sources

An HTTPS link starts as a reference. Open its source card and choose **Import source** to authorise a single public read. The importer accepts direct public HTTPS links using port 443 and public IPv4 addresses. It sends no browser cookies and follows no redirects. It can save supported media files up to 256 MiB or extract a text excerpt of about 6,000 bytes from an HTML or plain-text page.

Imported excerpts are available to subsequent project prompts. The planner may receive a reference’s host and path even before import. Avoid private URLs containing credentials or identifiers. For dynamic pages and signed-in content, use **Open in browser** and provide the relevant information yourself. A channel link alone cannot establish audience statistics, permissions or rights to reuse content.

Choose **Brief** and ask for a summary with supporting links, unanswered questions and dates. Check the underlying sources before relying on factual claims. Harness does not automatically crawl a channel or verify a model’s conclusions.

### Upload an Unlisted video through your browser

This experimental feature uses your signed-in Chrome or Edge tab. No YouTube API key, browser password export or manual file selection is required. Use it only where automated access is authorised under [YouTube’s terms](https://www.youtube.com/static?gl=GB&template=terms). Installing an extension or owning a channel does not itself establish that permission. Use a noncommercial channel under the [personal licence](../LICENSE).

1. Install or reload the bundled extension and [pair a tab](accounts.md#pair-one-existing-tab) from the Creative project. Select the signed-in **English YouTube Studio dashboard** at `https://studio.youtube.com/channel/UC…`. Use its canonical address without query parameters or fragments. Check the displayed channel ID.
2. In the extension, confirm your permission to automate Studio and choose **Allow Unlisted uploads · 4 hours**. The grant belongs to this project, tab, channel and document. Keep the tab active and visible in its own browser window. During an upload, Studio can change the address to the same channel’s upload dialog and draft within that document. Reloading, leaving the workflow, taking over, expiry or a challenge interrupts work. The extension does not request cookie access.
3. In **Creative → YouTube**, choose a completed video or **Next video I send for rendering**. Supply accurate answers for the audience and altered-content questions. When attaching to the next video, send your instructions normally. The next render uploads with its generated metadata and thumbnail without another confirmation. The model cannot turn on delivery or change these answers.
4. Alternatively, choose **Automations** and explicitly enable Unlisted upload on a Creative schedule. Use consistent content declarations and only schedule work suited to automatic delivery. A grant must be active for the selected project and channel when the job runs. Reauthorise after expiry. There is no silent login or fallback to a different channel.
5. Harness checks the sources and checksums, transfers the MP4 and JPEG to the approved tab, fills the Studio form and selects Unlisted. It checks visibility before pressing Save and requires a receipt showing both the same video ID and Unlisted visibility before recording the link. Harness cannot independently verify the server-side setting. Anyone with the link can watch an Unlisted video.

**When a scheduled run needs approval.** If Studio permission is unavailable before a scheduled upload starts, Automations keeps one **Waiting for approval** entry across restarts. This holds the entire run, including research and rendering. Granting access again alone will not start a held run. Scheduled Unlisted uploads start a fresh version so unrelated edits cannot supply a parent plan. The Creative panel shows progress when the job starts.

1. In the same project, pair the signed-in dashboard for the original channel and allow Unlisted uploads in the extension.
2. Open **Automations** and refresh the list. Choose **Review and resume**. Verify the project, instructions, channel and both content declarations. If anything has changed, skip the run or remove the schedule.
3. Choose **Render and upload Unlisted** to start once. Follow progress and the final result in Creative. **Skip this run** discards the held occurrence without starting work.

Missed repeats combine into one pending run. Resuming or skipping returns a recurring schedule to its original cadence. A one-time upload ends after that choice. Once a render starts, the scheduler cannot replay that occurrence, including after a crash. If a later upload step fails or the result is uncertain, inspect the version in Creative and the channel in Studio before taking further action.

**Limits.** Up to 256 MiB per MP4, 2 MiB per JPEG and about 29 minutes for uploading. Studio must support the required features, including custom thumbnails. Changes to the English UI, upload limits, extra prompts or channel switches can stop the job. Use **Stop** or disconnect to take over. If Studio may have received a file, inspect the channel before proceeding. Harness preserves the render and blocks automatic retries of that content. Stopping cannot retract a file that already reached YouTube.

The adapter has been exercised against local browser fixtures only. Use the [Studio upload guide](https://support.google.com/youtube/answer/57407) to check a result. The separate manual path below remains available for public posts and other destinations.

### Export and prepare a post manually

1. Select a completed version. Play it through and check the sound, captions and thumbnail. A **Source changed** indicator means a recorded input’s path, size or modification time changed, or it disappeared. Review the affected version before reuse.
2. Choose **Prepare post**. Edit the title, description and tags. **Save copy** stores the metadata on that version without rendering it again.
3. In the desktop app, choose **Export package** and select a destination folder. This saves the current copy and creates a new folder for this export. A video package contains `video.mp4`, `thumbnail.jpg` and an editable `post.json`. An image package contains `image.png` and `post.json`. The export icon above the preview uses the version’s last saved copy. Each export leaves earlier packages untouched. In a web browser, use the individual download links and copy fields instead.
4. Choose YouTube Studio, Instagram or LinkedIn. Enter the exact **Account or channel** name and choose the intended visibility. YouTube defaults to **Unlisted**. Instagram and LinkedIn default to **Draft**.
5. Choose **Prepare handoff** to save a local record of the version, rendered file checksums, destination, account, visibility and publishing copy. For **Public**, review the version and channel, then choose **Confirm public intent** separately. This decision applies only to the prepared package.
6. Choose **Open project browser** when you are ready to upload. Confirm the signed-in account and exact channel on the site. Upload the selected file yourself, check the metadata and disclosures, and explicitly select the desired visibility. Check what the destination actually saved.
7. Return to **Prepare post** and paste the resulting HTTPS post link. **Record link** saves the link and time locally. Harness checks that the domain matches the destination and removes tracking parameters. It does not visit the link or verify the upload.

Editing the publishing copy invalidates the current handoff. Changing the destination, account or visibility requires preparing another handoff. **Earlier handoffs** keeps the prior details and any links you recorded. A different preview version needs its own decision. Harness checks the files before preparing, confirming, opening the browser and recording a link. If a file changed, review the source and create a fresh preview.

Each desktop export requires a fresh folder selection. Harness checks the rendered file and thumbnail against the checksums recorded when the preview finished. If a file changed, went missing or predates checksum support, create a new preview before exporting. A brief is text and can be copied from its preview.

The current handoff requires no social publishing API key. Posting and verification remain in the browser under your control. Harness stores handoffs, version records and output files in its local data directory. Treat preview URLs as private, temporary access links. Use the file path or download for a lasting copy.

### Reuse a successful prompt

Choose **Schedule prompt** beside a completed version to open Automations with that prompt and project selected. Review the wording and timing before saving. Only the prompt and project carry over. A scheduled task uses the available project sources and latest completed plan at run time. Replace references such as “here” with a precise time or clip name. Image spending still requires an interactive request.

## Run a reusable workflow

Open **Creative → Workflows → New workflow**. Give it a name and instructions, then choose **Video** or **Creative brief**. Harness starts with the current prompt or the selected version's instructions. Select specific source cards before saving to pin those files, or leave them unselected to use the project's current sources. A missing pinned file stops the run. Duplicate a workflow to change its instructions without changing existing schedules.

To research a channel, select **YouTube public feed** and enter its public ID beginning with `UC` or a canonical channel URL. Use only where automated access is authorised. Each run requests that channel's public Atom feed without a browser login or API key, checks channel and video IDs, and takes up to twelve recent entries. The model receives the titles, dates, descriptions and links plus approved project excerpts. The research brief and sample list appear beside the version. This describes a sample of recent posts. It cannot verify private analytics, watch time or what occurs in the footage.

A feed error normally stops the run. **Public feed with approved backup notes** gives permission to continue with your saved material when the feed is unavailable. **Use saved notes only** skips the feed entirely. Include public titles, dates, links and observations. Research based on notes records when the notes were saved. These notes stay with the template and can inform future scheduled uploads. Duplicate the workflow to replace outdated notes. **Project sources only** leaves out both the channel feed and the notes.

Choose a headline cover to have the planner select a frame and write a short headline. Harness draws the headline locally using FFmpeg. One heavy render runs at a time. Select **Instagram** or **LinkedIn** to have the planner write separate drafts for those platforms. Review and copy each draft from the version. Video exports include the drafts in `post.json`. Copy the draft into your browser or use [optional publishing](social.md) for a LinkedIn text post or an Instagram Reel. Each public post requires explicit approval.

**Run** creates a new version. **Schedule** allows one-time, hourly, daily and weekly runs. A template retains no delivery access. For a video you can separately attach a currently approved Unlisted Studio upload to this run or schedule. The research channel and upload destination are independent. Verify the destination and both disclosures before proceeding. A schedule requires a live grant for the same destination on each run. Remove linked schedules before deleting a template.

### Revise an existing workflow result

Select the version, leave **Auto** or choose the same output type, then type or dictate the change. For example, “Change the music at 1:20 and keep the opening.” Harness uses the saved research and the source selection for that version. It asks the planner to refresh the copy, cover and selected platform drafts. An edit never inherits a publishing approval or an upload receipt. Approve a new upload separately.

To replace a missing clip, choose the new set of sources explicitly before sending. Older results without a saved inventory can recover pinned sources or files used in the render. Switching output type or starting a fresh task leaves the revision workflow.

## Design goals for later releases

The scenarios below extend the current workflow. Independent account and visibility verification, cost estimates, selective regeneration and an integrated approval inbox remain future work.

### An edit in context

1. Add a folder of footage and a link to a reference. Identify which files can be used and which link is for reference only.
2. Ask the orchestrator to make a video. Play the first version in the app. Pause at 01:20.
3. Say or type “Add a crossfade here and change the music for the last 30 seconds.” Attach the current time and preview version to that instruction. If the user names a different time, use the explicit time.
4. Show the revised preview near the edit. Keep the prior version available so the user can compare or undo. Leave the source folder intact.

For an image, the same conversation might say “Keep the composition, remove the text and warm up the lighting.” Return an updated preview. The interface needs no manual timeline, layers or effects panels.

### Example project

> Research this channel, create an original video, prepare the title, thumbnail, description and tags, then upload to the selected YouTube channel as Unlisted.

| Step | Result the user can inspect | If it needs another pass |
| --- | --- | --- |
| Research | Brief with source links, dates, audience, recurring topics and open questions | Update the evidence, keeping the previous brief available. |
| Plan | Outline, script and estimated generation cost when available | Ask for a different opening or change the production budget. |
| Produce | Generated or supplied images, footage, narration and music with source and usage notes | Regenerate only the selected asset. |
| Edit | A playable preview with the requested transitions, sound and captions | Dictate a revision using a timestamp or the current playhead. |
| Package | Final video, thumbnail choices, editable title, description, tags, audience and disclosure choices | Change a title without rendering the video again. |
| Review | Playback and file checks, missing assets, caption timing and claims to check against sources | Return specific issues to the orchestrator. |
| Deliver | Selected account, channel, visibility and final link or a clear handoff to the user | Resume the failed step after checking whether an upload already exists. |

Keep the original inputs and a record of which versions produced each output. When a source changes, mark only dependent outputs for review. If the approved file, channel, audience or visibility changes, require a fresh decision. Save the workflow with input placeholders so the next run can use a different topic or a schedule.

### Working in the signed-in browser

The capability the user described resembles [Claude Code's Chrome integration](https://code.claude.com/docs/en/chrome), which uses a visible browser with existing logins. [Claude Desktop's embedded browser](https://code.claude.com/docs/en/desktop) has its own profile. A project should make the distinction visible.

- **Project browser** opens an isolated, persistent profile when needed. Give a single worker control of a tab at a time. The user can interrupt or take over.
- **Paired tab** connects a selected tab from an existing profile using an extension. [Chrome's activeTab permission](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) is temporary and requires a user gesture. The tab shares the existing profile's sign-in state. Two tabs in that profile do not isolate accounts. Use a dedicated profile for separate client identities.
- Keep sign-in and account access subject to the [login safeguards](accounts.md). Never expose all browser tabs or rely on copying cookies. An unattended run that needs a missing tab, a login or consent waits at that step.

### Delivery rules

The user selects a destination and outcome. Browser-based work should not require a social API key. Use permitted automation where available. If site rules or the available browser controls prevent a step, open the relevant page for the user alongside the prepared media and copy. A saved login alone is insufficient authority to post.

| Destination | Intended behaviour |
| --- | --- |
| YouTube | Identify the exact channel, present metadata, thumbnail, audience and disclosure choices, and select **Unlisted** explicitly. Check what was saved and record the video link. If the result cannot be verified, show **Needs confirmation**. [Studio upload guide](https://support.google.com/youtube/answer/57407) and [altered content guidance](https://support.google.com/youtube/answer/14328491) |
| Instagram | Create a vertical cut, cover and caption or an image carousel. Keep drafts in the project until publication is authorised. Check available account capabilities. [Meta publishing guide](https://developers.facebook.com/documentation/instagram-platform/content-publishing) |
| LinkedIn | Prepare a text, image, document or video post for the chosen member or organisation. Offer a preview and user-controlled publishing or [native scheduling](https://www.linkedin.com/help/linkedin/answer/a1347212). |
| Other sites | Add a workflow and destination-specific checks. Fall back to an export folder with the final assets and copy. |

[YouTube's UK terms](https://www.youtube.com/static?gl=GB&template=terms) restrict automated access, with specified exceptions. [LinkedIn's user agreement](https://www.linkedin.com/legal/user-agreement) restricts unauthorised automated posting and access. For those services, plan for user control in the signed-in browser unless automation is authorised. Never translate “unlisted” into a public post on a different site.

### Keeping it fast

- Start model clients, browser sessions and media workers only for active work. Leave them unloaded in projects that do not use them.
- Load only the tools needed to fulfil the request. Use supplied footage without requiring a video generation provider. Keep provider setup outside the creative workspace.
- Use an optional local renderer such as FFmpeg for repeatable edits and export. Keep large media on disk and pass file references between steps. Use small previews for interaction and queue heavy renders.
- Cache unchanged outputs. Show usage, disk space, cost estimates where available and a way to clear derived previews without deleting originals.
- Use one approval inbox for reviews, authentication, publication and spending decisions. Show the project, action and consequence before the user approves.

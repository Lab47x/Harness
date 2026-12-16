# Dictation throughout the harness

## Current desktop build

Use dictation in ordinary text fields in Coding, Creative, Reviews, Skills, memory and scheduling. Transcription starts on demand. Keyboard input remains available if a microphone or speech engine is missing.

### Set up on-device speech

1. Install [whisper.cpp](https://github.com/ggml-org/whisper.cpp#quick-start) with its `whisper-cli` command. In the desktop app, open **Dictation → Set up local speech → Choose whisper-cli** to select the installed executable directly. This works even if the command is missing from PATH. Choose only a trusted program. Harness runs that program on each local recording. It pins the selected file’s SHA-256 and requires you to choose it again after updates. The checksum detects changes to the executable and does not authenticate its publisher or its libraries. **Use PATH** returns to automatic discovery. The engine choice takes effect immediately and applies to every project on this device.
2. Open **Settings → Dictation**, select **On device** and expand **Set up local speech**. Choose **Download Base** to fetch the [multilingual Base model](https://huggingface.co/ggerganov/whisper.cpp/blob/fb5ed9369c26eaf08392504d8446da431e0fffb9/ggml-base.bin) from Hugging Face. The download is about 148 MB. Harness checks its SHA-256 digest against the pinned revision before installing it in your app data directory. This optional network request installs only the model.
3. For offline setup, use **Choose file** or enter the absolute path to an existing multilingual GGML `.bin` file instead. An English-only model requires English. **Check installation** checks for the command and the model path currently entered, even before saving. **Save dictation settings** applies a manually chosen model path and your other preferences.
4. Start dictation once and grant microphone permission to the desktop app or browser when prompted. If no input appears, check the OS microphone permissions, selected input device and whether the webview supports microphone capture.

| System | Install the local command |
| --- | --- |
| macOS | With [Homebrew](https://formulae.brew.sh/formula/whisper.cpp), run `brew install whisper.cpp`. |
| Windows | Extract a compatible [Windows release](https://github.com/ggml-org/whisper.cpp/releases) and keep the DLLs beside `whisper-cli.exe`. Choose that executable in the app. |
| Linux | Install Git, CMake and a C++ compiler. Build from source with the commands below and select `build/bin/whisper-cli`. |

```sh
git clone https://github.com/ggml-org/whisper.cpp.git
cd whisper.cpp
cmake -B build
cmake --build build -j --config Release
```

### Record, review and undo

- Place the cursor in a text field or select text to replace. Hold **Ctrl+Shift+Space** while speaking. Release to transcribe. **Alt+Shift+D** toggles hands-free recording. On a Mac the Alt key is Option. The microphone button starts or stops a recording. These shortcuts work while the app has focus.
- The indicator shows the processing destination, language, elapsed time and input level. Select **Done** to finish, or **Cancel** or **Escape** to discard the recording. Each recording is limited to five minutes. Recognition runs after recording ends.
- Check the insertion before sending. **Undo** restores the previous text. **Use original** restores the transcript when editing changed it. If the field, selection or project changed before recognition finished, reopen **Dictation** in the original project to review the unsent draft. Drafts live in memory and disappear when the UI reloads or closes.
- Change either shortcut by focusing it in **Dictation** and pressing a different combination, then save. Some OS and browser shortcuts take priority. Choose another combination if a shortcut never reaches Harness.

### Choose language and vocabulary

Use automatic detection or select one language per recording. The quick list accepts comma-separated codes such as `en-GB, ar, es`. Right-to-left text uses automatic direction where the field allows it. Mixed-language accuracy depends on the model. Speech engines receive the base language code. Light cleanup provides a small set of regional spelling substitutions.

**Verbatim** skips automatic filler removal and final punctuation. Explicit dictionaries and snippets still apply. Enable **Keep punctuation names literal** to preserve spoken punctuation words. **Light** removes some English fillers and adds basic punctuation. Always check identifiers, paths, numbers, negations and quoted instructions.

**Contextual** uses deterministic local editing. Open **Try cleanup without recording** to test the settings before saving. The sample stays in the view and is never stored with your preferences.

- “Change blue, scratch that, green” becomes “Change green.” The correction replaces the immediately preceding word. Explicit correction cues are available in English, Spanish, French, German, Arabic, Portuguese and Italian.
- Spoken punctuation supports these languages and Hindi. Select a language for its punctuation and correction rules. With automatic detection, the cleanup step uses Arabic rules for Arabic script and English rules otherwise. The transcription engine still detects the recording’s language.
- In a Creative task, “Around one minute twenty, fade out” becomes “Around 01:20, fade out.” English minute and second pairs are recognised after cues such as “at”, “around” or “after”. Literal mode keeps spoken times and correction cues as text.
- The editor can reuse the casing of identifiers like `GitHub` in the preceding 4,096 characters of the focused field. That context stays in the UI. For lasting preferences, use a dictionary.

Enter one preferred spelling or substitution per line, such as `type script => TypeScript`. Add snippets such as `my sign off => Thanks,\nAlex`. Project entries take precedence over personal ones with the same spoken phrase. Substitutions happen locally after transcription. Dictionaries and snippets are ordinary local settings. Keep sensitive values out of them.

### Optional local editing

Select an enabled local orchestrator under **Optional local editing** and save. After dictation, choose **Polish locally** to request a suggestion. It sends the inserted transcript and editing instructions to the selected local server. Each click uses a provider request. Only one server is used. If its endpoint or model changes, select it again. Check your server’s privacy settings, including forwarding or logging, before using it with sensitive material.

Compare the proposed edit with the inserted text and check for changes in meaning. **Replace** applies the suggestion and keeps **Undo** and **Use original** available. **Keep current** leaves your wording intact. Changing the project, field contents or target revision prevents the suggestion being applied to a different destination.

### Cloud choice and limits

Cloud speech is optional. Enable an OpenAI connection with a saved key in the project's provider settings. In **Dictation**, select the connection, approve sending audio and save. Each recording uses one provider request. Local-only projects block this option. An unavailable provider, exhausted request limit or connection failure stops transcription. Harness never chooses a different speech provider automatically.

Reviews and schedules use the speech settings of the project selected in that view. Changing the project or opening another dialog while recording discards the audio. Global search, the All projects inbox and new project forms use on-device speech only. If you leave one of these fields while transcription finishes, find the result under **Personal drafts** in Dictation.

Local recognition pipes the audio to a short-lived `whisper-cli` process. Cloud recognition sends audio to the selected OpenAI transcription service. Harness keeps no audio history. Cancelling cannot retract data already transmitted. Dictation does not automatically submit a task, grant permission or post a comment.

The app blocks dictation on private screens and in recognised secret, sign-in and payment fields. It cancels recording on focus loss, app hiding, microphone loss or a prolonged UI timer pause. Native screen-lock notification coverage is incomplete. Avoid speaking sensitive information even in ordinary text fields.

Check the current playhead or review target before sending. Run `go test -run TestVoice ./...` for synthetic audio, local-only checks, executable pinning, provider budgets and download integrity. Run `node tools/voice-test.mts` for text cleanup and `node tools/voice-ui-test.mts` for synthetic dictation in Chrome. Microphone quality, native picker behaviour, OS shortcut conflicts and real-model accuracy need separate device tests.

## Original design goals

The following requirements describe the broader design and future verification targets.

Every user can dictate into ordinary text fields in Coding, Creative, Reviews, Skills, memory and scheduling. The same shortcuts work in each workspace. The user can always review or undo an insertion before submitting it.

### Interaction

1. Place the cursor in a field, or select text to replace. Hold a configurable key combination to talk or tap a second shortcut to start hands-free mode. A microphone button provides the same controls.
2. Show a small recording indicator, input level, language, elapsed time and Cancel. Report permission failures and shortcut conflicts directly. Never start listening in the background.
3. Release the key or toggle off to finish. Escape cancels. Preserve the user's current text during recognition. Insert at the original selection as one undoable edit. If the destination changed, retain an editable draft for the original field and project.
4. The user chooses when to send, run or publish. Dictation itself cannot approve a permission, submit a command, sign in or post a comment.

### Speech and editing

| Setting | Behaviour |
| --- | --- |
| Languages | Offer a preferred list, automatic recognition where supported, manual selection, explicit regional spelling and right-to-left text. Display the capabilities of the selected speech engine, including limitations on switching languages in one recording. |
| Cleanup | Give users verbatim speech, light punctuation and filler removal, or optional rewriting. Preserve meaning, negation, quoted text, numeric values and explicit corrections. Keep the raw transcript available for undo during editing. |
| Vocabulary | Allow personal and project dictionaries, pronunciation hints, explicit substitutions and reusable spoken snippets. Keep project words isolated. A correction in one project should not change another user's text. |
| Coding | Preserve identifiers, punctuation, branch names and paths. Prefer exact matches from approved project vocabulary. Allow literal dictation when punctuation names should remain words. |
| Creative | Recognise instructions such as “Around one minute twenty, change the music.” Keep 01:20 attached to the correct preview version. Offer a button to attach the playhead position. |
| Reviews | Keep the selected file and lines attached to the comment draft, even if another revision arrives. Warn before sending an outdated comment. |

### Privacy and performance

The proposed default uses an on-demand multilingual speech model. Install language resources only when requested, release idle speech workers and offer an explicit choice of remote providers. Never reroute private audio to a cloud provider without authorisation. Preserve strict provider ordering. Show where processing will occur before starting.

Do not record in password, secret, payment, import or sign-in fields. Use only the focused field and permitted project vocabulary for context. Avoid full-screen capture and clipboard monitoring. Cancel on device lock or entry into a sensitive screen. Discard audio by default after processing or cancellation. Keep dictation independent of ordinary keyboard input so a missing model cannot block typing.

### Reference and verification

Wispr Flow documents [custom shortcuts](https://docs.wisprflow.ai/articles/2612050838-supported-unsupported-keyboard-hotkey-shortcuts), [language selection](https://docs.wisprflow.ai/articles/3191899797), [cleanup](https://docs.wisprflow.ai/articles/4283510616-Auto-Cleanup%3A-control-how-much-Flow-edits-your-dictation), [custom dictionaries](https://docs.wisprflow.ai/articles/4052411709-teach-flow-your-words-with-the-dictionary) and [snippets](https://docs.wisprflow.ai/articles/5784437944-create-and-use-snippets). Its supported language count differs from the number it can detect automatically. Measure recognition for the engines actually shipped.

Test hold, toggle and cancel on each desktop OS. Cover accented names, Arabic with English code identifiers, punctuation, an explicit self-correction, silence, microphone loss, focus changes, a locked vault and a provider outage. Measure time to first text, time to final insertion and memory after the speech worker unloads.

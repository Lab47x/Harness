# Project harness

The harness coordinates coding, media production and publishing within projects.

## Project work

**Project**:
A workspace for related **Tasks** with an ongoing **Orchestrator** conversation, **Project memory**, a **Project browser** and its own schedules. A coding project can span several repositories, and a repository can belong to several projects.
_Avoid_: Repository, session

**Coding workspace**:
The view for working on software projects, following **Threads** and inspecting code changes and reviews.
_Avoid_: Repository

**Creative workspace**:
The view for making images and videos from source materials, previewing results and requesting revisions in ordinary language.
_Avoid_: Timeline editor

**Project memory**:
Knowledge retained across **Tasks** in one **Project**, such as a decision about how to test a feature.
_Avoid_: Chat history

**Project browser**:
The browsing environment shared by the user and authorised agents in a **Project**. Its **Browser sessions** belong to the project.
_Avoid_: Skills browser

**Task**:
An outcome requested from the **Orchestrator**, either directly or through a **Schedule**.
_Avoid_: Thread

**Schedule**:
A rule for when a **Task** starts within a **Project**.
_Avoid_: Timer

**Orchestrator**:
The agent responsible for dividing a **Task** among **Threads**, combining their results and responding to feedback on behalf of a **Project**.
_Avoid_: Manager, main thread

**Thread**:
An independently steerable agent session that owns a portion of a **Task** delegated by the **Orchestrator**. Each thread has its own conversation and isolated edits.
_Avoid_: Task, branch

**Effort**:
The requested level of reasoning for a model in a particular role. The choices are Medium, High and Extra.
_Avoid_: Speed, model size

**Approved fallback**:
An alternative provider in the user's ordered list for a model role. The **Orchestrator** follows the list in strict order when a provider cannot complete a **Task**.
_Avoid_: Default model

**Dictation**:
Spoken input that becomes editable text in the active field, whether the user is writing a coding instruction, a review comment or a creative brief.
_Avoid_: Voice command

## Accounts and publishing

**Saved login**:
A sign-in record that the user can authorise for use in more than one **Project**.
_Avoid_: Browser session

**Browser session**:
The state a site maintains after the user signs in to a particular **Project browser**.
_Avoid_: Saved login

**Paired tab**:
A tab the user explicitly shares from an existing browser profile with a **Project**. It retains that profile's sign-in state.
_Avoid_: Isolated profile

**Publishing destination**:
The particular channel, profile or page receiving a post. One **Saved login** may give access to several destinations.
_Avoid_: Login, platform

**Workflow**:
A sequence of related steps for achieving a **Task**, such as researching a channel, producing a video and uploading it.
_Avoid_: Schedule

**Asset**:
A file used or produced in a **Workflow**, such as a source clip, voiceover, generated image or thumbnail.
_Avoid_: Attachment

## Code review

**Reviewer**:
The agent that evaluates proposed changes and recommends fixes. The user makes the final decision to merge.
_Avoid_: Approver

**Review finding**:
A problem the **Reviewer** identifies in a proposed change, together with a recommended fix.
_Avoid_: Comment

**Review cycle**:
The exchange in which the **Reviewer** assesses a change and the **Orchestrator** addresses **Review findings** for reassessment.
_Avoid_: Pull request

**Classification**:
The assessment of what a change affects, its risk and the scope of review it needs.
_Avoid_: Approval, finding severity

**Code review**:
The assessment of whether the proposed change meets its intent, preserves existing behaviour and has appropriate test coverage.
_Avoid_: Classification

**Security review**:
The separate assessment of how a proposed change affects the data and capabilities the project must protect.
_Avoid_: Code review

**Merge policy**:
The user's rules for deciding whether a proposed revision has passed its required checks.
_Avoid_: Confidence score

**Ready to merge**:
The state of a revision that satisfies the applicable **Merge policy**. The user still decides whether to merge.
_Avoid_: Merged, auto-approved

**Review inbox**:
The collection of reviews for selected repositories, including local changes and pull requests from other contributors where monitoring is enabled.
_Avoid_: GitHub inbox

**Repository grant**:
Permission for an agent to perform a particular action in a particular repository, such as opening a pull request.
_Avoid_: Full access

## Skills

**Skill**:
A reusable set of instructions for a particular kind of work. A skill can be enabled for a **Project** and invoked by name.
_Avoid_: Agent, model

**Skills browser**:
The place to find, inspect and manage personal and project skills, including those available from the **Public catalogue**.
_Avoid_: Project browser

**Public catalogue**:
A searchable collection of publicly available skills that users can choose to import.
_Avoid_: Installed skills

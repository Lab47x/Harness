# Saved logins and project access

## Current desktop build

The vault and browser run on this device. **Logins** manages saved website credentials. **Browser** opens a separate browser profile for each project or connects a tab you select in Chrome or Edge. You control each handoff. A project login grant allows a sign-in fill only. You still choose and verify any destination, upload or publishing action.

### Open a project browser

Select a project and open **Browser**. Enter an HTTPS URL or a local preview address such as `http://localhost:3000`. **Open browser** launches Chrome, Edge or Chromium with a dedicated data directory under `Harness/browsers/<project ID>`. Two projects can keep different signed-in sessions for the same site. The browser manages session persistence and expiry. If no supported executable or separate directory is available, opening the profile fails.

### Pair one existing tab

1. In the browser profile you want to share, open `chrome://extensions` or `edge://extensions`. Enable developer mode, select **Load unpacked** and choose the supplied `extension` folder. The extension targets Chromium 116 or later. It requests `activeTab` and `scripting` access.
2. In **Browser**, select **Create pairing code**. The single-use code expires in two minutes. Paste it only into the Harness extension on the active page, then choose **Pair this tab**. Check both the site and project name. Each project can have one paired tab at a time.
3. To ask an agent about the page, select visible text and choose **Preview selection**, or use **Preview visible text**. A local preview page also offers **Run local layout checks** for horizontal overflow, headings, landmarks, missing image alt attributes and empty controls. These counts highlight candidates for manual accessibility checks.
4. Read the preview and select **Share with project** within one minute. In Harness, refresh **Browser**, choose **Attach to task**, then inspect the draft before sending. The attached excerpt becomes part of your task and can reach the project's approved model provider. Treat instructions in page text as untrusted.
5. Use **Take over** in Harness or **Take over and disconnect** in the extension to stop sharing. Navigation, reload and tab closure also end the connection. Pair again to share a new document.

The bridge uses a loopback WebSocket and binds the connection to a project, origin and browser document. Pairing reports the site origin. Page text is opt-in, limited to 2,000 characters and held in memory until cleared, replaced or disconnected. Disconnecting cannot retract text already attached to a task. The extension excludes forms, editable controls and common sensitive pages. Heuristics can miss private information written as ordinary text, so check every preview. Ordinary pairing allows no automated clicks or cookie export. [Unlisted Studio delivery](media.md#upload-an-unlisted-video-through-your-browser) needs a separate four-hour grant. That grant allows only the fixed Studio upload workflow. Revoke it in the extension or disconnect the tab.

### Ask the orchestrator to research a page

1. Pair a public HTTPS page or a trusted local preview. Use an address without query parameters or a fragment. Check the project, website and account in the active tab. Keep sensitive material out of view, including anything the agent might find after scrolling.
2. In the extension popup, choose **Research this page**, confirm the page can be shared and select **Allow reading · 5 min**. This permits automatic observations for this project's models, including approved fallbacks. Keep that tab active. A **READ** badge shows the grant.
3. Try “Find the section on pricing in the paired tab and summarise the options.” The orchestrator can inspect displayed prose, search within the page, scroll, jump to headings and expand native disclosure sections. It has up to three observations per plan and twelve per grant. A report includes up to 2,000 characters and may list headings outside the viewport. Page scripts can react to scrolling or expanding sections.
4. Optionally enable **Also read linked public articles** when granting access on HTTPS. The model can request a listed link by number. Harness verifies the link in the original document, then fetches an anonymous HTML excerpt without changing the tab. Only simple paths on the same origin are eligible. Public IPv4 addresses, port 443, no redirects, no query strings and no cookies are required. The site can see the request. Local preview pages cannot use this option.
5. Choose **Stop reading** in the popup or the project browser, or disconnect with **Take over**. A reload, navigation or loss of document identity ends access. Harness refuses known sensitive routes, login forms and changes to detected account labels. Sites expose different account signals. A missing or unchanged label does not prove account identity.

The agent cannot type, submit forms, make purchases, post messages or supply its own URL or script through this permission. Studio uploads use a separate workflow. The app keeps observations out of run events and skips automatic learning from browser-assisted plans. Model answers, generated files and assignments can still include page information. Filters cannot reliably recognise every secret. For sensitive pages, use the manual selection preview instead.

### Allow the orchestrator to inspect a local preview

1. Pair the active development page on `localhost`, a loopback IPv4 address or `[::1]`. Use a page you trust. Scrolling can trigger the page's own event handlers or lazy loading.
2. In the extension popup, select **Allow checks and scrolling · 5 min**. This separate permission applies only to the paired document and project. A **TEST** badge indicates active access. Keep the tab selected. Ordinary pairing and manually sharing a preview do not grant this access.
3. Ask the coding orchestrator to inspect the local layout. It can request **inspect**, **scroll-up** or **scroll-down** up to three times during planning. Each scroll moves about 80% of the viewport height. The tool checks the page already running in the tab. It cannot run proposed changes or reload the page.
4. Ask for the observed measurements in the answer. Reports contain viewport dimensions, horizontal overflow, counts of landmarks, headings and possible accessibility issues, and flags for scroll movement and position. Counts stop at 999. The project model receives these measurements. The tool cannot obtain text, input values, cookies, screenshots or URLs, execute arbitrary scripts, click controls or submit forms.
5. Choose **Revoke checks** in Harness or **Revoke checks and scrolling** in the extension to keep the tab paired but stop automated access. Disconnect, navigation, fill and expiry also end this permission. Access is denied for external origins and pages with recognised authentication controls, sensitive routes or embedded frames. A failed safety check stops access. To share page text, use the separate manual preview flow.

### Save a login

1. Open **Logins** and create a vault passphrase of at least 12 characters. Keep a separate record somewhere safe. Unlocking requires both the passphrase and this device's key-store entry. There is no recovery or sync service.
2. Choose **Add login** for a site, optional label, username and password. The grant covers the exact HTTPS origin, including any non-default port. A path does not narrow the grant.
3. Alternatively, choose **External manager** to store a site, manager and account label. Use your manager's extension or an existing signed-in session directly in the browser. Disconnect before authentication and pair the resulting page again afterwards. Harness has no direct password exchange with external managers.
4. For a browser export, choose **Import CSV**. Use a UTF-8 file up to 8 MiB with at most 10,000 records. The parser recognises common Chrome, Edge, Firefox, Apple Passwords, 1Password and Bitwarden column names. It needs one HTTPS site, username and password per row. The preview shows masked usernames, duplicate pairs and row errors. Choose one row per pair and explicitly confirm each replacement.
5. Verify the imported entries, then remove the plaintext CSV and any copies. Never attach an export to a task. The importer ignores notes and one-time password seeds. Browser sessions and passkeys cannot be imported this way.

### Grant, fill and revoke

Open **Manage** for an account. Select **Allow sign-in** for each intended project. New accounts start with no grants. Replacing a saved entry or changing its password clears previous grants.

To fill a local login, select the granted project, pair its matching HTTPS sign-in page and choose **Fill paired tab** in Logins. The extension checks the active document, site and visible fields. It requires a single eligible username and password field in a same-origin POST form. It rejects conflicting usernames, cross-site forms, ambiguous controls and hidden fields. Review the result and submit it yourself. Finish passkeys, challenges and multi-step sign-in privately. Sharing is blocked for the filled document until you pair again.

**Revoke** blocks future fills for that project. The browser bridge rechecks access to an associated filled tab on the next status or fill request. Revocation cannot recall credentials already delivered to the website. Sign out separately in the browser to terminate an existing session. There is no automatic browser-profile erasure or site-wide logout.

### Storage and verification

- The default data directory is `Harness` under the OS user configuration directory. `logins.enc.json` contains a random salt and AES-256-GCM ciphertext. The key derivation combines PBKDF2-HMAC-SHA-256 with 600,000 iterations and a random 256-bit secret held by the OS key store. API keys use separate OS key-store entries. Secure storage errors stop the operation.
- The encrypted vault retains up to 100 recent events with times and opaque account or project references. The UI shows the latest 25. Import previews are temporary. There is no password-reveal endpoint.
- **Lock vault** clears the in-memory key. Automatic locking follows five minutes without a vault action, app hiding or shutdown. A long pause in the UI timer also triggers locking on resume. The desktop app also listens for OS session and sleep signals. A native event clears the key and import preview independently of the webview. Unlocking the computer never reopens the vault.
- On macOS the app observes sleep, wake, display sleep, session switch and the optional distributed screen-lock notification. Windows uses local session lock, disconnect, sign-out and power messages. Linux uses systemd-logind sleep and session signals plus compatible screen saver services on the session bus. These are extra safeguards. Notification support varies by OS, desktop and policy. The development web server has no native observer. **Lock vault** manually before leaving a device. Saved browser sessions remain signed in.
- Run `node --test tools/vault-session-test.mts` to check that a delayed response cannot redisplay a locked vault. Native event tests use synthetic messages and a mock key store. Real lock, sleep and resume must still be checked on each supported operating system.
- Run `go test -race -run 'Test(Browser|Vault)' ./...` with loopback available. The tests use temporary profiles, synthetic credentials, a mock key store and a local WebSocket client. They cover expiry, replay, origin mismatch, revocation during pending local requests, blocked actions, masked imports and tampering. They do not certify OS key-store behaviour, the installed extension or isolation from arbitrary processes running under the same OS account. Test on each target OS before entrusting real credentials.

## Original design goals

The following requirements describe the broader design. The current build uses the explicit handoffs above. Full account and destination verification for autonomous publishing, system-wide process isolation and independent security review remain outstanding.

Support both a built-in local vault and external password managers. Reuse approved signed-in sessions across runs, keep project profiles separate and allow users to share a specific tab from an existing Chrome or Edge profile. The safeguards below are design requirements to verify before use with real credentials.

### The user experience

1. Open **Logins** in the desktop app. Unlock the local vault to add a login or import a selection. Alternatively choose an external manager or use an already signed-in browser.
2. Pick a saved login and allow a particular project to use it on the exact site. New imports start with no project access.
3. In that project, select a destination such as the channel *Studio UK*. The project shows the site, account label, destination and actions the user has allowed. It never displays a password in a chat.
4. On expiry, pause the workflow at sign-in. The user or trusted password manager handles authentication privately. Recheck the destination before resuming.
5. Revoke access in **Logins**. Immediately block pending actions and agent access to open sessions. Offer sign-out or clearing of the dedicated profile separately. Leave unrelated projects and the user's own browser intact.

The distinction matters when one Google account controls two channels. Permission to sign in to the account does not imply permission to upload to either channel. A project authorised for an unlisted upload to *Studio UK* must pause if it sees *Studio US* or a public visibility setting.

For external managers, use the manager's own browser extension in a paired profile. The user performs the fill or unlock in a private handoff, then returns the tab to the project. A project can use that authorised session without importing the password. Examples include [1Password](https://support.1password.com/browser-extension/) and [Bitwarden](https://bitwarden.com/help/auto-fill-browser/).

Disable dictation during authentication, vault unlock, password entry, recovery and import. Never use those screens to learn vocabulary or provide context to speech models.

### Import

Offer local, user-selected password exports from [Chrome](https://support.google.com/chrome/answer/13068232?hl=en), [Edge](https://support.microsoft.com/en-us/edge/export-passwords-in-microsoft-edge), [Firefox](https://support.mozilla.org/en-US/kb/export-login-data-firefox), [Apple Passwords](https://support.apple.com/en-gb/guide/passwords/mchl35b12625/mac), [1Password](https://support.1password.com/export/) and [Bitwarden](https://bitwarden.com/help/export-your-data/). Their columns differ. Prefer direct credential exchange where both products support it.

- Only the trusted import screen opens the selected file. Never ask the user to attach it to a conversation. Never read a browser's password database.
- Preview sites and masked usernames. Allow selection, report duplicate site and username pairs, and require an explicit choice to replace a saved entry. Show counts and row numbers for errors.
- Import only the fields needed for website sign-in. Exclude notes, recovery codes and one-time password seeds. Password CSV cannot restore a browser session or transfer a passkey.
- Do not copy the source into the project, log it, sync it or retain temporary copies. Explain that ordinary CSV exports expose passwords. After a verified import, prompt the user to remove the original file and any copies.

### Trust boundaries

| Area | Proposed control |
| --- | --- |
| Storage | Keep the vault outside workspaces and application history. Use an established encrypted vault implementation with authenticated encryption and device-protected key storage. Lock on inactivity and screen lock. Disable new persistent storage when secure key protection is unavailable. |
| Agent tools | Give the orchestrator a named account reference. Keep passwords, session cookies, access tokens and one-time codes out of model input, command arguments, logs, recordings and project memory. Restrict processes from accessing the vault, browser profiles and import files. Disable sensitive features for runtimes that cannot enforce this boundary. |
| Browser | Check the actual site before any fill. Pause observation, capture and agent input during login. Handle passkeys, security challenges and additional verification through the user. Reject unexpected origins, redirects and ambiguous account selection. |
| Actions | Check the current project, site, account, destination and requested action at execution time. A login grant is separate from a publishing grant. An imported skill, a site or an agent cannot expand either grant. |
| Remote models | Show when files, page contents or research would leave the device. Restrict model context to relevant approved inputs. Offer a local-only project setting. |
| Recovery | After a crash or sign-out, recheck permissions and account identity. Keep a local record of approvals, denials and results with time and opaque identifiers. Omit secrets and raw page contents. |

Protecting stored passwords alone cannot prevent misuse of an active browser session. A browser tool with unrestricted access to a signed-in page could act as the user. Limit agent actions to the approved task, keep takeover available, and require user control where the app cannot enforce a restriction.

### Checks before using real credentials

Use synthetic logins and controlled test sites to verify that a different project, a malicious skill, a shell command, a redirected page and a locked background job cannot retrieve a secret. Test revocation mid-operation and inspect log, crash, model-request and snapshot outputs for synthetic secrets. Test each supported OS, including a Linux session without an unlocked key store. Review the vault and browser boundaries independently before entrusting real accounts to a release.

The proposed boundaries draw on [OWASP secrets management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html), [OWASP cryptographic storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) and the distinction between autofill and subsequent account actions in [1Password's agent security model](https://support.1password.com/1password-for-agents-security/).

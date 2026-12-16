# Optional publishing for creative drafts

A workflow can prepare a local draft without any API connection. **Copy text** and **Open LinkedIn** or **Open Instagram** continue to use the browser. A browser login does not grant API access. Scheduled runs and models can prepare drafts, but only an explicit approval from the app can publish through these connectors.

## Connect one account

1. In a Creative project, run a workflow with a LinkedIn or Instagram draft. For Instagram, choose a video workflow.
2. Open the completed version’s draft, then **Publish via API**. This screen starts with a local status check.
3. Supply your own access token for the selected platform and press **Verify and connect**. The app looks up the identity with that provider. Verify the displayed account name and numeric or member ID, including the linked Facebook Page for Instagram.
4. Use **Disconnect** to forget the local token before switching accounts or replacing an expired token. Revoke the provider grant separately in the provider’s settings if needed.

This is a developer-token integration. It does not include an OAuth registration wizard or token refresh. The token is stored through the OS credential store for this project, destination and account. The app fails closed when secure storage is unavailable. The local project record stores the verified account identifiers and display name. Never paste access tokens in the project chat, workflow or draft.

### LinkedIn member posts

Use a member access token with `openid` and `profile` for [Sign In with LinkedIn using OpenID Connect](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2), plus `w_member_social` and access to the [Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api). Check your developer app’s approved products and access level. Harness checks `/v2/userinfo` and uses the returned member ID as the person author.

Choose **Review public post**, check the account and full text, type `PUBLISH` and click **Publish publicly**. This creates a public, text-only member post in the main feed. The app escapes [LinkedIn formatting characters](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format) as literal text. Organisation pages, rich mentions and attachments are outside this connector.

### Instagram professional Reels

Use a Facebook Page access token through Facebook Login for Business. [Link the professional Instagram account to that Page](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/get-started/). Check [Meta’s publishing requirements](https://developers.facebook.com/documentation/instagram-platform/content-publishing), including `instagram_basic`, `instagram_content_publish` and `pages_read_engagement` permissions. Page roles, additional permissions, app access level and Page Publishing Authorization may affect eligibility. Personal Instagram accounts and Instagram Login tokens are unsupported.

1. Review the caption, exact rendered video and account. Choose **Review upload**, type `UPLOAD` and click **Upload to Meta**. This sends the MP4 and caption to Meta and creates an unpublished container. Closing the dialog does not cancel an upload or delete a remote container.
2. Reopen the same draft and use **Check processing**. Allow roughly a minute between checks. There is no background poller. Meta must report `FINISHED` before the app enables public approval.
3. Verify the account and Reel again. Type `PUBLISH` and click **Publish publicly**. This creates a public Reel with `share_to_feed=false`. The connector does not upload a separate cover.

Use a Harness workflow MP4 lasting 3 seconds to 15 minutes and up to 64 MiB. The app hashes the file against the selected version and uploads the verified bytes directly to Meta. The memory cap limits upload size. [Meta’s Reel specifications](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media/) also apply. A failed or expired container requires a fresh upload approval. Photos, carousels, Stories and hosted media URLs are outside this connector.

## Delivery safeguards and limits

- Each review expires after five minutes and is valid once. Opening another API review invalidates the earlier one. The app verifies provider identity again immediately before each approved action.
- Only the official LinkedIn, Facebook Graph and Meta upload endpoints receive credentials. Redirects are disabled. No third-party media host is involved.
- A local attempt record is reserved **before** each public request. A confirmed result displays the provider post ID. If the app crashes, loses connectivity or receives an ambiguous response, the delivery stays unconfirmed. Check the account directly. The app will not automatically retry or allow the same account and content to be submitted again in this data directory. This includes rejected requests without a valid receipt.
- Matching uses destination, account ID, exact caption or text and the Reel fingerprint when present. It applies across versions, projects and restarts in this installation. Browser posts, other installations, modified copy and separately rendered files cannot be deduplicated this way.
- Tests use synthetic provider responses and an in-memory keychain. No live account or public post was used to validate platform credentials, entitlement, visibility or delivery.

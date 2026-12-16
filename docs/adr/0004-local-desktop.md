# Keep the first release local to the desktop

The app opens in the current OS account without a Harness registration or sign-in. Website logins remain in a separately protected vault, and model and Git credentials use the device key store. Adding a Harness account later must not unlock the vault or silently sync its contents.

Use a Go host and the operating system's webview for the desktop shell. Start a dedicated Chrome, Edge or Chromium profile on demand for sites. Existing browser tabs are paired explicitly through the supplied extension. Media processing, speech and local model workers start on demand. Keeping the app process alive after closing its window is optional. Schedules catch up at most once per missed interval group on wake or restart.

The marketing site, site downloads, shared website and desktop account system and hosted workspace belong to phase two. A local development server used for testing is not the hosted product.

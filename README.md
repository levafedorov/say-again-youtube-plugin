# SayAgain — Prototype 1

Browser extension for language learners. Select a subtitle phrase on YouTube → play it back → save it to a sidebar. Saved phrases survive in-tab navigation and can replay across videos.

## Tech stack

- [WXT](https://wxt.dev) — Manifest V3 extension builder
- Vue 3 — UI components
- Pinia — in-memory state (persists for the tab session)

## Run locally

### Prerequisites

- Node.js 18+
- Google Chrome or Chromium-based browser

### Install and build

```bash
npm install
npm run build
```

The output lands in `.output/chrome-mv3/`.

### Load into Chrome

1. Open Chrome and go to `chrome://extensions`
2. Enable **Developer mode** (toggle in the top-right corner)
3. Click **Load unpacked**
4. Select the `.output/chrome-mv3` folder

The extension is now active.

## Test on YouTube

### Flow 1 — Capture and replay on the same video

1. Open any YouTube video that has **subtitles** (CC button visible).
2. Turn subtitles on.
3. While the video plays, **click and drag to select** text inside the subtitle block at the bottom of the player.
4. A dark phrase card appears above your selection with three buttons:
   - **▶ Play** — seeks the video back to the moment of the phrase and plays it
   - **Save** — saves the phrase to the sidebar and closes the card
   - **✕** — dismisses the card without saving
5. Click **▶ Play** to confirm the timestamp is correct.
6. Click **Save**.
7. The phrase appears in the **SayAgain sidebar** on the right side of the screen.
8. Click **▶ Play** inside the sidebar card — the video seeks back and plays from that timestamp.

### Flow 2 — Cross-video replay

1. Save a phrase from one video (Flow 1 above).
2. Navigate to a **different YouTube video** (the sidebar persists — it's a content script overlay).
3. Find the saved phrase in the sidebar and click **▶ Play**.
4. The extension redirects you back to the original video at the saved timestamp and plays it.

### Flow 3 — Sidebar collapse

1. Click the **▶** toggle button in the sidebar header to collapse it.
2. Click **◀** to expand it again.
3. Saved phrases are still there.

### Flow 4 — Remove a phrase

1. Click **✕** on any phrase in the sidebar.
2. The phrase is removed immediately.

## Notes

- **State is in-memory**: closing or refreshing the tab resets all saved phrases. This is intentional for the prototype.
- **Subtitles must be on**: selection only registers inside `.ytp-caption-window-container`. Auto-generated subtitles work the same as manual ones.
- **Works in Chrome / Edge / Brave** (any Chromium-based browser with extension developer mode).
- Firefox requires a separate MV2 build and is out of scope for this prototype.

## Development mode (hot reload)

```bash
npm run dev
```

WXT watches for file changes and rebuilds automatically. Reload the extension in `chrome://extensions` after each rebuild to pick up changes.

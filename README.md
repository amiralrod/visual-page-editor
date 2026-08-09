# Visual Page Editor (Chrome extension)

A Canva-style visual editor for any web page. Click the toolbar icon and you can drag, resize, edit text, change colors, add shapes and text boxes, undo and redo. When you're done, download the edited page as one self-contained HTML file.

The editing engine is a copy of the `edit-single-file-web` skill's editor (`editor.js` + `editor.css`).

## How it works

- Nothing runs on any page automatically. The extension only touches a tab when you click its icon.
- Clicking the icon injects the editor into the current tab and turns edit mode on. Clicking again turns it off. So do the toolbar's ✖ Close button, the `E` key and `Esc`. The little "ON" badge on the icon shows the state.
- **While edit mode is on the page is frozen**: its buttons, links, forms and scripts don't react, so you can click a button to select and move it instead of triggering it. Turn edit mode off and the page works normally again. Embedded frames (`iframe`) are switched off during editing for the same reason — clicking one selects the box around it.
- If a page already has the editor built in (decks made with the skill), the extension detects it and just toggles it instead of adding a second copy.
- The "⬇ Single file" button in the editor toolbar downloads the page as one HTML file with stylesheets and images embedded inside it.
- The editor's own "💾 Save" button still works as before (saves the HTML without embedding outside resources).

## Install (unpacked, for yourself)

1. Open Chrome and go to `chrome://extensions`
2. Turn on **Developer mode** (top-right toggle)
3. Click **Load unpacked** and choose this folder (`editor-extension`)
4. Pin the icon: click the puzzle-piece button in Chrome's toolbar, then the pin next to "Visual Page Editor"

**For local files (file:// pages):** on `chrome://extensions`, click **Details** on Visual Page Editor and turn on **Allow access to file URLs**. Chrome hides local files from every extension until this is on, and nothing in the manifest can grant it. If you click the icon on a local file without it, the extension now opens `help.html`, which explains the setting and deep-links to it.

## Limitations (by design, to keep permissions minimal)

- Images hosted on other websites that don't allow cross-site access can't be embedded. They stay as regular links in the saved file, so they still show while you're online.
- On `file://` pages, linked-in local images can't be embedded either (Chrome blocks reading local files from scripts). Decks built by the skill are already self-contained, so this rarely matters.
- Chrome system pages (`chrome://…`, the Web Store) and PDFs can't be edited. The badge shows ✕ if you try.
- The page freeze can't reach inside an `iframe` (a separate page), so frames are made click-through while editing instead.
- Freezing catches clicks, double-clicks, form submits and Enter/Space. A page that acts on `mouseup` alone (rare) could still react.

## Updating the editor engine

`editor.js` and `editor.css` here are copies. When the skill's editor improves, re-copy them:

```bash
cp ~/Claude\ Code/System/Skills/mine/edit-single-file-web/scripts/editor.js \
   ~/Claude\ Code/System/Skills/mine/edit-single-file-web/scripts/editor.css \
   ~/Claude\ Code/Projects/editor-extension/
```

Then click the refresh arrow on the extension's card in `chrome://extensions`.

## Publishing to the Chrome Web Store (free)

One-time setup:

1. Create a developer account at https://chrome.google.com/webstore/devconsole with your Google account. There's a one-time $5 registration fee (that's the only cost; listing free extensions costs nothing more).

For each release:

2. Zip the contents of this folder (the files, not the folder itself):
   ```bash
   cd ~/Claude\ Code/Projects/editor-extension && zip -r ../editor-extension.zip . -x '.*'
   ```
3. In the developer console, click **New item** and upload the zip.
4. Fill in the listing: description, category (Productivity), language, at least one screenshot (1280×640 or 640×400 — take one of the editor open on a page), and the 128px icon (already in `icons/`).
5. Privacy tab: state the single purpose ("visually edit web pages and save them as HTML"), justify the two permissions (`activeTab` and `scripting`: "injects the editor into the current tab only when the user clicks the toolbar icon"), and declare that no user data is collected.
6. Submit for review. First review usually takes a few days. Updates go through the same review, usually faster.

Because the extension uses only `activeTab` + `scripting` (no access to browsing data, no remote code, nothing collected), it sits in the lowest-risk review category.

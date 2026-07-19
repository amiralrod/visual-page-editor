/* Visual Page Editor — background service worker.
   Injects the editor into the active tab when the toolbar icon is clicked,
   then toggles edit mode by simulating the editor's own "e" hotkey. */

const BADGE_COLOR = '#8f4fd7';

/* Runs inside the page: true if the editor toolbar already exists in the DOM
   (either pre-injected by the page itself or injected earlier by us). */
function probeEditor() {
  return !!document.getElementById('ed-toolbar');
}

/* Runs inside the page: toggle edit mode via the editor's "e" hotkey and
   report the resulting state. Blur any focused field first — the editor
   ignores the hotkey while an input is focused. */
function toggleEditor() {
  if (document.activeElement && document.activeElement !== document.body) {
    try { document.activeElement.blur(); } catch (e) {}
  }
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e' }));
  return document.body.classList.contains('ed-on');
}

async function setBadge(tabId, text) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
    await chrome.action.setBadgeText({ tabId, text });
  } catch (e) { /* tab may be gone */ }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  const target = { tabId: tab.id };
  try {
    const [{ result: present }] = await chrome.scripting.executeScript({
      target, func: probeEditor
    });
    if (!present) {
      await chrome.scripting.insertCSS({ target, files: ['editor.css'] });
      await chrome.scripting.executeScript({ target, files: ['editor.js', 'bridge.js'] });
    } else {
      /* Editor already on the page (e.g. a deck with it built in) —
         only add the bridge (save button + badge sync). bridge.js guards
         against running twice. */
      await chrome.scripting.executeScript({ target, files: ['bridge.js'] });
    }
    const [{ result: on }] = await chrome.scripting.executeScript({
      target, func: toggleEditor
    });
    await setBadge(tab.id, on ? 'ON' : '');
  } catch (e) {
    /* Pages Chrome refuses to inject into: chrome://, Web Store, PDFs, etc. */
    await setBadge(tab.id, '✕');
  }
});

/* Keep the badge honest when the user toggles with the "e" key instead of
   the toolbar button (bridge.js reports state changes). */
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'esfw-state' && sender.tab && sender.tab.id) {
    setBadge(sender.tab.id, msg.on ? 'ON' : '');
  }
});

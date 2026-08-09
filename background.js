/* Visual Page Editor — background service worker.
   Injects the editor into the active tab when the toolbar icon is clicked,
   and turns edit mode on/off on every following click. */

const BADGE_COLOR = '#8f4fd7';

/* Runs inside the page: true if the editor toolbar already exists in the DOM
   (either pre-injected by the page itself or injected earlier by us). */
function probeEditor() {
  return !!document.getElementById('ed-toolbar');
}

/* Runs inside the page: flip edit mode and report the resulting state.
   Three ways in, tried in order, because the editor may live in a different
   JavaScript world than this function:
     1. window.__esfwSetEdit — our own injected editor, same world.
     2. an 'esfw:toggle' DOM event — crosses worlds; understood by pages that
        already carry a recent copy of the editor.
     3. a fake "e" keypress — last resort for older pages with the editor
        built in before the event existed. */
function toggleEditor() {
  if (document.activeElement && document.activeElement !== document.body) {
    try { document.activeElement.blur(); } catch (e) {}
  }
  const isOn = () => document.body.classList.contains('ed-on');
  const before = isOn();

  if (typeof window.__esfwSetEdit === 'function') {
    window.__esfwSetEdit(!before);
    return isOn();
  }
  document.dispatchEvent(new CustomEvent('esfw:toggle', { detail: { on: !before } }));
  if (isOn() !== before) return isOn();

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
  return isOn();
}

async function setBadge(tabId, text) {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
    await chrome.action.setBadgeText({ tabId, text });
  } catch (e) { /* tab may be gone */ }
}

/* Chrome blocks extensions from local files unless the user ticks
   "Allow access to file URLs" on the extension's own settings page. Nothing in
   the manifest can grant it, so detect it and explain it instead of failing
   silently. */
async function fileAccessAllowed() {
  try {
    if (chrome.extension && chrome.extension.isAllowedFileSchemeAccess) {
      return await chrome.extension.isAllowedFileSchemeAccess();
    }
  } catch (e) { /* API unavailable — let the injection attempt decide */ }
  return true;
}

let helpTabId = null;
async function openHelp() {
  if (helpTabId !== null) {
    try { await chrome.tabs.update(helpTabId, { active: true }); return; }
    catch (e) { helpTabId = null; }
  }
  try {
    const t = await chrome.tabs.create({ url: chrome.runtime.getURL('help.html') });
    helpTabId = t.id;
  } catch (e) { /* nothing else we can do */ }
}
chrome.tabs.onRemoved.addListener((id) => { if (id === helpTabId) helpTabId = null; });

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
    /* Injection was refused. Causes: local files with file access switched off
       (fixable by the user), or a page Chrome protects outright — chrome://,
       the Web Store, PDFs, view-source.
       We can't tell which one from here: Chrome's error text doesn't name the
       page ("Cannot access contents of the page…"), and it withholds tab.url for
       precisely the tabs we were denied. So use the one signal that is always
       readable — whether file access is off — and let the help page explain both
       cases. With file access already on there is nothing to fix, so the ✕ badge
       stays the only feedback instead of a tab opening on every click. */
    await setBadge(tab.id, '✕');
    if (!(await fileAccessAllowed())) await openHelp();
  }
});

/* Reloading or leaving a page wipes the injected editor, but the badge is
   per-tab and would still read "ON" for a page that no longer has an editor. */
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading') setBadge(tabId, '');
});

/* Keep the badge honest when the user toggles with the "e" key instead of
   the toolbar button (bridge.js reports state changes). */
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'esfw-state' && sender.tab && sender.tab.id) {
    setBadge(sender.tab.id, msg.on ? 'ON' : '');
  }
});

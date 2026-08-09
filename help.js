/* Visual Page Editor — help page.
   Deep-links to this extension's OWN entry in chrome://extensions, which is where
   the "Allow access to file URLs" switch lives (it is not on the main list).

   A plain <a href> can't point at a chrome:// page, so the jump has to go through
   chrome.tabs.create. That only exists when this page is opened by the extension;
   if the file is opened straight from disk there is no chrome.* at all, so every
   control here degrades to "copy the address and paste it yourself" instead of
   silently doing nothing. */
(function () {
  var codeEl  = document.getElementById('url');
  var openBtn = document.getElementById('open');
  var copyBtn = document.getElementById('copy');
  var status  = document.getElementById('status');
  var note    = document.getElementById('note');

  var hasExtension = false;
  try { hasExtension = !!(window.chrome && chrome.runtime && chrome.runtime.id); } catch (e) {}

  var url = hasExtension ? 'chrome://extensions/?id=' + chrome.runtime.id
                         : 'chrome://extensions';
  codeEl.textContent = url;

  function say(msg) {
    status.textContent = msg;
    clearTimeout(say.t);
    say.t = setTimeout(function () { status.textContent = ''; }, 4000);
  }

  function copyAddress(thenSay) {
    try {
      navigator.clipboard.writeText(url).then(
        function () { say(thenSay || 'Copied — paste it into a new tab'); },
        function () { selectAddress(); }
      );
    } catch (e) { selectAddress(); }
  }

  /* clipboard blocked (or no permission): highlight the text so Cmd+C works */
  function selectAddress() {
    try {
      var r = document.createRange();
      r.selectNodeContents(codeEl);
      var s = window.getSelection();
      s.removeAllRanges(); s.addRange(r);
      say('Press Cmd+C to copy the highlighted address');
    } catch (e) { say('Copy the address below by hand'); }
  }

  copyBtn.addEventListener('click', function () { copyAddress(); });

  if (hasExtension) {
    openBtn.addEventListener('click', function () {
      try {
        chrome.tabs.create({ url: url });
      } catch (e) {
        /* should not happen, but never leave the button doing nothing */
        copyAddress('Chrome blocked the jump — address copied, paste it into a new tab');
      }
    });
  } else {
    /* opened as a plain file, outside the extension */
    openBtn.disabled = true;
    openBtn.title = 'Only works when this page is opened by the extension';
    note.hidden = false;
    note.innerHTML = '<b>This page was opened outside the extension</b>, so it ' +
      'cannot jump straight to the right settings page. Open ' +
      '<code>chrome://extensions</code>, find <b>Visual Page Editor</b>, and click ' +
      '<b>Details</b> — the switch is on that page.';
  }
})();

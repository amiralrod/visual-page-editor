/* Visual Page Editor — bridge.
   Injected alongside editor.js. Adds a "⬇ Single file" button to the editor
   toolbar that downloads the current page as one self-contained HTML file
   (stylesheets and images embedded), and reports edit-mode state to the
   background worker so the toolbar badge stays in sync with the "e" hotkey. */
(function () {
  if (window.__esfwBridge) return; window.__esfwBridge = true;

  /* ---------- badge sync ---------- */
  function reportState() {
    try {
      chrome.runtime.sendMessage({
        type: 'esfw-state',
        on: document.body.classList.contains('ed-on')
      });
    } catch (e) { /* extension was reloaded; ignore */ }
  }
  new MutationObserver(reportState)
    .observe(document.body, { attributes: true, attributeFilter: ['class'] });

  /* ---------- resource embedding helpers ---------- */
  var MAX_RESOURCE = 10 * 1024 * 1024; /* skip anything over 10 MB */

  function absURL(u, base) {
    try { return new URL(u, base || document.baseURI).href; } catch (e) { return u; }
  }
  function skippable(u) {
    return !u || /^(data:|blob:|#|about:|javascript:|mailto:|tel:)/i.test(u.trim());
  }

  /* Fetch a resource and return it as a data: URI, or null if unreachable
     (cross-origin without CORS, offline, file:// restrictions, too big). */
  function toDataURL(url) {
    return fetch(url, { cache: 'force-cache' })
      .then(function (r) {
        if (!r.ok) return null;
        return r.blob().then(function (b) {
          if (b.size > MAX_RESOURCE) return null;
          return new Promise(function (res) {
            var fr = new FileReader();
            fr.onload = function () { res(fr.result); };
            fr.onerror = function () { res(null); };
            fr.readAsDataURL(b);
          });
        });
      })
      .catch(function () { return null; });
  }

  /* Serialize a parsed stylesheet. Chrome resolves relative url() to absolute
     in cssText, which is exactly what we want. Returns null on cross-origin
     sheets (reading their rules throws a SecurityError). */
  function cssFromSheet(sheet) {
    try {
      var out = '';
      for (var i = 0; i < sheet.cssRules.length; i++) {
        var r = sheet.cssRules[i];
        if (r.styleSheet) { /* @import */
          var sub = cssFromSheet(r.styleSheet);
          out += (sub !== null ? sub : r.cssText) + '\n';
        } else {
          out += r.cssText + '\n';
        }
      }
      return out;
    } catch (e) { return null; }
  }

  /* Replace every url(...) in a CSS string with a data: URI where possible,
     otherwise with its absolute URL. */
  function inlineCssUrls(css, baseHref) {
    var re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
    var jobs = [], seen = {};
    var m;
    while ((m = re.exec(css)) !== null) {
      var raw = m[2];
      if (skippable(raw) || seen[raw]) continue;
      seen[raw] = true;
      jobs.push(raw);
    }
    var work = jobs.map(function (raw) {
      var abs = absURL(raw, baseHref);
      return toDataURL(abs).then(function (data) {
        return { raw: raw, repl: data || abs };
      });
    });
    return Promise.all(work).then(function (results) {
      results.forEach(function (r) {
        if (r.repl === r.raw) return;
        css = css.split('url(' + r.raw + ')').join('url(' + r.repl + ')')
                 .split("url('" + r.raw + "')").join("url('" + r.repl + "')")
                 .split('url("' + r.raw + '")').join('url("' + r.repl + '")');
      });
      return css;
    });
  }

  /* ---------- the snapshot ---------- */
  function saveSingleFile() {
    var clone = document.documentElement.cloneNode(true);

    /* strip every piece of editor UI (same list the editor's own export uses,
       plus the panels added since) */
    var kill = clone.querySelectorAll(
      '#ed-toolbar,#ed-hint,#ed-toast,#ed-restore,#ed-guide-v,#ed-guide-h,' +
      '#ed-shape-picker,#ed-text-tb,.ed-runtime,.ed-handle,.ed-del'
    );
    for (var i = 0; i < kill.length; i++) kill[i].remove();
    var cl = clone.querySelectorAll('.ed-hover,.ed-selected,.ed-editing');
    for (var j = 0; j < cl.length; j++) {
      cl[j].classList.remove('ed-hover', 'ed-selected', 'ed-editing');
    }
    var ce = clone.querySelectorAll('[contenteditable]');
    for (var k = 0; k < ce.length; k++) ce[k].removeAttribute('contenteditable');
    var body = clone.querySelector('body');
    if (body) body.classList.remove('ed-on');

    var tasks = [];

    /* 1. linked stylesheets → <style> (parsed rules first, raw fetch as fallback) */
    var links = [].slice.call(clone.querySelectorAll('link[rel~="stylesheet"][href]'));
    links.forEach(function (link) {
      var href = absURL(link.getAttribute('href'));
      var real = null;
      for (var s = 0; s < document.styleSheets.length; s++) {
        if (document.styleSheets[s].href === href) { real = document.styleSheets[s]; break; }
      }
      var cssP;
      var parsed = real ? cssFromSheet(real) : null;
      if (parsed !== null) {
        cssP = Promise.resolve(parsed);
      } else {
        cssP = fetch(href).then(function (r) { return r.ok ? r.text() : null; })
                          .catch(function () { return null; });
      }
      tasks.push(cssP.then(function (css) {
        if (css === null) { link.setAttribute('href', href); return; }
        return inlineCssUrls(css, href).then(function (finalCss) {
          var st = document.createElement('style');
          st.textContent = '\n' + finalCss;
          link.replaceWith(st);
        });
      }));
    });

    /* 2. url(...) inside existing <style> blocks and inline style attributes */
    var styles = [].slice.call(clone.querySelectorAll('style'));
    styles.forEach(function (st) {
      if (st.textContent.indexOf('url(') === -1) return;
      tasks.push(inlineCssUrls(st.textContent, document.baseURI).then(function (css) {
        st.textContent = css;
      }));
    });
    var styled = [].slice.call(clone.querySelectorAll('[style*="url("]'));
    styled.forEach(function (el) {
      tasks.push(inlineCssUrls(el.getAttribute('style'), document.baseURI).then(function (css) {
        el.setAttribute('style', css);
      }));
    });

    /* 3. images → data: URIs */
    var imgs = [].slice.call(clone.querySelectorAll('img[src]'));
    imgs.forEach(function (img) {
      var src = img.getAttribute('src');
      if (skippable(src)) return;
      var abs = absURL(src);
      tasks.push(toDataURL(abs).then(function (data) {
        if (data) {
          img.setAttribute('src', data);
          img.removeAttribute('srcset');
          /* a <picture> would override the embedded src with its <source> list */
          var pic = img.closest('picture');
          if (pic) {
            var srcs = pic.querySelectorAll('source');
            for (var q = 0; q < srcs.length; q++) srcs[q].remove();
          }
        } else {
          img.setAttribute('src', abs);
        }
      }));
    });

    return Promise.all(tasks).then(function () {
      /* 4. whatever still points elsewhere becomes an absolute URL so the
         saved file keeps working from the Downloads folder */
      var refs = [].slice.call(clone.querySelectorAll('[href],[src]'));
      refs.forEach(function (el) {
        ['href', 'src'].forEach(function (attr) {
          var v = el.getAttribute(attr);
          if (v !== null && !skippable(v)) el.setAttribute(attr, absURL(v));
        });
      });
      var base = clone.querySelector('base');
      if (base) base.remove();

      var html = '<!DOCTYPE html>\n' + clone.outerHTML;
      var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      var name = (location.pathname.split('/').pop() || '').replace(/\.html?$/i, '');
      try { name = decodeURIComponent(name); } catch (e) {}
      if (!name) {
        name = (document.title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page';
      }
      a.download = name + '-single.html';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    });
  }

  /* ---------- toolbar button ---------- */
  function addButton() {
    var row = document.getElementById('ed-row') || document.getElementById('ed-toolbar');
    if (!row) return false;
    if (document.getElementById('ed-singlefile-btn')) return true;
    var b = document.createElement('button');
    b.type = 'button';
    b.id = 'ed-singlefile-btn';
    b.className = 'ed-btn primary';
    b.textContent = '⬇ Single file';
    b.title = 'Download this page as one self-contained HTML file (styles and images embedded)';
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      if (b.disabled) return;
      b.disabled = true;
      b.textContent = '⏳ Saving…';
      saveSingleFile()
        .then(function () { b.textContent = '✓ Saved'; })
        .catch(function (err) {
          console.error('[Visual Page Editor] save failed:', err);
          b.textContent = '✕ Failed';
        })
        .then(function () {
          setTimeout(function () {
            b.textContent = '⬇ Single file';
            b.disabled = false;
          }, 2200);
        });
    });
    row.appendChild(b);
    return true;
  }

  /* The toolbar is created synchronously by editor.js, but retry briefly in
     case we were injected into a page whose own copy builds it later. */
  if (!addButton()) {
    var tries = 0;
    var t = setInterval(function () {
      if (addButton() || ++tries > 20) clearInterval(t);
    }, 100);
  }
})();

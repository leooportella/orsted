const OrstedAbout = (() => {
  const TEXT = 'Orsted is an independent collection of free tools built to make video editing faster and simpler.';
  const INFO = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2"/><path d="M8 7.4v3.6M8 5v.1"/></svg>';
  const CLOSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  const open = url => { try { new CSInterface().openURLInDefaultBrowser(url); } catch (e) {} };

  function mount({ button, tool, version, notices, onclose }) {
    const el = document.createElement('section');
    el.className = 'o-about'; el.hidden = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'About Orsted');
    el.innerHTML = `<div class="o-head"><h1>About Orsted</h1><span class="o-space"></span><button class="o-icon" data-close aria-label="Close" title="Close (Esc)">${CLOSE}</button></div>
      <div class="o-body"><img class="o-logo" src="shared/logo-on-dark.png" alt="Orsted">
      <p class="o-tool"></p><p>${TEXT}</p>
      <p>Created by Leonardo Portella<br><button class="o-link" data-url="https://x.com/leooeditas" title="https://x.com/leooeditas">@leooeditas</button></p>
      <p><button class="o-link" data-url="https://orsted.tools" title="https://orsted.tools">orsted.tools</button></p>
      <details><summary>Third-party notices</summary><ul></ul></details></div>`;
    const t = el.querySelector('.o-tool'), v = document.createElement('span');
    t.textContent = tool; v.textContent = version; t.append(v);
    for (const [name, note] of notices) { const li = document.createElement('li'), b = document.createElement('b'); b.textContent = name; li.append(b, ' ' + note); el.querySelector('ul').append(li); }
    document.body.append(el);
    button.innerHTML = INFO; button.title = 'About Orsted'; button.setAttribute('aria-label', 'About Orsted');
    let back = null;
    const items = () => [...el.querySelectorAll('button,summary')];
    const api = {
      get open() { return !el.hidden; },
      show() { back = document.activeElement; el.hidden = false; el.querySelector('[data-close]').focus(); },
      hide() { if (el.hidden) return; el.hidden = true; if (onclose) onclose(); else if (back && back.focus) back.focus(); },
    };
    button.addEventListener('click', api.show);
    el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.url) open(b.dataset.url); else api.hide(); });
    el.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); api.hide(); }
      if (e.key === 'Tab') { const l = items(), a = l.indexOf(document.activeElement), n = (a + (e.shiftKey ? -1 : 1) + l.length) % l.length; e.preventDefault(); l[n].focus(); }
    });
    return api;
  }

  return { mount, open, INFO, CLOSE };
})();

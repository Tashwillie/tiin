(function () {
  const modal = document.getElementById('guideModal');
  const form = document.getElementById('guideForm');
  const done = document.getElementById('guideDone');
  if (!modal || !form || !done) return;

  const f = {
    first: document.getElementById('gFirst'),
    last: document.getElementById('gLast'),
    email: document.getElementById('gEmail'),
    phone: document.getElementById('gPhone'),
    other: document.getElementById('gOther'),
    marketing: document.getElementById('gMarketing'),
    whatsapp: document.getElementById('gWhatsapp'),
    whatsappRow: document.getElementById('gWhatsappRow'),
    submit: document.getElementById('gSubmit'),
    error: document.getElementById('gError'),
  };
  const q1 = document.getElementById('gQ1');
  const q2 = document.getElementById('gQ2');
  const q3 = document.getElementById('gQ3');
  let lastFocus = null;
  let busy = false;

  const ATTR_KEY = 'tiin_attr';
  const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

  (function captureAttribution() {
    const params = new URLSearchParams(location.search);
    const fromUrl = {};
    let hasUtm = false;
    UTM_KEYS.forEach(function (k) {
      const v = params.get(k);
      if (v) { fromUrl[k] = v; hasUtm = true; }
    });
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(ATTR_KEY)) || {}; } catch (e) {}
    if (!(stored.utm_source || stored.referrer) && (hasUtm || document.referrer)) {
      const attr = Object.assign({}, fromUrl, { referrer: document.referrer || '', landing_page: location.pathname });
      try { localStorage.setItem(ATTR_KEY, JSON.stringify(attr)); } catch (e) {}
    }
  })();

  function attribution() {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(ATTR_KEY)) || {}; } catch (e) {}
    const params = new URLSearchParams(location.search);
    const live = {};
    UTM_KEYS.forEach(function (k) {
      const v = params.get(k);
      if (v) live[k] = v;
    });
    return Object.assign({ referrer: document.referrer || '', landing_page: location.pathname }, stored, live);
  }

  function open(e) {
    if (e) e.preventDefault();
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (!done.hidden) return;
    setTimeout(function () { f.first.focus(); }, 30);
  }

  function close() {
    modal.hidden = true;
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.querySelectorAll('.js-guide').forEach(function (el) {
    el.addEventListener('click', open);
  });
  modal.querySelectorAll('[data-close-guide]').forEach(function (el) {
    el.addEventListener('click', close);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !modal.hidden) close();
  });
  if (location.hash === '#guide') open();

  function checked(name) {
    return Array.prototype.map.call(form.querySelectorAll('input[name="' + name + '"]:checked'), function (el) { return el.value; });
  }

  f.marketing.addEventListener('change', function () {
    if (f.marketing.checked) document.getElementById('gConsentRow').classList.remove('g-consent-invalid');
  });

  form.querySelectorAll('input[name="investorType"]').forEach(function (el) {
    el.addEventListener('change', function () {
      const isOther = checked('investorType')[0] === 'other';
      f.other.hidden = !isOther;
      if (isOther) f.other.focus();
    });
  });

  form.querySelectorAll('input[name="priorities"]').forEach(function (el) {
    el.addEventListener('change', function () {
      const picked = checked('priorities');
      form.querySelectorAll('input[name="priorities"]').forEach(function (box) {
        box.disabled = picked.length >= 2 && !box.checked;
      });
    });
  });

  f.phone.addEventListener('input', function () {
    const has = !!f.phone.value.trim();
    f.whatsappRow.hidden = !has;
    if (!has) f.whatsapp.checked = false;
  });

  function mark(el, bad) {
    el.classList.toggle('g-invalid', !!bad);
    return !bad;
  }

  function validate() {
    let ok = true;
    ok = mark(f.first.closest('.g-field'), !f.first.value.trim()) && ok;
    ok = mark(f.last.closest('.g-field'), !f.last.value.trim()) && ok;
    ok = mark(f.email.closest('.g-field'), !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) && ok;
    const type = checked('investorType')[0];
    ok = mark(q1, !type || (type === 'other' && !f.other.value.trim())) && ok;
    ok = mark(q2, !checked('stage').length) && ok;
    const pri = checked('priorities');
    ok = mark(q3, pri.length < 1 || pri.length > 2) && ok;
    const consentRow = document.getElementById('gConsentRow');
    consentRow.classList.toggle('g-consent-invalid', !f.marketing.checked);
    ok = f.marketing.checked && ok;
    if (!ok) {
      const first = form.querySelector('.g-invalid');
      if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    return ok;
  }

  function showError(msg) {
    f.error.textContent = msg || '';
    f.error.hidden = !msg;
  }

  form.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (busy) return;
    showError('');
    if (!validate()) return;
    busy = true;
    f.submit.disabled = true;

    const body = Object.assign({
      firstName: f.first.value.trim(),
      lastName: f.last.value.trim(),
      email: f.email.value.trim(),
      phone: f.phone.value.trim(),
      investorType: checked('investorType')[0],
      investorTypeOther: f.other.hidden ? '' : f.other.value.trim(),
      stage: checked('stage')[0],
      priorities: checked('priorities'),
      marketing: f.marketing.checked,
      whatsapp: !!f.phone.value.trim() && f.whatsapp.checked,
      company: form.querySelector('.g-hp').value,
    }, attribution());

    try {
      const res = await fetch('/api/guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');

      document.getElementById('gDoneEmail').textContent = body.email;
      // The guide is delivered by email. The on-page link is only shown as a
      // fallback when the server says the email could not be sent.
      const link = document.getElementById('gDownload');
      if (data.guideUrl) {
        link.href = data.guideUrl;
        link.hidden = false;
      } else {
        link.hidden = true;
      }
      form.hidden = true;
      done.hidden = false;
      modal.querySelector('.guide-modal__panel').scrollTop = 0;
    } catch (err) {
      showError(err.message || 'Something went wrong. Please try again.');
    } finally {
      busy = false;
      f.submit.disabled = false;
    }
  });
})();

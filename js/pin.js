(function () {
  const form = document.getElementById('pinForm');
  const done = document.getElementById('pinDone');
  if (!form || !done) return;

  const f = {
    name: document.getElementById('pinName'),
    email: document.getElementById('pinEmail'),
    phone: document.getElementById('pinPhone'),
    marketing: document.getElementById('pinMarketing'),
    submit: document.getElementById('pinSubmit'),
    error: document.getElementById('pinError'),
  };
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

  f.marketing.addEventListener('change', function () {
    if (f.marketing.checked) document.getElementById('pinConsentRow').classList.remove('g-consent-invalid');
  });

  function mark(el, bad) {
    el.classList.toggle('g-invalid', !!bad);
    return !bad;
  }

  function validate() {
    let ok = true;
    ok = mark(f.name.closest('.g-field'), !f.name.value.trim()) && ok;
    ok = mark(f.email.closest('.g-field'), !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) && ok;
    ok = mark(f.phone.closest('.g-field'), !f.phone.value.trim()) && ok;
    const consentRow = document.getElementById('pinConsentRow');
    consentRow.classList.toggle('g-consent-invalid', !f.marketing.checked);
    ok = f.marketing.checked && ok;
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
      variant: 'pin',
      name: f.name.value.trim(),
      email: f.email.value.trim(),
      phone: f.phone.value.trim(),
      marketing: f.marketing.checked,
      company: (form.querySelector('.g-hp') || {}).value || '',
    }, attribution());

    try {
      const res = await fetch('/api/guide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(function () { return {}; });
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
      document.getElementById('pinDoneEmail').textContent = body.email;
      const link = document.getElementById('pinDownload');
      if (data.guideUrl) {
        link.href = data.guideUrl;
        link.hidden = false;
      } else {
        link.hidden = true;
      }
      form.hidden = true;
      done.hidden = false;
    } catch (err) {
      showError(err.message || 'Something went wrong. Please try again.');
    } finally {
      busy = false;
      f.submit.disabled = false;
    }
  });
})();

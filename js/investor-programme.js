(function () {
  const modal = document.getElementById('bookModal');
  const detailsStep = document.getElementById('stepDetails');
  const paymentStep = document.getElementById('stepPayment');
  const toPaymentBtn = document.getElementById('toPayment');
  const payBtn = document.getElementById('payBtn');
  const editLink = document.getElementById('editDetails');
  const errorBox = document.getElementById('payError');
  if (!modal || !detailsStep || typeof Stripe === 'undefined') return;

  const f = {
    firstName: document.getElementById('firstName'),
    lastName: document.getElementById('lastName'),
    email: document.getElementById('email'),
    phone: document.getElementById('phone'),
    consent: document.getElementById('consent'),
  };

  let stripe, elements, paymentElement, mounted = false, busy = false;
  let lastFocus = null;

  function showError(msg) {
    errorBox.textContent = msg || '';
    errorBox.hidden = !msg;
  }

  function setInvalid(el, bad) {
    el.closest('.field').classList.toggle('invalid', !!bad);
  }

  function validEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  }

  function validateDetails() {
    let ok = true;
    const first = !f.firstName.value.trim();
    setInvalid(f.firstName, first);
    if (first) ok = false;
    const mail = !validEmail(f.email.value.trim());
    setInvalid(f.email, mail);
    if (mail) ok = false;
    const tel = !f.phone.value.trim();
    setInvalid(f.phone, tel);
    if (tel) ok = false;
    return ok;
  }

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
      const attr = Object.assign({}, fromUrl, {
        referrer: document.referrer || '',
        landing_page: location.pathname,
      });
      try { localStorage.setItem(ATTR_KEY, JSON.stringify(attr)); } catch (e) {}
    }
  })();

  function getAttribution() {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(ATTR_KEY)) || {}; } catch (e) {}
    const params = new URLSearchParams(location.search);
    const live = {};
    UTM_KEYS.forEach(function (k) {
      const v = params.get(k);
      if (v) live[k] = v;
    });
    return Object.assign({
      referrer: document.referrer || '',
      landing_page: location.pathname,
    }, stored, live);
  }

  async function ensureStripe() {
    if (stripe) return true;
    const cfg = await fetch('/api/config').then(function (r) { return r.json(); }).catch(function () { return null; });
    if (!cfg || !cfg.publishableKey) {
      showError('Payment is temporarily unavailable. Please email support@tiin.co.uk.');
      return false;
    }
    stripe = Stripe(cfg.publishableKey);
    // TODO(checkout): amount stays the existing £250 deposit (25000 pence).
    // Do not apply voucher codes or a balance charge here.
    elements = stripe.elements({
      mode: 'payment',
      amount: 25000,
      currency: 'gbp',
      appearance: {
        theme: 'flat',
        variables: {
          colorPrimary: '#101A5A',
          colorText: '#07073A',
          colorBackground: '#ffffff',
          colorDanger: '#b3261e',
          fontFamily: "Avalon, Poppins, system-ui, sans-serif",
          borderRadius: '10px',
          fontSizeBase: '16px',
          spacingUnit: '4px',
        },
      },
    });
    paymentElement = elements.create('payment', {
      fields: { billingDetails: { name: 'never', email: 'never', phone: 'never' } },
    });
    return true;
  }

  function openModal() {
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    showError('');
    detailsStep.hidden = false;
    paymentStep.hidden = true;
    f.firstName.focus();
  }

  function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = '';
    showError('');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  document.querySelectorAll('.js-book').forEach(function (btn) {
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      openModal();
    });
  });

  modal.querySelectorAll('[data-close-book]').forEach(function (el) {
    el.addEventListener('click', closeModal);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !modal.hidden) closeModal();
  });

  toPaymentBtn.addEventListener('click', async function () {
    showError('');
    if (!validateDetails()) return;
    toPaymentBtn.disabled = true;
    const ready = await ensureStripe();
    if (!ready) { toPaymentBtn.disabled = false; return; }
    document.getElementById('whoName').textContent = (f.firstName.value + ' ' + f.lastName.value).trim();
    document.getElementById('whoEmail').textContent = f.email.value.trim();
    // Show the payment step before mounting Stripe. Elements collapses to 0
    // height if mounted inside a hidden container.
    detailsStep.hidden = true;
    paymentStep.hidden = false;
    if (!mounted) {
      paymentElement.mount('#payment-element');
      mounted = true;
    }
    toPaymentBtn.disabled = false;
  });

  editLink.addEventListener('click', function (e) {
    e.preventDefault();
    paymentStep.hidden = true;
    detailsStep.hidden = false;
    showError('');
  });

  payBtn.addEventListener('click', async function () {
    if (busy) return;
    busy = true;
    payBtn.disabled = true;
    showError('');
    try {
      const submit = await elements.submit();
      if (submit.error) {
        showError(submit.error.message || 'Please check your card details.');
        throw submit.error;
      }
      const body = Object.assign({
        firstName: f.firstName.value.trim(),
        lastName: f.lastName.value.trim(),
        email: f.email.value.trim(),
        phone: f.phone.value.trim(),
        consent: !!(f.consent && f.consent.checked),
      }, getAttribution());
      const res = await fetch('/api/create-programme-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.clientSecret) {
        showError(data.error || 'Could not start the payment. Please try again.');
        throw new Error('intent');
      }
      const result = await stripe.confirmPayment({
        elements,
        clientSecret: data.clientSecret,
        confirmParams: {
          return_url: location.origin + '/boardroom-success',
          payment_method_data: {
            billing_details: {
              name: (body.firstName + ' ' + body.lastName).trim(),
              email: body.email,
              phone: body.phone,
            },
          },
        },
        redirect: 'if_required',
      });
      if (result.error) {
        showError(result.error.message || 'Your payment could not be completed.');
        throw result.error;
      }
      window.location.assign('/boardroom-success');
    } catch (e) {
      console.error('[boardroom pay]', e);
      busy = false;
      payBtn.disabled = false;
    }
  });
})();

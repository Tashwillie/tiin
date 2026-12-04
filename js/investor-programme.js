(function () {
  const modal = document.getElementById('bookModal');
  const detailsStep = document.getElementById('stepDetails');
  const paymentStep = document.getElementById('stepPayment');
  const toPaymentBtn = document.getElementById('toPayment');
  const payBtn = document.getElementById('payBtn');
  const editLink = document.getElementById('editDetails');
  const errorBox = document.getElementById('payError');
  const voucherInput = document.getElementById('voucherCode');
  const applyVoucherBtn = document.getElementById('applyVoucher');
  const voucherOk = document.getElementById('voucherOk');
  if (!modal || !detailsStep || typeof Stripe === 'undefined') return;

  const f = {
    firstName: document.getElementById('firstName'),
    lastName: document.getElementById('lastName'),
    email: document.getElementById('email'),
    phone: document.getElementById('phone'),
    consent: document.getElementById('consent'),
  };

  let stripe;
  let elements;
  let paymentElement = null;
  let busy = false;
  let lastFocus = null;
  let quote = null;
  let checkout = null;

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

  function renderQuote(data) {
    quote = data;
    const price = document.getElementById('sumPrice');
    const gross = document.getElementById('sumGross');
    const deposit = document.getElementById('sumDeposit');
    const balance = document.getElementById('sumBalance');
    if (price) price.textContent = data.priceLabel;
    if (gross) gross.textContent = data.includingVat;
    if (deposit) deposit.textContent = data.payNow;
    if (balance) balance.textContent = data.balanceLabel;
    const sub = document.getElementById('bookModalSub');
    if (sub) {
      sub.textContent = 'Pay a ' + data.payNow + ' deposit (including VAT) today. The balance of ' + data.balanceLabel + ' is collected automatically 14 days later.';
    }
    if (payBtn) {
      payBtn.textContent = data.deposit > 0 ? 'Pay ' + data.payNow + ' deposit' : 'Save your card';
    }
  }

  async function applyVoucher() {
    showError('');
    setInvalid(voucherInput, false);
    voucherOk.hidden = true;
    applyVoucherBtn.disabled = true;
    try {
      const res = await fetch('/api/boardroom-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voucherCode: voucherInput.value.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setInvalid(voucherInput, true);
        document.getElementById('voucherErr').textContent = data.error || 'That code is not valid.';
        return;
      }
      renderQuote(data);
      if (data.promoCode) {
        voucherOk.hidden = false;
        voucherOk.textContent = 'Code ' + data.promoCode + ' applied.';
      }
    } catch (err) {
      showError('Could not check that code. Please try again.');
    } finally {
      applyVoucherBtn.disabled = false;
    }
  }

  const appearance = {
    theme: 'flat',
    variables: {
      colorPrimary: '#101A5A',
      colorText: '#07073A',
      colorBackground: '#ffffff',
      colorDanger: '#b3261e',
      fontFamily: 'Avalon, Poppins, system-ui, sans-serif',
      borderRadius: '10px',
      fontSizeBase: '16px',
      spacingUnit: '4px',
    },
  };

  async function ensureStripe() {
    if (stripe) return true;
    const cfg = await fetch('/api/config').then(function (r) { return r.json(); }).catch(function () { return null; });
    if (!cfg || !cfg.publishableKey) {
      showError('Payment is temporarily unavailable. Please email support@tiin.co.uk.');
      return false;
    }
    stripe = Stripe(cfg.publishableKey);
    return true;
  }

  function mountElements(mode, amount) {
    if (paymentElement) {
      paymentElement.unmount();
      paymentElement = null;
    }
    const options = mode === 'setup'
      ? { mode: 'setup', currency: 'gbp', appearance: appearance }
      : { mode: 'payment', amount: amount, currency: 'gbp', appearance: appearance };
    elements = stripe.elements(options);
    paymentElement = elements.create('payment', {
      fields: { billingDetails: { name: 'never', email: 'never', phone: 'never' } },
    });
    paymentElement.mount('#payment-element');
  }

  function openModal() {
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    showError('');
    detailsStep.hidden = false;
    paymentStep.hidden = true;
    checkout = null;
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

  if (applyVoucherBtn) applyVoucherBtn.addEventListener('click', applyVoucher);

  toPaymentBtn.addEventListener('click', async function () {
    showError('');
    if (!validateDetails()) return;
    toPaymentBtn.disabled = true;
    try {
      const ready = await ensureStripe();
      if (!ready) return;
      const body = Object.assign({
        firstName: f.firstName.value.trim(),
        lastName: f.lastName.value.trim(),
        email: f.email.value.trim(),
        phone: f.phone.value.trim(),
        consent: !!(f.consent && f.consent.checked),
        voucherCode: voucherInput.value.trim(),
      }, getAttribution());
      const res = await fetch('/api/create-boardroom-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        showError(data.error || 'Could not start the payment. Please try again.');
        return;
      }
      if (data.free) {
        window.location.assign('/boardroom-success');
        return;
      }
      checkout = data;
      renderQuote({
        priceLabel: data.priceLabel,
        includingVat: data.includingVat,
        payNow: data.payNow,
        balanceLabel: data.balanceLabel,
        deposit: data.deposit,
        promoCode: data.promoCode,
      });
      document.getElementById('whoName').textContent = (body.firstName + ' ' + body.lastName).trim();
      document.getElementById('whoEmail').textContent = body.email;
      detailsStep.hidden = true;
      paymentStep.hidden = false;
      mountElements(data.mode === 'setup' ? 'setup' : 'payment', data.deposit);
    } catch (err) {
      showError('Could not start the payment. Please try again.');
    } finally {
      toPaymentBtn.disabled = false;
    }
  });

  editLink.addEventListener('click', function (e) {
    e.preventDefault();
    paymentStep.hidden = true;
    detailsStep.hidden = false;
    checkout = null;
    showError('');
  });

  payBtn.addEventListener('click', async function () {
    if (busy || !checkout) return;
    busy = true;
    payBtn.disabled = true;
    showError('');
    try {
      const submit = await elements.submit();
      if (submit.error) {
        showError(submit.error.message || 'Please check your card details.');
        throw submit.error;
      }
      const billing = {
        name: (f.firstName.value.trim() + ' ' + f.lastName.value.trim()).trim(),
        email: f.email.value.trim(),
        phone: f.phone.value.trim(),
      };
      const confirm = checkout.mode === 'setup' ? stripe.confirmSetup : stripe.confirmPayment;
      const result = await confirm({
        elements: elements,
        clientSecret: checkout.clientSecret,
        confirmParams: {
          return_url: location.origin + '/boardroom-success',
          payment_method_data: { billing_details: billing },
        },
        redirect: 'if_required',
      });
      if (result.error) {
        showError(result.error.message || 'Your payment could not be completed.');
        throw result.error;
      }
      window.location.assign('/boardroom-success');
    } catch (err) {
      console.error('[boardroom pay]', err);
      busy = false;
      payBtn.disabled = false;
    }
  });
})();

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
  let appliedCode = '';

  const voucher = {
    input: document.getElementById('voucherCode'),
    apply: document.getElementById('applyVoucher'),
    msg: document.getElementById('voucherMsg'),
    net: document.getElementById('sumNet'),
    gross: document.getElementById('sumGross'),
    balance: document.getElementById('sumBalance'),
  };

  function money(pence) {
    const pounds = pence / 100;
    return '£' + pounds.toLocaleString('en-GB', {
      minimumFractionDigits: pence % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    });
  }

  function showPrice(p) {
    voucher.net.textContent = money(p.net) + ' + VAT';
    voucher.gross.textContent = money(p.gross);
    voucher.balance.textContent = money(p.balance);
  }

  function setVoucherMsg(text, kind) {
    voucher.msg.textContent = text || '';
    voucher.msg.hidden = !text;
    voucher.msg.classList.toggle('ok', kind === 'ok');
    voucher.msg.classList.toggle('bad', kind === 'bad');
  }

  const STANDARD_PRICE = { net: 300000, gross: 360000, balance: 335000 };

  async function applyVoucher() {
    const code = voucher.input.value.trim();
    if (!code) {
      appliedCode = '';
      showPrice(STANDARD_PRICE);
      setVoucherMsg('Enter a voucher code.', 'bad');
      return;
    }
    voucher.apply.disabled = true;
    setVoucherMsg('Checking…');
    try {
      const res = await fetch('/api/boardroom-voucher', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        appliedCode = '';
        showPrice(STANDARD_PRICE);
        setVoucherMsg(data.error || 'That voucher code is not valid.', 'bad');
        return;
      }
      appliedCode = data.code;
      voucher.input.value = data.code;
      showPrice(data);
      setVoucherMsg(data.code + ' applied. Your price is now ' + money(data.net) + ' + VAT.', 'ok');
    } catch (e) {
      setVoucherMsg('Could not check that code. Please try again.', 'bad');
    } finally {
      voucher.apply.disabled = false;
    }
  }

  if (voucher.input && voucher.apply) {
    voucher.apply.addEventListener('click', applyVoucher);
    voucher.input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyVoucher(); }
    });
    voucher.input.addEventListener('input', function () {
      if (appliedCode && voucher.input.value.trim().toUpperCase() !== appliedCode) {
        appliedCode = '';
        showPrice(STANDARD_PRICE);
        setVoucherMsg('');
      }
    });
  }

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
    elements = stripe.elements({
      mode: 'payment',
      amount: 25000,
      currency: 'gbp',
      appearance: {
        theme: 'flat',
        variables: {
          colorPrimary: '#101A5A',
          colorText: '#101A5A',
          colorBackground: '#ffffff',
          colorDanger: '#b3261e',
          fontFamily: 'Inter, system-ui, sans-serif',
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
    if (voucher.input && voucher.input.value.trim() && !appliedCode) {
      await applyVoucher();
      if (!appliedCode) return;
    }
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
        promoCode: appliedCode,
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

  const topnav = document.getElementById('topnav');
  if (topnav) {
    window.addEventListener('scroll', function () {
      topnav.classList.toggle('scrolled', window.scrollY > 20);
    }, { passive: true });
  }
})();

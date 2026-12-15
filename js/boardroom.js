(function () {
  const modal = document.getElementById('bookModal');
  const detailsStep = document.getElementById('stepDetails');
  const paymentStep = document.getElementById('stepPayment');
  const toPaymentBtn = document.getElementById('toPayment');
  const payBtn = document.getElementById('payBtn');
  const editLink = document.getElementById('editDetails');
  const errorBox = document.getElementById('payError');
  if (!modal || !detailsStep) return;

  const BOARDROOM_EVENT = 'boardroom-2027-02-13';

  function fromPinPage() {
    const path = (location.pathname || '/').replace(/\/+$/, '') || '/';
    return path === '/pin' || document.documentElement.getAttribute('data-source') === 'pin';
  }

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
  let currentGross = 360000;
  let soldOut = false;

  const voucher = {
    input: document.getElementById('voucherCode'),
    apply: document.getElementById('applyVoucher'),
    msg: document.getElementById('voucherMsg'),
    net: document.getElementById('sumNet'),
    gross: document.getElementById('sumGross'),
  };

  function money(pence) {
    const pounds = pence / 100;
    return '£' + pounds.toLocaleString('en-GB', {
      minimumFractionDigits: pence % 100 ? 2 : 0,
      maximumFractionDigits: 2,
    });
  }

  function normaliseCode(value) {
    return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
  }

  function showPrice(p) {
    currentGross = p.gross;
    if (voucher.net) voucher.net.textContent = money(p.net) + ' + VAT';
    if (voucher.gross) voucher.gross.textContent = money(p.gross);
    if (payBtn) payBtn.textContent = 'Pay ' + money(p.gross);
  }

  function setVoucherMsg(text, kind) {
    if (!voucher.msg) return;
    voucher.msg.textContent = text || '';
    voucher.msg.hidden = !text;
    voucher.msg.classList.toggle('ok', kind === 'ok');
    voucher.msg.classList.toggle('bad', kind === 'bad');
  }

  const STANDARD_PRICE = { net: 300000, gross: 360000 };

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
        body: JSON.stringify({ code: code, event: BOARDROOM_EVENT }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        appliedCode = '';
        showPrice(STANDARD_PRICE);
        setVoucherMsg(data.error || 'That voucher code is not valid.', 'bad');
        return;
      }
      appliedCode = normaliseCode(code);
      showPrice(data);
      setVoucherMsg('Voucher applied. Your price is now ' + money(data.net) + ' + VAT (' + money(data.gross) + ' including VAT).', 'ok');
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
      if (appliedCode && normaliseCode(voucher.input.value) !== appliedCode) {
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
    if (typeof Stripe === 'undefined') {
      showError('Payment is temporarily unavailable. Please email support@tiin.co.uk.');
      return false;
    }
    if (!stripe) {
      const cfg = await fetch('/api/config').then(function (r) { return r.json(); }).catch(function () { return null; });
      if (!cfg || !cfg.publishableKey) {
        showError('Payment is temporarily unavailable. Please email support@tiin.co.uk.');
        return false;
      }
      stripe = Stripe(cfg.publishableKey);
    }
    if (!elements) {
      elements = stripe.elements({
        mode: 'payment',
        amount: currentGross,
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
    } else {
      elements.update({ amount: currentGross });
    }
    return true;
  }

  function renderSeats(booked, capacity) {
    const bar = document.getElementById('seatBar');
    if (!bar) return;
    bar.innerHTML = '';
    const taken = Math.max(0, Math.min(capacity, booked));
    for (let i = 0; i < capacity; i += 1) {
      const seat = document.createElement('i');
      if (i < taken) seat.className = 'booked';
      bar.appendChild(seat);
    }
    bar.setAttribute('aria-label', taken + ' of ' + capacity + ' places taken');
  }

  function setBookButtons(text, disabled) {
    document.querySelectorAll('.js-book').forEach(function (btn) {
      btn.textContent = text;
      btn.classList.toggle('is-sold', !!disabled);
      if (disabled) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });
    // The header guide link is not a booking control, but it still greys
    // to Sold out with the other header booking button it replaced.
    document.querySelectorAll('[data-nav-guide]').forEach(function (btn) {
      btn.textContent = disabled ? 'Sold out' : 'Download free guide';
      btn.classList.toggle('is-sold', !!disabled);
      if (disabled) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });
  }

  function applyAvailability(data) {
    soldOut = !!data.soldOut;
    const capacity = data.capacity || 8;
    const strip = document.getElementById('placesStrip');
    const line = document.getElementById('placesLine');
    const live = document.getElementById('placesCard');
    const banner = document.getElementById('soldBanner');
    const price = document.getElementById('eventPrice');
    const label = data.placesLabel || (soldOut
      ? 'Sold out'
      : 'Only ' + data.placesLeft + ' of ' + capacity + ' places left');
    if (strip) {
      strip.textContent = label;
      strip.classList.toggle('places-live', !soldOut);
    }
    if (soldOut) {
      if (line) line.hidden = true;
      if (price) price.hidden = true;
      if (banner) banner.hidden = false;
      renderSeats(capacity, capacity);
      setBookButtons('Sold out', true);
      return;
    }
    if (live) live.textContent = label;
    if (line) line.hidden = false;
    if (price) price.hidden = false;
    if (banner) banner.hidden = true;
    renderSeats(typeof data.booked === 'number' ? data.booked : capacity - data.placesLeft, capacity);
    setBookButtons('Book your place', false);
  }

  async function refreshPlaces() {
    const params = new URLSearchParams(location.search);
    if (params.get('soldout') === '1') {
      applyAvailability({ capacity: 8, placesLeft: 0, booked: 8, soldOut: true, placesLabel: 'Sold out' });
      return;
    }
    try {
      const res = await fetch('/api/boardroom-availability');
      const data = await res.json();
      if (!res.ok || data.error) return;
      applyAvailability(data);
    } catch (e) {}
  }

  function openModal() {
    if (soldOut) return;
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
      if (soldOut || btn.classList.contains('is-sold')) return;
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
    if (soldOut) return;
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
    if (busy || soldOut) return;
    busy = true;
    payBtn.disabled = true;
    showError('');
    try {
      if (elements) elements.update({ amount: currentGross });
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
      }, getAttribution(), fromPinPage() ? { source: 'pin' } : {});
      const res = await fetch('/api/create-programme-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.clientSecret) {
        showError(data.error || 'Could not start the payment. Please try again.');
        if (res.status === 409) refreshPlaces();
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

  const waitModal = document.getElementById('waitModal');
  const waitForm = document.getElementById('waitForm');
  if (waitModal && waitForm) {
    const w = {
      name: document.getElementById('waitName'),
      email: document.getElementById('waitEmail'),
      phone: document.getElementById('waitPhone'),
      marketing: document.getElementById('waitMarketing'),
      submit: document.getElementById('waitSubmit'),
      error: document.getElementById('waitError'),
      done: document.getElementById('waitDone'),
    };
    let waitFocus = null;
    let waitBusy = false;

    function openWait(e) {
      if (e) e.preventDefault();
      waitFocus = document.activeElement;
      waitModal.hidden = false;
      document.body.style.overflow = 'hidden';
      if (w.done.hidden) w.name.focus();
    }

    function closeWait() {
      waitModal.hidden = true;
      document.body.style.overflow = '';
      if (waitFocus && waitFocus.focus) waitFocus.focus();
    }

    document.querySelectorAll('.js-wait').forEach(function (el) {
      el.addEventListener('click', openWait);
    });
    waitModal.querySelectorAll('[data-close-wait]').forEach(function (el) {
      el.addEventListener('click', closeWait);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !waitModal.hidden) closeWait();
    });

    function markWait(el, bad) {
      el.closest('.field').classList.toggle('invalid', !!bad);
      return !bad;
    }

    waitForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (waitBusy) return;
      w.error.hidden = true;
      let ok = true;
      ok = markWait(w.name, !w.name.value.trim()) && ok;
      ok = markWait(w.email, !validEmail(w.email.value.trim())) && ok;
      ok = markWait(w.phone, !w.phone.value.trim()) && ok;
      const consentRow = document.getElementById('waitConsentRow');
      if (consentRow) consentRow.classList.toggle('invalid', !w.marketing.checked);
      if (!w.marketing.checked) ok = false;
      if (!ok) return;
      waitBusy = true;
      w.submit.disabled = true;
      const body = Object.assign({
        name: w.name.value.trim(),
        email: w.email.value.trim(),
        phone: w.phone.value.trim(),
        marketing: true,
        company: (waitForm.querySelector('.hp') || {}).value || '',
      }, getAttribution(), fromPinPage() ? { source: 'pin' } : {});
      try {
        const res = await fetch('/api/waiting-list', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
        document.getElementById('waitDoneEmail').textContent = body.email;
        waitForm.hidden = true;
        w.done.hidden = false;
      } catch (err) {
        w.error.textContent = err.message || 'Something went wrong. Please try again.';
        w.error.hidden = false;
      } finally {
        waitBusy = false;
        w.submit.disabled = false;
      }
    });
  }

  const topnav = document.getElementById('topnav');
  if (topnav) {
    window.addEventListener('scroll', function () {
      topnav.classList.toggle('scrolled', window.scrollY > 20);
    }, { passive: true });
  }

  refreshPlaces();
})();

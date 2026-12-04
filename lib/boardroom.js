// 2-Day Foundations Boardroom pricing and Stripe checkout.
// Amounts are always computed here. Callers must not pass a price.

const GROSS_PENCE = 360000; // £3,000 + VAT at 20% = £3,600 including VAT
const DEPOSIT_PENCE = 25000; // £250 including VAT
const BALANCE_DELAY_MS = 14 * 24 * 60 * 60 * 1000;
const PRODUCT_DEPOSIT = 'boardroom-deposit';
const PRODUCT_BALANCE = 'boardroom-balance';
const PRODUCT_SETUP = 'boardroom-setup';

function formatPounds(pence) {
  const value = Number(pence) || 0;
  const pounds = value / 100;
  const hasPence = value % 100 !== 0;
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'GBP',
    minimumFractionDigits: hasPence ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(pounds);
}

function netFromGross(grossPence) {
  return Math.round(Number(grossPence) / 1.2);
}

function priceBoardroom(discountPence) {
  const discount = Math.max(0, Math.min(GROSS_PENCE, Math.round(Number(discountPence) || 0)));
  const payable = GROSS_PENCE - discount;
  const deposit = Math.min(DEPOSIT_PENCE, payable);
  const balance = payable - deposit;
  const net = netFromGross(payable);
  return {
    gross: GROSS_PENCE,
    net,
    discount,
    payable,
    deposit,
    balance,
    currency: 'gbp',
    fullNet: 300000,
    fullGross: GROSS_PENCE,
    standardDeposit: DEPOSIT_PENCE,
  };
}

function quoteView(price, promoCode) {
  const full = price.payable === GROSS_PENCE;
  return {
    gross: price.gross,
    net: price.net,
    discount: price.discount,
    payable: price.payable,
    deposit: price.deposit,
    balance: price.balance,
    currency: 'gbp',
    promoCode: promoCode || '',
    priceLabel: full ? '£3,000 + VAT' : `${formatPounds(price.net)} + VAT`,
    includingVat: `${formatPounds(price.payable)} including VAT`,
    payNow: formatPounds(price.deposit),
    balanceLabel: formatPounds(price.balance),
  };
}

function discountFromCoupon(coupon) {
  if (!coupon || coupon.valid === false) {
    return { error: 'That code is not valid.' };
  }
  if (coupon.amount_off != null) {
    const currency = String(coupon.currency || 'gbp').toLowerCase();
    if (currency !== 'gbp') return { error: 'That code is not valid.' };
    return { discount: Number(coupon.amount_off) || 0 };
  }
  if (coupon.percent_off != null) {
    const percent = Number(coupon.percent_off);
    if (!Number.isFinite(percent) || percent <= 0) return { error: 'That code is not valid.' };
    return { discount: Math.round(GROSS_PENCE * percent / 100) };
  }
  return { error: 'That code is not valid.' };
}

function couponFromPromo(promo) {
  if (!promo || promo.active === false) return null;
  if (promo.coupon && typeof promo.coupon === 'object') return promo.coupon;
  const nested = promo.promotion && promo.promotion.coupon;
  if (nested && typeof nested === 'object') return nested;
  return null;
}

function normaliseCode(value) {
  return String(value || '').trim();
}

async function listPromotions(stripe, candidate) {
  const params = { code: candidate, active: true, limit: 1 };
  try {
    return await stripe.promotionCodes.list(Object.assign({}, params, {
      expand: ['data.promotion.coupon', 'data.coupon'],
    }));
  } catch (err) {
    return stripe.promotionCodes.list(Object.assign({}, params, {
      expand: ['data.promotion.coupon'],
    }));
  }
}

async function findPromotion(stripe, code) {
  const entered = normaliseCode(code);
  if (!entered) return null;
  const attempts = [entered];
  const upper = entered.toUpperCase();
  if (upper !== entered) attempts.push(upper);
  for (const candidate of attempts) {
    const list = await listPromotions(stripe, candidate);
    const promo = list && list.data && list.data[0];
    if (promo && promo.active !== false) return promo;
  }
  return null;
}

async function resolveCoupon(stripe, promo) {
  const expanded = couponFromPromo(promo);
  if (expanded) return expanded;
  const id = (promo.promotion && typeof promo.promotion.coupon === 'string' && promo.promotion.coupon)
    || (typeof promo.coupon === 'string' && promo.coupon)
    || '';
  if (!id || !stripe.coupons) return null;
  return stripe.coupons.retrieve(id);
}

async function quoteForCode(stripe, code) {
  const entered = normaliseCode(code);
  if (!entered) {
    const price = priceBoardroom(0);
    return { price, view: quoteView(price, ''), promo: null };
  }
  const promo = await findPromotion(stripe, entered);
  const coupon = promo ? await resolveCoupon(stripe, promo) : null;
  if (!promo || !coupon) return { error: 'That code is not valid.' };
  const discounted = discountFromCoupon(coupon);
  if (discounted.error) return discounted;
  const price = priceBoardroom(discounted.discount);
  return { price, view: quoteView(price, promo.code || entered), promo };
}

function buyerMetadata(buyer, price, promoCode) {
  return {
    product: PRODUCT_DEPOSIT,
    firstName: buyer.firstName || '',
    lastName: buyer.lastName || '',
    email: buyer.email || '',
    phone: buyer.phone || '',
    consent: buyer.consent ? 'true' : 'false',
    utm_source: buyer.utm_source || '',
    utm_medium: buyer.utm_medium || '',
    utm_campaign: buyer.utm_campaign || '',
    utm_term: buyer.utm_term || '',
    utm_content: buyer.utm_content || '',
    referrer: buyer.referrer || '',
    landing_page: buyer.landing_page || '/investor-programme',
    grossAmount: String(price.gross),
    payableAmount: String(price.payable),
    depositAmount: String(price.deposit),
    balanceAmount: String(price.balance),
    discountAmount: String(price.discount),
    promoCode: promoCode || '',
    balanceStatus: price.balance > 0 ? 'awaiting_deposit' : 'none',
  };
}

function boardroomCheckoutAllowed(secretKey) {
  const key = secretKey == null ? (process.env.STRIPE_SECRET_KEY || '') : String(secretKey);
  if (key.startsWith('sk_test_')) return true;
  if (key.startsWith('sk_live_') && process.env.BOARDROOM_LIVE_ENABLED === 'true') return true;
  return false;
}

async function createCustomer(stripe, buyer) {
  return stripe.customers.create({
    email: buyer.email,
    name: [buyer.firstName, buyer.lastName].filter(Boolean).join(' ').trim(),
    phone: buyer.phone || undefined,
    metadata: {
      product: 'boardroom',
      firstName: buyer.firstName || '',
      lastName: buyer.lastName || '',
    },
  });
}

async function createBoardroomCheckout(stripe, buyer, code) {
  const quoted = await quoteForCode(stripe, code);
  if (quoted.error) return { error: quoted.error, status: 400 };
  const { price, view } = quoted;
  const promoCode = view.promoCode || '';
  const customer = await createCustomer(stripe, buyer);
  const metadata = buyerMetadata(buyer, price, promoCode);

  if (price.deposit === 0 && price.balance === 0) {
    return { free: true, customerId: customer.id, view, metadata };
  }

  if (price.deposit === 0) {
    const setup = await stripe.setupIntents.create({
      customer: customer.id,
      usage: 'off_session',
      automatic_payment_methods: { enabled: true },
      description: '2-Day Foundations Boardroom, save card for balance',
      metadata: Object.assign({}, metadata, {
        product: PRODUCT_SETUP,
        balanceStatus: 'awaiting_card',
      }),
    });
    return {
      mode: 'setup',
      clientSecret: setup.client_secret,
      setupIntentId: setup.id,
      customerId: customer.id,
      view,
    };
  }

  const intent = await stripe.paymentIntents.create({
    amount: price.deposit,
    currency: 'gbp',
    customer: customer.id,
    receipt_email: buyer.email,
    setup_future_usage: 'off_session',
    automatic_payment_methods: { enabled: true },
    description: '2-Day Foundations Boardroom, deposit',
    metadata,
  });

  return {
    mode: 'payment',
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    customerId: customer.id,
    view,
  };
}

function dueDateFrom(paidAtMs) {
  return new Date(Number(paidAtMs) + BALANCE_DELAY_MS).toISOString();
}

function stripeRecordApi(stripe, record) {
  if (record && record.object === 'setup_intent') return stripe.setupIntents;
  return stripe.paymentIntents;
}

async function onBoardroomPaymentSucceeded(stripe, intent, paidAtMs) {
  const meta = intent.metadata || {};
  if (meta.product === PRODUCT_BALANCE) {
    if (!meta.depositIntentId) return { updated: false };
    const api = meta.depositObject === 'setup_intent' ? stripe.setupIntents : stripe.paymentIntents;
    await api.update(meta.depositIntentId, {
      metadata: {
        balanceStatus: 'paid',
        balanceIntentId: intent.id,
      },
    });
    return { updated: true, balanceStatus: 'paid' };
  }

  if (meta.product !== PRODUCT_DEPOSIT) return { updated: false };
  const balance = Number(meta.balanceAmount || 0);
  if (!balance) {
    if (meta.balanceStatus !== 'none') {
      await stripe.paymentIntents.update(intent.id, { metadata: { balanceStatus: 'none' } });
    }
    return { updated: true, balanceStatus: 'none' };
  }
  if (meta.balanceDueAt && meta.balanceStatus === 'pending') {
    return { updated: false, balanceStatus: 'pending', balanceDueAt: meta.balanceDueAt };
  }
  const balanceDueAt = meta.balanceDueAt || dueDateFrom(paidAtMs || Date.now());
  await stripe.paymentIntents.update(intent.id, {
    metadata: {
      balanceDueAt,
      balanceStatus: 'pending',
      paymentMethodId: intent.payment_method || meta.paymentMethodId || '',
      customerId: intent.customer || meta.customerId || '',
    },
  });
  return { updated: true, balanceStatus: 'pending', balanceDueAt };
}

async function onBoardroomSetupSucceeded(stripe, setupIntent, paidAtMs) {
  const meta = setupIntent.metadata || {};
  if (meta.product !== PRODUCT_SETUP) return { updated: false };
  const balance = Number(meta.balanceAmount || 0);
  if (!balance) return { updated: false };
  const balanceDueAt = meta.balanceDueAt || dueDateFrom(paidAtMs || Date.now());
  await stripe.setupIntents.update(setupIntent.id, {
    metadata: {
      balanceDueAt,
      balanceStatus: 'pending',
      paymentMethodId: setupIntent.payment_method || '',
      customerId: setupIntent.customer || '',
    },
  });
  return { updated: true, balanceStatus: 'pending', balanceDueAt };
}

function isDue(record, now) {
  const meta = record.metadata || {};
  if (meta.balanceStatus !== 'pending') return false;
  const balance = Number(meta.balanceAmount || 0);
  if (!balance) return false;
  const due = Date.parse(meta.balanceDueAt || '');
  if (!Number.isFinite(due)) return false;
  return due <= now.getTime();
}

function paymentMethodOf(record) {
  const meta = record.metadata || {};
  return record.payment_method || meta.paymentMethodId || '';
}

function customerOf(record) {
  const meta = record.metadata || {};
  return record.customer || meta.customerId || '';
}

async function createBalanceLink(stripe, record) {
  const meta = record.metadata || {};
  const amount = Number(meta.balanceAmount || 0);
  const site = process.env.SITE_URL || 'https://www.tiin.co.uk';
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer: customerOf(record),
    success_url: `${site}/boardroom-success?balance=paid`,
    cancel_url: `${site}/investor-programme`,
    metadata: {
      product: PRODUCT_BALANCE,
      depositIntentId: record.id,
      depositObject: record.object || 'payment_intent',
    },
    payment_intent_data: {
      description: '2-Day Foundations Boardroom, balance',
      metadata: {
        product: PRODUCT_BALANCE,
        depositIntentId: record.id,
        depositObject: record.object || 'payment_intent',
        email: meta.email || '',
        firstName: meta.firstName || '',
        lastName: meta.lastName || '',
        phone: meta.phone || '',
        balanceAmount: String(amount),
      },
    },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'gbp',
        unit_amount: amount,
        product_data: {
          name: '2-Day Foundations Boardroom, balance',
        },
      },
    }],
  });
  return session.url;
}

async function notifyBalanceFailure(record, url, sendEmail) {
  const meta = record.metadata || {};
  const amount = formatPounds(meta.balanceAmount);
  const name = meta.firstName || 'there';
  const text = [
    `Hello ${name},`,
    '',
    `We could not collect the remaining ${amount} for your 2-Day Foundations Boardroom place from the card you used for the deposit.`,
    '',
    `Please pay the balance here: ${url}`,
    '',
    'Thrive Impact Investors Network',
    'support@tiin.co.uk',
  ].join('\n');
  if (!meta.email || !sendEmail) return { sent: false, reason: 'not_configured' };
  return sendEmail({
    to: meta.email,
    subject: 'Your Boardroom balance needs another payment step',
    text,
  });
}

async function chargeOne(stripe, record, deps) {
  const sendEmail = deps && deps.sendEmail;
  const meta = record.metadata || {};
  const amount = Number(meta.balanceAmount || 0);
  const customer = customerOf(record);
  const paymentMethod = paymentMethodOf(record);
  if (!amount || !customer || !paymentMethod) {
    return { ok: false, reason: 'missing_payment_method', id: record.id };
  }

  const api = stripeRecordApi(stripe, record);
  await api.update(record.id, { metadata: { balanceStatus: 'charging' } });

  try {
    const balanceIntent = await stripe.paymentIntents.create({
      amount,
      currency: 'gbp',
      customer,
      payment_method: paymentMethod,
      off_session: true,
      confirm: true,
      description: '2-Day Foundations Boardroom, balance',
      metadata: {
        product: PRODUCT_BALANCE,
        depositIntentId: record.id,
        depositObject: record.object || 'payment_intent',
        email: meta.email || '',
        firstName: meta.firstName || '',
        lastName: meta.lastName || '',
        phone: meta.phone || '',
        balanceAmount: String(amount),
        promoCode: meta.promoCode || '',
      },
    }, {
      idempotencyKey: `boardroom-balance-${record.id}`,
    });

    if (balanceIntent.status === 'succeeded') {
      await api.update(record.id, {
        metadata: { balanceStatus: 'paid', balanceIntentId: balanceIntent.id },
      });
      return { ok: true, status: 'paid', balanceIntentId: balanceIntent.id };
    }

    const url = await createBalanceLink(stripe, record);
    const email = await notifyBalanceFailure(record, url, sendEmail);
    await api.update(record.id, {
      metadata: {
        balanceStatus: email && email.sent ? 'link_sent' : 'link_ready',
        balancePaymentUrl: url || '',
      },
    });
    return { ok: false, status: balanceIntent.status, url, email };
  } catch (err) {
    const code = err.code || '';
    const needsLink = err.type === 'StripeCardError'
      || code === 'card_declined'
      || code === 'authentication_required';
    if (!needsLink) throw err;
    const url = await createBalanceLink(stripe, record);
    const email = await notifyBalanceFailure(record, url, sendEmail);
    await api.update(record.id, {
      metadata: {
        balanceStatus: email && email.sent ? 'link_sent' : 'link_ready',
        balancePaymentUrl: url || '',
        balanceError: String(err.message || code).slice(0, 400),
      },
    });
    return { ok: false, status: 'failed', code, url, email };
  }
}

async function searchPendingDeposits(stripe) {
  const found = [];
  let page;
  do {
    const res = await stripe.paymentIntents.search({
      query: "status:'succeeded' AND metadata['product']:'boardroom-deposit' AND metadata['balanceStatus']:'pending'",
      limit: 100,
      page,
    });
    found.push(...(res.data || []));
    page = res.next_page;
  } while (page);
  if (stripe.setupIntents && stripe.setupIntents.search) {
    let setupPage;
    do {
      const res = await stripe.setupIntents.search({
        query: "status:'succeeded' AND metadata['product']:'boardroom-setup' AND metadata['balanceStatus']:'pending'",
        limit: 100,
        page: setupPage,
      });
      found.push(...(res.data || []));
      setupPage = res.next_page;
    } while (setupPage);
  }
  return found;
}

async function chargeDueBalances(stripe, options) {
  const now = (options && options.now) || new Date();
  const records = (options && options.records) || await searchPendingDeposits(stripe);
  const due = records.filter((record) => isDue(record, now));
  const results = [];
  for (const record of due) {
    results.push(await chargeOne(stripe, record, options));
  }
  return { checked: records.length, due: due.length, results };
}

function cronAuthorised(req) {
  const secret = process.env.CRON_SECRET || '';
  if (!secret) return false;
  const header = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
  return header === `Bearer ${secret}`;
}

module.exports = {
  GROSS_PENCE,
  DEPOSIT_PENCE,
  BALANCE_DELAY_MS,
  PRODUCT_DEPOSIT,
  PRODUCT_BALANCE,
  PRODUCT_SETUP,
  formatPounds,
  priceBoardroom,
  quoteView,
  discountFromCoupon,
  couponFromPromo,
  quoteForCode,
  boardroomCheckoutAllowed,
  createBoardroomCheckout,
  dueDateFrom,
  onBoardroomPaymentSucceeded,
  onBoardroomSetupSucceeded,
  isDue,
  chargeOne,
  chargeDueBalances,
  cronAuthorised,
  createBalanceLink,
};

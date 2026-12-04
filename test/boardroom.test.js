const test = require('node:test');
const assert = require('node:assert/strict');
const Stripe = require('stripe');
const {
  priceBoardroom,
  discountFromCoupon,
  quoteView,
  boardroomCheckoutAllowed,
  createBoardroomCheckout,
  onBoardroomPaymentSucceeded,
  dueDateFrom,
  isDue,
  chargeOne,
  chargeDueBalances,
  cronAuthorised,
  DEPOSIT_PENCE,
  GROSS_PENCE,
} = require('../lib/boardroom');
const { guideMessage, sendEmail } = require('../lib/email');
const { deliverGuide } = require('../lib/guide');
const webhook = require('../api/webhook');

test('full price is £3,600 with a £250 deposit and £3,350 balance', () => {
  const price = priceBoardroom(0);
  assert.equal(price.payable, 360000);
  assert.equal(price.deposit, 25000);
  assert.equal(price.balance, 335000);
  assert.equal(price.net, 300000);
  const view = quoteView(price, '');
  assert.equal(view.priceLabel, '£3,000 + VAT');
  assert.equal(view.payNow, '£250');
  assert.equal(view.balanceLabel, '£3,350');
  assert.equal(view.includingVat, '£3,600 including VAT');
});

test('a voucher is taken off the balance first', () => {
  const fiveHundred = priceBoardroom(50000);
  assert.equal(fiveHundred.deposit, 25000);
  assert.equal(fiveHundred.balance, 285000);
  assert.equal(fiveHundred.payable, 310000);

  const example = priceBoardroom(120000);
  assert.equal(example.payable, 240000);
  assert.equal(example.deposit, 25000);
  assert.equal(example.balance, 215000);
});

test('a voucher larger than the balance reduces the deposit', () => {
  const price = priceBoardroom(340000);
  assert.equal(price.payable, 20000);
  assert.equal(price.deposit, 20000);
  assert.equal(price.balance, 0);
  const covered = priceBoardroom(GROSS_PENCE);
  assert.equal(covered.deposit, 0);
  assert.equal(covered.balance, 0);
});

test('percent and amount coupons are calculated on the server', () => {
  const percent = discountFromCoupon({ percent_off: 10, valid: true });
  assert.equal(percent.discount, 36000);
  const amount = discountFromCoupon({ amount_off: 50000, currency: 'gbp', valid: true });
  assert.equal(amount.discount, 50000);
  const wrongCurrency = discountFromCoupon({ amount_off: 50000, currency: 'usd', valid: true });
  assert.equal(wrongCurrency.error, 'That code is not valid.');
  const dead = discountFromCoupon({ percent_off: 10, valid: false });
  assert.equal(dead.error, 'That code is not valid.');
});

test('two different codes produce two different balances', async () => {
  function stripeWith(code, coupon) {
    return {
      promotionCodes: {
        list: async (params) => ({
          data: params.code === code ? [{ active: true, code, coupon }] : [],
        }),
      },
    };
  }
  const { createBoardroomCheckout: checkout } = require('../lib/boardroom');
  const first = await checkout(Object.assign(stripeWith('SAVE500', { amount_off: 50000, currency: 'gbp', valid: true }), {
    customers: { create: async () => ({ id: 'cus_1' }) },
    paymentIntents: { create: async (params) => ({ id: 'pi_1', client_secret: 'sec', amount: params.amount, params }) },
  }), buyer(), 'SAVE500');
  const second = await checkout(Object.assign(stripeWith('HALF', { percent_off: 50, valid: true }), {
    customers: { create: async () => ({ id: 'cus_2' }) },
    paymentIntents: { create: async (params) => ({ id: 'pi_2', client_secret: 'sec', amount: params.amount, params }) },
  }), buyer(), 'HALF');
  assert.equal(first.view.balance, 285000);
  assert.equal(second.view.payable, 180000);
  assert.equal(second.view.balance, 155000);
  assert.equal(first.view.deposit, DEPOSIT_PENCE);
  assert.equal(second.view.deposit, DEPOSIT_PENCE);
});

test('an invalid code is rejected and does not create a payment', async () => {
  let created = 0;
  const stripe = {
    promotionCodes: { list: async () => ({ data: [] }) },
    customers: { create: async () => { created += 1; return { id: 'cus' }; } },
    paymentIntents: { create: async () => { created += 1; return { id: 'pi' }; } },
  };
  const result = await createBoardroomCheckout(stripe, buyer(), 'NOT-A-CODE');
  assert.equal(result.error, 'That code is not valid.');
  assert.equal(created, 0);
});

test('deposit intent is £250, off session, and is not labelled 12 Month', async () => {
  const created = [];
  const stripe = {
    promotionCodes: { list: async () => ({ data: [] }) },
    customers: { create: async (params) => ({ id: 'cus_test', params }) },
    paymentIntents: {
      create: async (params) => {
        created.push(params);
        return { id: 'pi_deposit_test', client_secret: 'cs_test', amount: params.amount };
      },
    },
  };
  const result = await createBoardroomCheckout(stripe, buyer(), '');
  assert.equal(result.mode, 'payment');
  assert.equal(result.paymentIntentId, 'pi_deposit_test');
  assert.equal(created[0].amount, 25000);
  assert.equal(created[0].setup_future_usage, 'off_session');
  assert.equal(created[0].customer, 'cus_test');
  assert.equal(created[0].description, '2-Day Foundations Boardroom, deposit');
  assert.equal(created[0].metadata.product, 'boardroom-deposit');
  assert.equal(created[0].metadata.balanceAmount, '335000');
  assert.equal(JSON.stringify(created[0]).includes('12 Month'), false);
});

test('client amounts are ignored', async () => {
  const created = [];
  const stripe = {
    promotionCodes: { list: async () => ({ data: [] }) },
    customers: { create: async () => ({ id: 'cus_test' }) },
    paymentIntents: {
      create: async (params) => {
        created.push(params);
        return { id: 'pi_deposit_test', client_secret: 'cs', amount: params.amount };
      },
    },
  };
  const person = buyer();
  person.amount = 100;
  person.deposit = 100;
  await createBoardroomCheckout(stripe, person, '');
  assert.equal(created[0].amount, 25000);
});

test('a paid deposit records the balance due 14 days later', async () => {
  const updates = [];
  const stripe = {
    paymentIntents: {
      update: async (id, params) => {
        updates.push({ id, params });
        return { id };
      },
    },
  };
  const paidAt = Date.parse('2026-12-04T12:00:00.000Z');
  const result = await onBoardroomPaymentSucceeded(stripe, {
    id: 'pi_deposit_1',
    customer: 'cus_1',
    payment_method: 'pm_1',
    metadata: {
      product: 'boardroom-deposit',
      balanceAmount: '335000',
      balanceStatus: 'awaiting_deposit',
    },
  }, paidAt);
  assert.equal(result.balanceStatus, 'pending');
  assert.equal(updates[0].params.metadata.balanceDueAt, dueDateFrom(paidAt));
  assert.equal(updates[0].params.metadata.paymentMethodId, 'pm_1');
  const due = new Date(updates[0].params.metadata.balanceDueAt);
  assert.equal(due.getTime() - paidAt, 14 * 24 * 60 * 60 * 1000);
});

test('cron charges only a due balance, off session', async () => {
  const calls = [];
  const stripe = fakeStripe(calls, { status: 'succeeded', id: 'pi_balance_ok' });
  const due = depositRecord('2020-01-01T00:00:00.000Z');
  const future = depositRecord('2099-01-01T00:00:00.000Z');
  const result = await chargeDueBalances(stripe, {
    now: new Date('2026-12-04T00:00:00.000Z'),
    records: [due, future],
    sendEmail: async () => ({ sent: true }),
  });
  assert.equal(result.due, 1);
  assert.equal(result.results[0].ok, true);
  assert.equal(result.results[0].balanceIntentId, 'pi_balance_ok');
  assert.equal(calls[0].params.amount, 335000);
  assert.equal(calls[0].params.off_session, true);
  assert.equal(calls[0].params.confirm, true);
  assert.equal(calls[0].options.idempotencyKey, 'boardroom-balance-pi_deposit_due');
  assert.equal(JSON.stringify(calls[0].params).includes('12 Month'), false);
});

test('a declined balance charge emails a payment link and does not mark it paid', async () => {
  const emails = [];
  const links = [];
  const stripe = {
    paymentIntents: {
      update: async (id, params) => ({ id, metadata: params.metadata }),
      create: async () => {
        const err = new Error('Your card was declined.');
        err.type = 'StripeCardError';
        err.code = 'card_declined';
        throw err;
      },
    },
    checkout: {
      sessions: {
        create: async (params) => {
          links.push(params);
          return { url: 'https://checkout.stripe.com/c/pay/cs_test_balance_link' };
        },
      },
    },
  };
  const result = await chargeOne(stripe, depositRecord('2020-01-01T00:00:00.000Z'), {
    sendEmail: async (message) => {
      emails.push(message);
      return { sent: true, id: 'email_test_1' };
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'card_declined');
  assert.equal(result.url, 'https://checkout.stripe.com/c/pay/cs_test_balance_link');
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /£3,350/);
  assert.match(emails[0].text, /cs_test_balance_link/);
  assert.equal(links[0].line_items[0].price_data.unit_amount, 335000);
});

test('a balance charge that needs authentication also sends a link', async () => {
  const emails = [];
  const stripe = {
    paymentIntents: {
      update: async (id, params) => ({ id, metadata: params.metadata }),
      create: async () => ({ id: 'pi_balance_3ds', status: 'requires_action' }),
    },
    checkout: {
      sessions: {
        create: async () => ({ url: 'https://checkout.stripe.com/c/pay/cs_test_3ds' }),
      },
    },
  };
  const result = await chargeOne(stripe, depositRecord('2020-01-01T00:00:00.000Z'), {
    sendEmail: async (message) => {
      emails.push(message);
      return { sent: true };
    },
  });
  assert.equal(result.status, 'requires_action');
  assert.match(emails[0].text, /cs_test_3ds/);
});

test('cron refuses to run without CRON_SECRET and refuses a live key by default', () => {
  const previous = {
    CRON_SECRET: process.env.CRON_SECRET,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    BOARDROOM_LIVE_ENABLED: process.env.BOARDROOM_LIVE_ENABLED,
  };
  delete process.env.CRON_SECRET;
  assert.equal(cronAuthorised({ headers: { authorization: 'Bearer anything' } }), false);
  process.env.CRON_SECRET = 'cron-test-secret';
  assert.equal(cronAuthorised({ headers: { authorization: 'Bearer cron-test-secret' } }), true);
  assert.equal(cronAuthorised({ headers: { authorization: 'Bearer wrong' } }), false);
  delete process.env.BOARDROOM_LIVE_ENABLED;
  assert.equal(boardroomCheckoutAllowed('sk_live_example'), false);
  assert.equal(boardroomCheckoutAllowed('sk_test_example'), true);
  process.env.BOARDROOM_LIVE_ENABLED = 'true';
  assert.equal(boardroomCheckoutAllowed('sk_live_example'), true);
  restore(previous);
});

test('webhook signature is checked and a bad signature is rejected', () => {
  const stripe = Stripe('sk_test_boardroom_unit');
  const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'payment_intent.succeeded', data: { object: {} } });
  const secret = 'whsec_boardroom_unit_test';
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const event = stripe.webhooks.constructEvent(payload, header, secret);
  assert.equal(event.type, 'payment_intent.succeeded');
  assert.throws(() => stripe.webhooks.constructEvent(payload, header, 'whsec_other'));
  assert.throws(() => stripe.webhooks.constructEvent(payload, 't=1,v1=deadbeef', secret));
});

test('webhook records the balance due date for a Boardroom deposit', async () => {
  const updates = [];
  const stripe = {
    paymentIntents: {
      update: async (id, params) => {
        updates.push({ id, metadata: params.metadata });
        return { id };
      },
    },
  };
  await webhook.processWebhookEvent(stripe, {
    livemode: false,
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: 'pi_deposit_webhook',
        customer: 'cus_wh',
        payment_method: 'pm_wh',
        metadata: {
          product: 'boardroom-deposit',
          balanceAmount: '335000',
          email: 'ada@example.com',
          firstName: 'Ada',
        },
      },
    },
  });
  assert.equal(updates[0].id, 'pi_deposit_webhook');
  assert.equal(updates[0].metadata.balanceStatus, 'pending');
  assert.ok(updates[0].metadata.balanceDueAt);
  assert.equal(isDue({
    metadata: updates[0].metadata,
  }, new Date(Date.parse(updates[0].metadata.balanceDueAt) - 1000)), false);
});

test('guide email contains the guide and the Boardroom link', async () => {
  const sent = [];
  const contacts = [];
  const result = await deliverGuide({
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
  }, {
    sendEmail: async (message) => {
      sent.push(message);
      return { sent: true, id: 'email_guide_1' };
    },
    upsertGuideContact: async (details) => {
      contacts.push(details);
      return { contactId: 'contact_test_1' };
    },
  });
  assert.equal(result.emailDelivery, 'sent');
  assert.equal(result.contact, 'created');
  assert.equal(result.download, '/assets/responsible-investors-guide.pdf');
  assert.match(sent[0].subject, /free guide/i);
  assert.match(sent[0].text, /responsible-investors-guide\.pdf/);
  assert.match(sent[0].text, /\/investor-programme/);
  assert.match(sent[0].text, /Ada/);
  assert.equal(sent[0].text.includes('\u2014'), false);
  assert.equal(contacts[0].email, 'ada@example.com');
  const composed = guideMessage({ firstName: 'Ada', email: 'ada@example.com' });
  assert.match(composed.text, /Sat 6 and Sun 7 Feb 2027/);
});

test('guide email is not sent when no email provider is configured', async () => {
  const previous = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
  };
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  const result = await sendEmail(guideMessage({ firstName: 'Ada', email: 'ada@example.com' }));
  assert.equal(result.sent, false);
  assert.equal(result.reason, 'not_configured');
  restore(previous);
});

function buyer() {
  return {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '07000000000',
    consent: true,
    utm_source: '',
    utm_medium: '',
    utm_campaign: '',
    utm_term: '',
    utm_content: '',
    referrer: '',
    landing_page: '/investor-programme',
  };
}

function depositRecord(due) {
  return {
    id: due.startsWith('2020') ? 'pi_deposit_due' : 'pi_deposit_future',
    object: 'payment_intent',
    customer: 'cus_due',
    payment_method: 'pm_due',
    metadata: {
      product: 'boardroom-deposit',
      balanceAmount: '335000',
      balanceStatus: 'pending',
      balanceDueAt: due,
      email: 'ada@example.com',
      firstName: 'Ada',
    },
  };
}

function fakeStripe(calls, balanceIntent) {
  return {
    paymentIntents: {
      update: async (id, params) => ({ id, metadata: params.metadata }),
      create: async (params, options) => {
        calls.push({ params, options });
        return balanceIntent;
      },
    },
  };
}

function restore(previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value == null) delete process.env[key];
    else process.env[key] = value;
  }
}

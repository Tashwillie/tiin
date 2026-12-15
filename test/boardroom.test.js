const test = require('node:test');
const assert = require('node:assert/strict');
const {
  BOARDROOM_EVENT_ID,
  PIN1000_CODE,
  PIN1000_PROMO_ID,
  placesFromCount,
  placesLabel,
  countsAsPlace,
  loadAvailability,
  clearAvailabilityCache,
  reviewSucceededPayment,
} = require('../lib/boardroom-availability');
const { priceFor, standardPrice, resolveBoardroomPrice } = require('../lib/boardroom-price');
const { parseGuideRequest, planGuideTags, guideNote } = require('../lib/guide');
const { assertSendable, planBoardroomTags, paymentKind } = require('../lib/ghl');
const { parseWaitingList, waitingListTags } = require('../lib/interest');
const { boardroomStaffMail } = require('../lib/ghl-mail');

function promoStripe(promo) {
  return {
    promotionCodes: {
      async list() {
        return { data: [promo], has_more: false };
      },
    },
  };
}

const pin1000Promo = {
  id: PIN1000_PROMO_ID,
  code: PIN1000_CODE,
  coupon: { id: 'K80iwrAu', valid: true, amount_off: 100000, currency: 'gbp' },
};

test('full fee is £3,000 + VAT with nothing left to pay later', () => {
  const price = standardPrice();
  assert.equal(price.net, 300000);
  assert.equal(price.gross, 360000);
  assert.equal(price.deposit, undefined);
  assert.equal(price.balance, undefined);
  assert.deepEqual(priceFor(300000), { net: 300000, gross: 360000 });
});

test('PIN1000 is refused for every event except 13 and 14 February 2027', async () => {
  const refused = await resolveBoardroomPrice(null, 'PIN1000', 'boardroom-2099-01-01');
  assert.equal(refused.error, 'That voucher code is not valid.');
  const spaced = await resolveBoardroomPrice({ promotionCodes: { async list() { throw new Error('stripe'); } } }, 'pin 1000', 'future-event');
  assert.equal(spaced.error, 'That voucher code is not valid.');
});

test('PIN1000 on this event takes £1,000 off before VAT', async () => {
  const price = await resolveBoardroomPrice(promoStripe(pin1000Promo), 'pin1000', BOARDROOM_EVENT_ID);
  assert.equal(price.error, undefined);
  assert.equal(price.net, 200000);
  assert.equal(price.gross, 240000);
  assert.equal(price.code, 'PIN1000');
});

test('a different promotion with the same code is refused', async () => {
  const price = await resolveBoardroomPrice(promoStripe({
    id: 'promo_other',
    code: 'PIN1000',
    coupon: { valid: true, amount_off: 100000, currency: 'gbp' },
  }), 'PIN1000', BOARDROOM_EVENT_ID);
  assert.equal(price.error, 'That voucher code is not valid.');
});

test('other vouchers are not limited to this event', async () => {
  const price = await resolveBoardroomPrice(promoStripe({
    id: 'promo_half',
    code: 'HALF',
    coupon: { valid: true, percent_off: 50 },
  }), 'HALF', 'boardroom-2099-01-01');
  assert.equal(price.net, 150000);
  assert.equal(price.gross, 180000);
});

test('places left starts at 5 of 8 and the online cap is 5', () => {
  const open = placesFromCount(0);
  assert.equal(open.placesLeft, 5);
  assert.equal(open.booked, 3);
  assert.equal(open.soldOut, false);
  assert.equal(placesLabel(open), 'Only 5 of 8 places left');

  const twoSold = placesFromCount(2);
  assert.equal(twoSold.placesLeft, 3);
  assert.equal(twoSold.booked, 5);

  const full = placesFromCount(5);
  assert.equal(full.placesLeft, 0);
  assert.equal(full.booked, 8);
  assert.equal(full.soldOut, true);
  assert.equal(full.oversold, false);
  assert.equal(placesLabel(full), 'Sold out');

  const over = placesFromCount(6);
  assert.equal(over.placesLeft, 0);
  assert.equal(over.booked, 8);
  assert.equal(over.oversold, true);
});

test('successful payments for this event fill places, refunds do not', () => {
  assert.equal(countsAsPlace({
    status: 'succeeded',
    metadata: { event: BOARDROOM_EVENT_ID },
  }), true);
  assert.equal(countsAsPlace({
    status: 'succeeded',
    metadata: { event: 'boardroom-2027-02-06' },
  }), false);
  assert.equal(countsAsPlace({
    status: 'requires_payment_method',
    metadata: { event: BOARDROOM_EVENT_ID },
  }), false);
  assert.equal(countsAsPlace({
    status: 'succeeded',
    metadata: { event: BOARDROOM_EVENT_ID },
    latest_charge: { refunded: true, amount: 360000, amount_refunded: 360000 },
  }), false);
});

test('availability uses Stripe and a short cache, and blocks once five are paid', async () => {
  clearAvailabilityCache();
  let calls = 0;
  const stripe = {
    paymentIntents: {
      async list() {
        calls += 1;
        return {
          data: [
            { id: 'pi_1', status: 'succeeded', metadata: { event: BOARDROOM_EVENT_ID } },
            { id: 'pi_old', status: 'succeeded', metadata: { event: 'boardroom-2027-02-06' } },
            { id: 'pi_refunded', status: 'succeeded', metadata: { event: BOARDROOM_EVENT_ID }, latest_charge: { refunded: true, amount: 360000, amount_refunded: 360000 } },
          ],
          has_more: false,
        };
      },
    },
  };
  const first = await loadAvailability(stripe);
  const second = await loadAvailability(stripe);
  assert.equal(first.placesLeft, 4);
  assert.equal(first.booked, 4);
  assert.equal(first.soldOut, false);
  assert.equal(second.cached, true);
  assert.equal(calls, 1);
  const fresh = await loadAvailability(stripe, { fresh: true });
  assert.equal(fresh.cached, false);
  assert.equal(calls, 2);

  clearAvailabilityCache();
  const fullStripe = {
    paymentIntents: {
      async list() {
        return {
          data: Array.from({ length: 5 }, (_, i) => ({
            id: `pi_${i}`,
            status: 'succeeded',
            metadata: { event: BOARDROOM_EVENT_ID },
          })),
          has_more: false,
        };
      },
      async search() {
        return { data: [], has_more: false };
      },
    },
  };
  const sold = await loadAvailability(fullStripe, { fresh: true });
  assert.equal(sold.soldOut, true);
  assert.equal(sold.placesLeft, 0);
  assert.equal(sold.placesLabel, 'Sold out');
});

test('the webhook check flags a payment that pushes this event over the cap', async () => {
  clearAvailabilityCache();
  const stripe = {
    paymentIntents: {
      async list() {
        return {
          data: Array.from({ length: 6 }, (_, i) => ({
            id: `pi_${i}`,
            status: 'succeeded',
            metadata: { event: BOARDROOM_EVENT_ID },
          })),
          has_more: false,
        };
      },
    },
  };
  const over = await reviewSucceededPayment(stripe, {
    id: 'pi_5',
    metadata: { product: 'boardroom', event: BOARDROOM_EVENT_ID },
  });
  assert.equal(over.applies, true);
  assert.equal(over.oversold, true);
  const other = await reviewSucceededPayment(stripe, {
    metadata: { product: 'taster', event: BOARDROOM_EVENT_ID },
  });
  assert.equal(other.applies, false);
});

test('the PIN guide keeps the guide tags and adds the PIN source tag', () => {
  const missing = parseGuideRequest({ variant: 'pin', name: 'Ada Lovelace', email: 'ada@example.com', marketing: true });
  assert.equal(missing.error, 'Please enter your phone number.');
  const unticked = parseGuideRequest({
    variant: 'pin', name: 'Ada Lovelace', email: 'ada@example.com', phone: '07123456789', marketing: false,
  });
  assert.equal(unticked.error, 'Please tick the box to get the guide.');
  const lead = parseGuideRequest({
    variant: 'pin',
    name: 'Ada Lovelace',
    email: 'Ada@Example.com',
    phone: '07123 456789',
    marketing: true,
  });
  assert.equal(lead.variant, 'pin');
  assert.equal(lead.firstName, 'Ada');
  assert.equal(lead.lastName, 'Lovelace');
  assert.equal(lead.email, 'ada@example.com');
  const tags = planGuideTags(lead);
  assert.ok(tags.includes('did | downloaded guide'));
  assert.ok(tags.includes('source | website'));
  assert.ok(tags.includes('source | pin'));
  assert.ok(tags.includes('marketing consent'));
  assert.equal(tags.includes('pin'), false);
  assert.equal(tags.some((tag) => tag.startsWith('type |')), false);
  assert.doesNotThrow(() => assertSendable(tags));
  assert.match(guideNote(lead, '2026-12-15'), /PIN form/);
});

test('a Boardroom payment is tagged for Carly and is not a £250 deposit', () => {
  assert.equal(paymentKind({ product: 'boardroom' }), 'boardroom');
  const tags = planBoardroomTags(true, { consent: 'true', oversold: 'true' });
  assert.ok(tags.includes('boardroom-booked'));
  assert.ok(tags.includes('marketing consent'));
  assert.ok(tags.includes('flag | boardroom oversold'));
  assert.doesNotThrow(() => assertSendable(tags));
});

test('the waiting list requires the same opt-in and uses a waiting-list tag', () => {
  const refused = parseWaitingList({ name: 'Grace Hopper', email: 'grace@example.com', phone: '07000', marketing: false });
  assert.equal(refused.error, 'Please tick the box to get the guide.');
  const lead = parseWaitingList({ name: 'Grace Hopper', email: 'grace@example.com', phone: '07000 111222', marketing: true });
  const tags = waitingListTags(lead);
  assert.deepEqual(tags, ['waiting-list', 'source | website', 'marketing consent']);
  assert.doesNotThrow(() => assertSendable(tags));
});

test('signups from /pin are tagged source | pin and the main page is not', () => {
  const pinBooking = planBoardroomTags(true, {
    source: 'pin',
    landing_page: '/pin',
    consent: 'true',
    promoCode: 'PIN1000',
  });
  assert.ok(pinBooking.includes('boardroom-booked'));
  assert.ok(pinBooking.includes('source | pin'));
  assert.ok(pinBooking.includes('did | used code pin1000'));
  assert.equal(pinBooking.includes('pin'), false);
  assert.doesNotThrow(() => assertSendable(pinBooking));

  const mainBooking = planBoardroomTags(true, {
    landing_page: '/investor-programme',
    promoCode: 'PIN1000',
    consent: 'true',
  });
  assert.ok(mainBooking.includes('boardroom-booked'));
  assert.equal(mainBooking.includes('source | pin'), false);

  const pinWait = parseWaitingList({
    name: 'Grace Hopper',
    email: 'grace@example.com',
    phone: '07000 111222',
    marketing: true,
    source: 'pin',
    landing_page: '/pin',
  });
  const waitTags = waitingListTags(pinWait);
  assert.ok(waitTags.includes('waiting-list'));
  assert.ok(waitTags.includes('source | pin'));
  assert.equal(waitTags.includes('pin'), false);
  assert.doesNotThrow(() => assertSendable(waitTags));

  const guide = parseGuideRequest({
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '07123456789',
    investorType: 'new',
    stage: 'exploring',
    priorities: ['long-term-income'],
    marketing: true,
    landing_page: '/pin',
  });
  const guideTags = planGuideTags(guide);
  assert.ok(guideTags.includes('did | downloaded guide'));
  assert.ok(guideTags.includes('type | new to property'));
  assert.ok(guideTags.includes('source | pin'));
  assert.equal(guideTags.includes('pin'), false);
  assert.doesNotThrow(() => assertSendable(guideTags));

  const pinMail = boardroomStaffMail({
    source: 'pin',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '07123456789',
    price_inc_vat: '3600.00',
  }, true);
  assert.match(pinMail.html, /from PIN page/);
  const mainMail = boardroomStaffMail({
    landing_page: '/investor-programme',
    promoCode: 'PIN1000',
    firstName: 'Ada',
    email: 'ada@example.com',
  }, true);
  assert.equal(/from PIN page/.test(mainMail.html), false);
});

test('the voucher endpoint does not echo the code', async () => {
  const handler = require('../api/boardroom-voucher');
  const res = {
    statusCode: 0,
    setHeader() {},
    end(body) { this.body = JSON.parse(body); },
  };
  await handler({ method: 'POST', body: { code: 'PIN1000', event: 'some-future-event' } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.stringify(res.body).includes('PIN1000'), false);
});

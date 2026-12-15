// Boardroom pricing. The fee is £3,000 + VAT, charged in full.
// A voucher lowers the price before VAT. PIN1000 (£1,000 off before VAT)
// is only valid for the 13 and 14 February 2027 event.

const {
  BOARDROOM_EVENT_ID,
  PIN1000_CODE,
  PIN1000_PROMO_ID,
} = require('./boardroom-availability');

const PRICE_NET = 300000;
const VAT_RATE = 0.2;

function normaliseCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function priceFor(netPence) {
  const net = Math.round(Number(netPence));
  if (!Number.isFinite(net) || net <= 0) return null;
  const gross = Math.round(net * (1 + VAT_RATE));
  if (gross < 50) return null;
  return { net, gross };
}

function standardPrice() {
  return { code: '', ...priceFor(PRICE_NET) };
}

function pin1000Allowed(code, eventId) {
  if (normaliseCode(code) !== PIN1000_CODE) return true;
  return String(eventId || '') === BOARDROOM_EVENT_ID;
}

function couponOf(promo) {
  if (promo.coupon && typeof promo.coupon === 'object') return promo.coupon;
  if (promo.promotion && promo.promotion.coupon && typeof promo.promotion.coupon === 'object') {
    return promo.promotion.coupon;
  }
  return null;
}

async function findPromotionCode(stripe, code) {
  let startingAfter;
  for (let page = 0; page < 5; page += 1) {
    const list = await stripe.promotionCodes.list({
      active: true,
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const hit = list.data.find((p) => normaliseCode(p.code) === code);
    if (hit) return hit;
    if (!list.has_more || !list.data.length) return null;
    startingAfter = list.data[list.data.length - 1].id;
  }
  return null;
}

async function resolveBoardroomPrice(stripe, rawCode, eventId) {
  const code = normaliseCode(rawCode);
  const event = eventId || BOARDROOM_EVENT_ID;
  if (!code) return standardPrice();
  if (!pin1000Allowed(code, event)) {
    return { error: 'That voucher code is not valid.' };
  }
  if (!stripe) return { error: 'Vouchers are unavailable right now. Please try again later.' };

  const promo = await findPromotionCode(stripe, code);
  const now = Math.floor(Date.now() / 1000);
  if (!promo || (promo.expires_at && promo.expires_at < now)) {
    return { error: 'That voucher code is not valid.' };
  }
  if (code === PIN1000_CODE && promo.id !== PIN1000_PROMO_ID) {
    return { error: 'That voucher code is not valid.' };
  }
  const coupon = couponOf(promo);
  if (!coupon || coupon.valid === false) return { error: 'That voucher code is not valid.' };

  let net = PRICE_NET;
  if (coupon.percent_off) {
    net = PRICE_NET * (1 - coupon.percent_off / 100);
  } else if (coupon.amount_off && String(coupon.currency).toLowerCase() === 'gbp') {
    net = PRICE_NET - coupon.amount_off;
  } else {
    return { error: 'That voucher code is not valid.' };
  }
  const priced = priceFor(net);
  if (!priced) return { error: 'That voucher code is not valid.' };
  return { code: normaliseCode(promo.code), ...priced };
}

module.exports = {
  PRICE_NET,
  priceFor,
  standardPrice,
  pin1000Allowed,
  resolveBoardroomPrice,
};

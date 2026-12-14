// Boardroom pricing. The deposit is always £250; a voucher only lowers the
// fee, and so the balance. Vouchers are Stripe promotion codes, managed in
// the Stripe dashboard: "amount off" comes off the price before VAT,
// "percentage off" applies to the whole price.

const PRICE_NET = 300000;
const VAT_RATE = 0.2;
const DEPOSIT = 25000;

function normaliseCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function priceFor(netPence) {
  const net = Math.max(Math.round(netPence), Math.ceil(DEPOSIT / (1 + VAT_RATE)));
  const gross = Math.round(net * (1 + VAT_RATE));
  return { net, gross, deposit: DEPOSIT, balance: gross - DEPOSIT };
}

function standardPrice() {
  return { code: '', ...priceFor(PRICE_NET) };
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

async function resolveBoardroomPrice(stripe, rawCode) {
  const code = normaliseCode(rawCode);
  if (!code) return standardPrice();
  if (!stripe) return { error: 'Vouchers are unavailable right now. Please try again later.' };

  const promo = await findPromotionCode(stripe, code);
  const now = Math.floor(Date.now() / 1000);
  if (!promo || (promo.expires_at && promo.expires_at < now)) {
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
  return { code: normaliseCode(promo.code), ...priceFor(net) };
}

module.exports = {
  PRICE_NET,
  DEPOSIT,
  priceFor,
  standardPrice,
  resolveBoardroomPrice,
};

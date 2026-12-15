const {
  json,
  readJsonBody,
  buyerFromBody,
  createIntent,
  stripeClient,
} = require('../lib/stripe');
const { resolveBoardroomPrice } = require('../lib/boardroom-price');
const {
  BOARDROOM_EVENT_ID,
  BOARDROOM_EVENT_LABEL,
  BOARDROOM_EVENT_DATES,
  loadAvailability,
} = require('../lib/boardroom-availability');
const { isPinSource } = require('../lib/pin-source');

function pounds(pence) {
  return (pence / 100).toFixed(2);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return json(res, 400, { error: 'Invalid request.' });
  }

  const buyer = buyerFromBody(body);
  if (buyer.error) return json(res, 400, { error: buyer.error });

  try {
    const stripe = stripeClient();
    const price = await resolveBoardroomPrice(stripe, body.promoCode, BOARDROOM_EVENT_ID);
    if (price.error) return json(res, 400, { error: price.error });

    const availability = await loadAvailability(stripe, { fresh: true });
    if (availability.error) {
      return json(res, 503, { error: 'Booking is temporarily unavailable. Please try again in a moment.' });
    }
    if (availability.soldOut) {
      return json(res, 409, { error: 'This Boardroom is sold out. Please join the waiting list.' });
    }

    const result = await createIntent({
      amount: price.gross,
      currency: 'gbp',
      description: `${BOARDROOM_EVENT_LABEL}, ${BOARDROOM_EVENT_DATES}`,
      buyer,
      product: 'boardroom',
      extraMetadata: {
        event: BOARDROOM_EVENT_ID,
        event_label: BOARDROOM_EVENT_LABEL,
        event_dates: BOARDROOM_EVENT_DATES,
        price_ex_vat: pounds(price.net),
        price_inc_vat: pounds(price.gross),
        ...(price.code ? { promoCode: price.code } : {}),
        ...(isPinSource({ source: body.source, landing_page: buyer.landing_page }) ? { source: 'pin' } : {}),
      },
    });
    if (result.error) return json(res, result.status || 503, { error: result.error });
    return json(res, 200, { clientSecret: result.clientSecret, amount: price.gross });
  } catch (err) {
    console.error('[create-programme-intent]', err);
    return json(res, 500, { error: 'Could not start the payment. Please try again.' });
  }
};

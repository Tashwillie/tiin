const {
  PROGRAMME_DEPOSIT_AMOUNT,
  json,
  readJsonBody,
  buyerFromBody,
  createIntent,
  stripeClient,
} = require('../lib/stripe');
const { resolveBoardroomPrice } = require('../lib/boardroom-price');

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
    const price = await resolveBoardroomPrice(stripeClient(), body.promoCode);
    if (price.error) return json(res, 400, { error: price.error });

    const result = await createIntent({
      amount: PROGRAMME_DEPOSIT_AMOUNT,
      currency: 'gbp',
      description: price.code
        ? `2-Day Foundations Boardroom, £250 deposit (${price.code})`
        : '2-Day Foundations Boardroom, £250 deposit',
      buyer,
      product: 'programme-deposit',
      extraMetadata: {
        event: 'boardroom-2027-02-06',
        event_label: '2-Day Foundations Boardroom',
        price_ex_vat: pounds(price.net),
        price_inc_vat: pounds(price.gross),
        balance_due_inc_vat: pounds(price.balance),
        ...(price.code ? { promoCode: price.code } : {}),
      },
    });
    if (result.error) return json(res, result.status || 503, { error: result.error });
    return json(res, 200, { clientSecret: result.clientSecret });
  } catch (err) {
    console.error('[create-programme-intent]', err);
    return json(res, 500, { error: 'Could not start the payment. Please try again.' });
  }
};

const { json, readJsonBody, buyerFromBody, stripeClient } = require('../lib/stripe');
const { createBoardroomCheckout, boardroomCheckoutAllowed } = require('../lib/boardroom');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed' });
  }
  if (!boardroomCheckoutAllowed()) {
    return json(res, 503, { error: 'Boardroom checkout is not enabled yet.' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return json(res, 400, { error: 'Invalid request.' });
  }

  const buyer = buyerFromBody(body);
  if (buyer.error) return json(res, 400, { error: buyer.error });

  const stripe = stripeClient();
  if (!stripe) {
    return json(res, 503, { error: 'Payment is temporarily unavailable. Please email support@tiin.co.uk.' });
  }

  try {
    const result = await createBoardroomCheckout(stripe, buyer, body.voucherCode || body.code || '');
    if (result.error) return json(res, result.status || 400, { error: result.error });
    return json(res, 200, {
      mode: result.mode || (result.free ? 'free' : 'payment'),
      free: !!result.free,
      clientSecret: result.clientSecret || '',
      paymentIntentId: result.paymentIntentId || '',
      setupIntentId: result.setupIntentId || '',
      deposit: result.view.deposit,
      balance: result.view.balance,
      payable: result.view.payable,
      payNow: result.view.payNow,
      balanceLabel: result.view.balanceLabel,
      includingVat: result.view.includingVat,
      priceLabel: result.view.priceLabel,
      promoCode: result.view.promoCode,
    });
  } catch (err) {
    console.error('[create-boardroom-intent]', err.message);
    return json(res, 500, { error: 'Could not start the payment. Please try again.' });
  }
};

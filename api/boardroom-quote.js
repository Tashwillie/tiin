const { json, readJsonBody, stripeClient } = require('../lib/stripe');
const { quoteForCode, quoteView, priceBoardroom, boardroomCheckoutAllowed } = require('../lib/boardroom');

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

  const stripe = stripeClient();
  if (!stripe) {
    return json(res, 503, { error: 'Payment is temporarily unavailable. Please email support@tiin.co.uk.' });
  }

  try {
    const code = body.voucherCode || body.code || '';
    if (!String(code).trim()) {
      return json(res, 200, quoteView(priceBoardroom(0), ''));
    }
    const quoted = await quoteForCode(stripe, code);
    if (quoted.error) return json(res, 400, { error: quoted.error });
    return json(res, 200, quoted.view);
  } catch (err) {
    console.error('[boardroom-quote]', err.message);
    return json(res, 500, { error: 'Could not check that code. Please try again.' });
  }
};

const { json, readJsonBody, stripeClient } = require('../lib/stripe');
const { resolveBoardroomPrice } = require('../lib/boardroom-price');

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

  if (!String(body.code || '').trim()) return json(res, 400, { error: 'Enter a voucher code.' });

  try {
    const price = await resolveBoardroomPrice(stripeClient(), body.code);
    if (price.error) return json(res, 400, { error: price.error });
    return json(res, 200, price);
  } catch (err) {
    console.error('[boardroom-voucher]', err.message);
    return json(res, 500, { error: 'Could not check that code. Please try again.' });
  }
};

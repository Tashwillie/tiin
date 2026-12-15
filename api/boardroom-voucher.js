const { json, readJsonBody, stripeClient } = require('../lib/stripe');
const { resolveBoardroomPrice } = require('../lib/boardroom-price');
const { BOARDROOM_EVENT_ID } = require('../lib/boardroom-availability');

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

  // A caller can name the event. PIN1000 is refused for every event except
  // the 13 and 14 February 2027 Boardroom. Omitting it means this event.
  const eventId = String(body.event || '').trim() || BOARDROOM_EVENT_ID;

  try {
    const price = await resolveBoardroomPrice(stripeClient(), body.code, eventId);
    if (price.error) return json(res, 400, { error: price.error });
    return json(res, 200, {
      net: price.net,
      gross: price.gross,
      applied: true,
    });
  } catch (err) {
    console.error('[boardroom-voucher]', err.message);
    return json(res, 500, { error: 'Could not check that code. Please try again.' });
  }
};

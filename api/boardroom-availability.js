const { json, stripeClient } = require('../lib/stripe');
const { loadAvailability } = require('../lib/boardroom-availability');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET');
    return json(res, 405, { error: 'Method not allowed' });
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200;
    res.end();
    return undefined;
  }

  try {
    const availability = await loadAvailability(stripeClient());
    if (availability.error) return json(res, 503, { error: availability.error });
    return json(res, 200, {
      event: availability.event,
      dates: availability.dates,
      capacity: availability.capacity,
      placesLeft: availability.placesLeft,
      booked: availability.booked,
      soldOut: availability.soldOut,
      placesLabel: availability.placesLabel,
    });
  } catch (err) {
    console.error('[boardroom-availability]', err.message);
    return json(res, 500, { error: 'Could not check places. Please try again.' });
  }
};

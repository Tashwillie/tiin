const { json, stripeClient } = require('../lib/stripe');
const { chargeDueBalances, cronAuthorised, boardroomCheckoutAllowed } = require('../lib/boardroom');
const { sendEmail } = require('../lib/email');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return json(res, 405, { error: 'Method not allowed' });
  }
  if (!cronAuthorised(req)) {
    return json(res, 401, { error: 'Not authorised.' });
  }
  if (!boardroomCheckoutAllowed()) {
    return json(res, 503, { error: 'Boardroom checkout is not enabled yet.' });
  }
  const stripe = stripeClient();
  if (!stripe) return json(res, 503, { error: 'Payment is temporarily unavailable.' });

  try {
    const result = await chargeDueBalances(stripe, { sendEmail, now: new Date() });
    console.log('[boardroom cron]', result.checked, 'checked', result.due, 'due');
    return json(res, 200, {
      checked: result.checked,
      due: result.due,
      results: result.results.map((item) => ({
        ok: !!item.ok,
        status: item.status || item.reason || '',
        balanceIntentId: item.balanceIntentId || '',
      })),
    });
  } catch (err) {
    console.error('[boardroom cron]', err.message);
    return json(res, 500, { error: 'Balance run failed.' });
  }
};

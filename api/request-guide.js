const { json, readJsonBody } = require('../lib/stripe');
const { deliverGuide } = require('../lib/guide');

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

  const firstName = String(body.firstName || '').trim();
  const email = String(body.email || '').trim();
  if (!firstName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(res, 400, { error: 'Please enter your name and a valid email address.' });
  }

  const result = await deliverGuide({
    firstName,
    lastName: String(body.lastName || '').trim(),
    email,
  });

  return json(res, 200, {
    ok: true,
    download: result.download,
    emailDelivery: result.emailDelivery,
    contact: result.contact,
  });
};

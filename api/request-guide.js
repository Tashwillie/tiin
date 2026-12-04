// TODO(guide-email): stub only.
// Carly's homepage brief asks for a delivery email with the guide and a link
// to /investor-programme. That email copy is not agreed yet.
// This route must not send email, must not call GoHighLevel, and must not
// add a new email service or credentials. The browser downloads the PDF itself.

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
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

  const firstName = String(body.firstName || '').trim();
  const email = String(body.email || '').trim();
  if (!firstName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json(res, 400, { error: 'Please enter your name and a valid email address.' });
  }

  // TODO(guide-email): no message is sent. Wire the agreed copy here later.
  return json(res, 200, {
    ok: true,
    download: '/assets/responsible-investors-guide.pdf',
    emailDelivery: 'todo',
  });
};

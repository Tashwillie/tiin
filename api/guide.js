const { json, readJsonBody } = require('../lib/stripe');
const ghl = require('../lib/ghl');
const {
  parseGuideRequest,
  planGuideTags,
  guideNote,
  guideUrl,
  guideEmail,
  guideMailEnabled,
  todayLondon,
} = require('../lib/guide');

async function sendGuideEmail(contactId, lead, url) {
  if (!guideMailEnabled()) return 'held';
  if (!url) return 'no-guide-url';
  const mail = guideEmail(lead, url);
  await ghl.withRetry('send guide email', () => ghl.ghlRequest('POST', '/conversations/messages', {
    type: 'Email',
    contactId,
    emailTo: lead.email,
    emailFrom: process.env.GHL_EMAIL_FROM || 'support@tiin.co.uk',
    subject: mail.subject,
    html: mail.html,
  }));
  return 'sent';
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

  const lead = parseGuideRequest(body);
  if (lead.error) return json(res, 400, { error: lead.error });

  const url = guideUrl();
  // Bots fill the hidden field. Answer as normal so they learn nothing.
  if (lead.honeypot) return json(res, 200, { ok: true, guideUrl: url });

  if (!ghl.configured()) {
    ghl.alertSupport(`guide download not saved, GHL not configured: ${lead.email}`);
    return json(res, 200, { ok: true, guideUrl: url });
  }

  try {
    const contact = await ghl.upsertContact(lead);
    const tags = planGuideTags(lead);
    await ghl.addTags(contact.id, tags);
    const date = todayLondon();
    try {
      await ghl.withRetry('write guide note', () => ghl.ghlRequest('POST', `/contacts/${contact.id}/notes`, {
        body: guideNote(lead, date).slice(0, 2000),
      }));
    } catch (err) {
      console.error('[guide] note failed', err.message);
    }
    let mail = 'held';
    try {
      mail = await sendGuideEmail(contact.id, lead, url);
    } catch (err) {
      mail = 'failed';
      ghl.alertSupport(`guide email failed for ${contact.id}: ${err.message}`);
    }
    console.log(JSON.stringify({ source: 'guide', contactId: contact.id, tagsAdded: tags, mail }));
  } catch (err) {
    ghl.alertSupport(`guide download not saved for ${lead.email}: ${err.message}`);
  }

  return json(res, 200, { ok: true, guideUrl: url });
};

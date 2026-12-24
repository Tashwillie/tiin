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
  if (lead.honeypot) return json(res, 200, { ok: true, emailed: true });

  if (!ghl.configured()) {
    ghl.alertSupport(`guide download not saved, GHL not configured: ${lead.email}`);
    return json(res, 200, { ok: true, guideUrl: url });
  }

  let mail = 'not-sent';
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
    let card = 'skipped';
    try {
      card = await ghl.syncGuideCard(contact);
    } catch (err) {
      card = 'failed';
      console.error(JSON.stringify({
        source: 'guide',
        card: 'failed',
        detail: String(err && err.message ? err.message : 'pipeline card failed').replace(/\?[^ ]*/g, '').slice(0, 200),
      }));
    }
    mail = 'held';
    try {
      mail = await sendGuideEmail(contact.id, lead, url);
    } catch (err) {
      mail = 'failed';
      ghl.alertSupport(`guide email failed for ${contact.id}: ${err.message}`);
    }
    console.log(JSON.stringify({ source: 'guide', contactId: contact.id, tagsAdded: tags, card, mail }));
  } catch (err) {
    ghl.alertSupport(`guide download not saved for ${lead.email}: ${err.message}`);
  }

  // The guide goes out by email. Only fall back to an on-page link when the
  // email was not sent (mail held, failed, or the contact could not be saved).
  if (mail === 'sent') return json(res, 200, { ok: true, emailed: true });
  return json(res, 200, { ok: true, guideUrl: url });
};

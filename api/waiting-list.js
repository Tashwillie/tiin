const { json, readJsonBody } = require('../lib/stripe');
const ghl = require('../lib/ghl');
const { parseWaitingList, waitingListTags, waitingListNote } = require('../lib/interest');
const { todayLondon } = require('../lib/guide');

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

  const lead = parseWaitingList(body);
  if (lead.error) return json(res, 400, { error: lead.error });
  if (lead.honeypot) return json(res, 200, { ok: true });

  if (!ghl.configured()) {
    ghl.alertSupport(`waiting list not saved, GHL not configured: ${lead.email}`);
    return json(res, 200, { ok: true });
  }

  try {
    const contact = await ghl.upsertContact(lead);
    const tags = waitingListTags(lead);
    await ghl.addTags(contact.id, tags);
    try {
      await ghl.withRetry('write waiting list note', () => ghl.ghlRequest('POST', `/contacts/${contact.id}/notes`, {
        body: waitingListNote(lead, todayLondon()).slice(0, 2000),
      }));
    } catch (err) {
      console.error('[waiting-list] note failed', err.message);
    }
    console.log(JSON.stringify({ source: 'waiting-list', contactId: contact.id, tagsAdded: tags }));
  } catch (err) {
    ghl.alertSupport(`waiting list not saved for ${lead.email}: ${err.message}`);
  }

  return json(res, 200, { ok: true });
};

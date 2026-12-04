const { guideMessage, sendEmail } = require('./email');
const { configured, upsertGuideContact } = require('./ghl');

async function deliverGuide(details, deps) {
  const send = (deps && deps.sendEmail) || sendEmail;
  const upsert = (deps && deps.upsertGuideContact) || upsertGuideContact;
  let contact = 'skipped';
  if (configured() || (deps && deps.upsertGuideContact)) {
    try {
      const result = await upsert(details);
      contact = result && result.contactId ? 'created' : 'skipped';
    } catch (err) {
      console.error('[guide] contact', err.message);
      contact = 'failed';
    }
  }

  const message = guideMessage(details);
  let emailDelivery = 'not_configured';
  try {
    const sent = await send(message);
    if (sent && sent.sent) emailDelivery = 'sent';
    else emailDelivery = (sent && sent.reason) || 'not_configured';
  } catch (err) {
    console.error('[guide] email', err.message);
    emailDelivery = 'failed';
  }

  return {
    ok: true,
    download: '/assets/responsible-investors-guide.pdf',
    emailDelivery,
    contact,
    message,
  };
}

module.exports = { deliverGuide };

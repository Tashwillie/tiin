const { isTestContact } = require('./ghl-config');
const { isPinSource } = require('./pin-source');

function clip(value, max) {
  return String(value || '').trim().slice(0, max);
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function splitName(value) {
  const parts = clip(value, 160).split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: '', lastName: '' };
  return {
    firstName: parts[0].slice(0, 80),
    lastName: parts.slice(1).join(' ').slice(0, 80),
  };
}

function parseWaitingList(body) {
  const b = body || {};
  const named = b.name ? splitName(b.name) : {
    firstName: clip(b.firstName, 80),
    lastName: clip(b.lastName, 80),
  };
  const email = clip(b.email, 120).toLowerCase();
  const phone = clip(b.phone, 40);
  if (!named.firstName) return { error: 'Please enter your name.' };
  if (!validEmail(email)) return { error: 'Please enter a valid email address.' };
  if (!phone) return { error: 'Please enter your phone number.' };
  if (b.marketing !== true) return { error: 'Please tick the box to get the guide.' };
  return {
    firstName: named.firstName,
    lastName: named.lastName,
    email,
    phone,
    marketing: true,
    utm_source: clip(b.utm_source, 120),
    utm_medium: clip(b.utm_medium, 120),
    utm_campaign: clip(b.utm_campaign, 120),
    referrer: clip(b.referrer, 300),
    source: String(b.source || '').trim().toLowerCase() === 'pin' ? 'pin' : '',
    landing_page: clip(b.landing_page, 200),
    honeypot: clip(b.company, 100),
  };
}

function waitingListTags(lead) {
  const tags = ['waiting-list', 'source | website'];
  if (isPinSource(lead)) tags.push('source | pin');
  if (lead.marketing) tags.push('marketing consent');
  if (isTestContact(lead.email)) tags.push('flag | test');
  return tags;
}

function waitingListNote(lead, date) {
  const lines = [
    `Asked to join the Boardroom waiting list on ${date}.${isPinSource(lead) ? ' from PIN page.' : ''}`,
    'Event of interest: the next 2-Day Foundations Boardroom after 13th & 14th Feb 2027.',
    `Marketing emails: ${lead.marketing ? 'yes' : 'no'}`,
  ];
  if (lead.phone) lines.push(`Phone: ${lead.phone}`);
  return lines.join('\n');
}

module.exports = {
  parseWaitingList,
  waitingListTags,
  waitingListNote,
  splitName,
};

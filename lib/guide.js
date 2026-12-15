const fs = require('fs');
const path = require('path');
const { isTestContact } = require('./ghl-config');
const { isPinSource } = require('./pin-source');

const INVESTOR_TYPES = {
  experienced: { tag: 'type | experienced property investor', label: "I'm an experienced property investor (buy-to-let, HMOs, development)" },
  business: { tag: 'type | business owner', label: "I run or have built a business, and I'm looking at property" },
  pension: { tag: 'type | pension investor', label: 'I invest through a pension, such as a SSAS' },
  new: { tag: 'type | new to property', label: "I'm new to property investing" },
  care: { tag: 'type | care sector', label: "I work in children's care or the care sector" },
  other: { tag: 'type | other', label: 'Other' },
};

const STAGES = {
  exploring: { tag: 'stage | just exploring', label: 'Just exploring' },
  researching: { tag: 'stage | researching next 12 months', label: 'Researching, and hoping to invest in the next 12 months' },
  ready: { tag: 'stage | ready to invest', label: 'Ready to invest, or looking at a project now' },
  invested: { tag: 'stage | already invested', label: "I've already invested in a children's home" },
};

const PRIORITIES = {
  'long-term-income': { tag: 'wants | long-term income', label: 'Long-term, steady income' },
  'short-term-profit': { tag: 'wants | short-term profit', label: 'Short-term profit, such as buying, adding value and selling' },
  'positive-difference': { tag: 'wants | positive difference', label: 'Making a positive difference' },
  'secure-hands-off': { tag: 'wants | secure and hands-off', label: 'Something secure and hands-off' },
  diversifying: { tag: 'wants | diversifying', label: 'Diversifying away from standard property' },
};

const FOLLOW_UP_STAGES = new Set(['ready', 'invested']);

function clip(value, max) {
  return String(value || '').trim().slice(0, max);
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function sourceTag(utmSource) {
  const value = String(utmSource || '')
    .toLowerCase()
    .replace(/[,|]/g, ' ')
    .replace(/[^a-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
  if (!value || value === 'website') return '';
  return `source | ${value}`;
}

function splitName(value) {
  const parts = clip(value, 160).split(/\s+/).filter(Boolean);
  if (!parts.length) return { firstName: '', lastName: '' };
  return {
    firstName: parts[0].slice(0, 80),
    lastName: parts.slice(1).join(' ').slice(0, 80),
  };
}

function parsePinGuideRequest(body) {
  const b = body || {};
  const named = b.name ? splitName(b.name) : {
    firstName: clip(b.firstName, 80),
    lastName: clip(b.lastName, 80),
  };
  const email = clip(b.email, 120).toLowerCase();
  const phone = clip(b.phone, 40);
  if (!named.firstName || !validEmail(email)) {
    return { error: 'Please enter your name and email.' };
  }
  if (!phone) return { error: 'Please enter your phone number.' };
  if (b.marketing !== true) return { error: 'Please tick the box to get the guide.' };
  return {
    variant: 'pin',
    firstName: named.firstName,
    lastName: named.lastName,
    email,
    phone,
    marketing: true,
    whatsapp: false,
    utm_source: clip(b.utm_source, 120),
    utm_medium: clip(b.utm_medium, 120),
    utm_campaign: clip(b.utm_campaign, 120),
    referrer: clip(b.referrer, 300),
    landing_page: clip(b.landing_page, 200) || '/pinguide',
    honeypot: clip(b.company, 100),
  };
}

function parseGuideRequest(body) {
  if (body && body.variant === 'pin') return parsePinGuideRequest(body);
  const b = body || {};
  const firstName = clip(b.firstName, 80);
  const lastName = clip(b.lastName, 80);
  const email = clip(b.email, 120).toLowerCase();
  if (!firstName || !lastName || !validEmail(email)) {
    return { error: 'Please enter your first name, last name and email.' };
  }
  const investorType = String(b.investorType || '');
  if (!INVESTOR_TYPES[investorType]) return { error: 'Please tell us which best describes you.' };
  const investorTypeOther = investorType === 'other' ? clip(b.investorTypeOther, 200) : '';
  if (investorType === 'other' && !investorTypeOther) return { error: 'Please give details for "Other".' };
  const stage = String(b.stage || '');
  if (!STAGES[stage]) return { error: 'Please tell us where you are with investing.' };
  const priorities = [...new Set((Array.isArray(b.priorities) ? b.priorities : []).map(String))]
    .filter((p) => PRIORITIES[p]);
  if (priorities.length < 1 || priorities.length > 2) return { error: 'Please choose one or two things that matter most.' };
  if (b.marketing !== true) return { error: 'Please tick the box to get the guide.' };
  const phone = clip(b.phone, 40);
  return {
    firstName,
    lastName,
    email,
    phone,
    investorType,
    investorTypeOther,
    stage,
    priorities,
    marketing: b.marketing === true,
    whatsapp: !!phone && b.whatsapp === true,
    utm_source: clip(b.utm_source, 120),
    utm_medium: clip(b.utm_medium, 120),
    utm_campaign: clip(b.utm_campaign, 120),
    referrer: clip(b.referrer, 300),
    landing_page: clip(b.landing_page, 200),
    honeypot: clip(b.company, 100),
  };
}

function planGuideTags(lead) {
  if (lead && lead.variant === 'pin') {
    const tags = ['did | downloaded guide', 'source | website', 'source | pin'];
    if (lead.marketing) tags.push('marketing consent');
    if (isTestContact(lead.email)) tags.push('flag | test');
    return tags;
  }
  const tags = ['did | downloaded guide', 'source | website'];
  const src = sourceTag(lead.utm_source);
  if (src) tags.push(src);
  tags.push(INVESTOR_TYPES[lead.investorType].tag);
  tags.push(STAGES[lead.stage].tag);
  lead.priorities.forEach((p) => tags.push(PRIORITIES[p].tag));
  if (FOLLOW_UP_STAGES.has(lead.stage) && !lead.priorities.includes('short-term-profit')) {
    tags.push('flag | personal follow-up');
  }
  if (lead.marketing) tags.push('marketing consent');
  if (lead.whatsapp) tags.push('consent | whatsapp or text');
  if (isPinSource(lead)) tags.push('source | pin');
  if (isTestContact(lead.email)) tags.push('flag | test');
  return tags;
}

function todayLondon(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

function guideNote(lead, date) {
  if (lead && lead.variant === 'pin') {
    const lines = [
      `Downloaded the guide on ${date} via the PIN form.`,
      `Marketing emails: ${lead.marketing ? 'yes' : 'no'}`,
    ];
    if (lead.phone) lines.push(`Phone: ${lead.phone}`);
    if (lead.utm_source || lead.utm_campaign) {
      lines.push(`Came from: ${[lead.utm_source, lead.utm_medium, lead.utm_campaign].filter(Boolean).join(' / ')}`);
    }
    return lines.join('\n');
  }
  const lines = [
    `Downloaded the guide on ${date}.`,
    `Describes them: ${INVESTOR_TYPES[lead.investorType].label}${lead.investorTypeOther ? ` (${lead.investorTypeOther})` : ''}`,
    `Stage: ${STAGES[lead.stage].label}`,
    `Matters most: ${lead.priorities.map((p) => PRIORITIES[p].label).join('; ')}`,
    `Marketing emails: ${lead.marketing ? 'yes' : 'no'}`,
  ];
  if (lead.phone) lines.push(`WhatsApp or text: ${lead.whatsapp ? 'yes' : 'no'}`);
  if (lead.utm_source || lead.utm_campaign) {
    lines.push(`Came from: ${[lead.utm_source, lead.utm_medium, lead.utm_campaign].filter(Boolean).join(' / ')}`);
  }
  return lines.join('\n');
}

function guideUrl() {
  const url = String(process.env.GUIDE_URL || 'https://www.tiin.co.uk/guide/responsible-investors-guide-to-childrens-homes.pdf').trim();
  return /^https:\/\/\S+$/i.test(url) ? url : '';
}

function esc(value) {
  return String(value || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function guideEmail(lead, url) {
  const html = fs.readFileSync(path.join(__dirname, 'emails', 'guide-delivery.html'), 'utf8')
    .split('{{contact.first_name}}').join(esc(lead.firstName))
    .split('{{guide_url}}').join(esc(url))
    .split('{{programme_url}}').join('https://www.tiin.co.uk/investor-programme')
    .split('{{unsubscribe_url}}').join('mailto:support@tiin.co.uk?subject=Unsubscribe');
  return {
    subject: "Your copy of The Responsible Investor's Guide to Children's Homes",
    html,
  };
}

function guideMailEnabled() {
  return String(process.env.GUIDE_SEND_MAIL || '').trim().toLowerCase() === 'true';
}

module.exports = {
  parseGuideRequest,
  planGuideTags,
  guideNote,
  guideUrl,
  guideEmail,
  guideMailEnabled,
  todayLondon,
  sourceTag,
};

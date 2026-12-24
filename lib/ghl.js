const { aCardOn250, isTestContact, pipelineA, pipelineB } = require('./ghl-config');
const { boardroomStaffMail, depositMails, tasterMails, tasterRefundMails } = require('./ghl-mail');
const GHL_API = 'https://services.leadconnectorhq.com';
const GHL_VERSION = '2021-07-28';
const MAX_TRIES = 5;

const PROGRAMME_PRODUCTS = new Set(['programme-deposit', 'mastermind-deposit']);

// Tags the website used to send. Kept here so a later edit cannot reintroduce them.
const RETIRED_TAGS = new Set([
  'tiin website',
  'stripe paid',
  'taster paid',
  'taster',
  'paid',
  'pin',
  'marketing-opt-in',
  'programme deposit',
  'stripe test',
  'tastervideo',
]);

const processedEvents = new Set();
const inFlight = new Set();

function configured() {
  return !!(process.env.GHL_API_KEY && process.env.GHL_LOCATION_ID);
}

function headers() {
  return {
    Authorization: `Bearer ${process.env.GHL_API_KEY}`,
    Version: GHL_VERSION,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toE164(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  let digits = raw.replace(/[^\d+]/g, '');
  if (digits.startsWith('00')) digits = `+${digits.slice(2)}`;
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('0')) return `+44${digits.slice(1)}`;
  if (digits.startsWith('44')) return `+${digits}`;
  return digits ? `+${digits}` : '';
}

function sessionDate(meta) {
  const value = String((meta && meta.session) || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function cameViaPin(meta) {
  const src = String((meta && meta.utm_source) || '').trim().toLowerCase();
  const page = String((meta && meta.landing_page) || '').trim().toLowerCase();
  const code = String((meta && meta.promoCode) || '').trim().toLowerCase();
  if (src === 'pin') return true;
  if (page === '/tasterpin' || page.endsWith('/tasterpin')) return true;
  if (code.startsWith('pin')) return true;
  return false;
}

function usedCodeTag(meta) {
  const code = String((meta && meta.promoCode) || '')
    .trim()
    .toLowerCase()
    .replace(/,/g, '-')
    .replace(/\s+/g, ' ');
  if (!code) return '';
  return `did | used code ${code}`;
}

function tagList(contact) {
  if (!contact || !Array.isArray(contact.tags)) return [];
  return contact.tags.map((tag) => {
    if (typeof tag === 'string') return tag;
    if (tag && typeof tag.name === 'string') return tag.name;
    return '';
  }).filter(Boolean);
}

// A taster already happened when the new tag is present, or when the contact
// still carries a pre-November booking tag. Those old tags are never written.
function hasTasterHistory(tags) {
  return (tags || []).some((tag) => {
    const value = String(tag).trim().toLowerCase();
    if (value.startsWith('did | taster ')) return true;
    if (value === 'taster paid') return true;
    if (/^session \d{4}-\d{2}-\d{2}$/.test(value)) return true;
    return false;
  });
}

function assertSendable(tags) {
  tags.forEach((tag) => {
    if (typeof tag !== 'string' || !tag.trim()) {
      throw Object.assign(new Error('Refusing an empty GHL tag.'), { permanent: true });
    }
    if (tag.includes(',')) {
      throw Object.assign(new Error('Refusing a GHL tag that contains a comma.'), { permanent: true });
    }
    if (tag !== tag.toLowerCase()) {
      throw Object.assign(new Error('Refusing a GHL tag that is not lower case.'), { permanent: true });
    }
    if (RETIRED_TAGS.has(tag)) {
      throw Object.assign(new Error('Refusing a retired GHL tag.'), { permanent: true });
    }
    if (/^session \d{4}-\d{2}-\d{2}$/.test(tag) || tag.startsWith('promo ')) {
      throw Object.assign(new Error('Refusing a retired GHL tag.'), { permanent: true });
    }
  });
}

function planTasterTags(meta, livemode) {
  const date = sessionDate(meta);
  if (!date) {
    throw Object.assign(new Error('Taster payment has no session date.'), { permanent: true });
  }
  const tags = ['source | website'];
  if (cameViaPin(meta)) tags.push('source | pin');
  tags.push(`did | taster ${date} paid`);
  const codeTag = usedCodeTag(meta);
  if (codeTag) tags.push(codeTag);
  if (String(meta.consent) === 'true') tags.push('marketing consent');
  if (!livemode) tags.push('flag | test');
  assertSendable(tags);
  return tags;
}

function planProgrammeTags(existingTags, livemode, meta) {
  const tags = ['did | £250 paid', 'source | website'];
  if (!hasTasterHistory(existingTags)) tags.push('did | applied direct');
  // Same convention as the taster tag, e.g. "did | used code pin1000".
  const codeTag = usedCodeTag(meta);
  if (codeTag) tags.push(codeTag);
  if (!livemode) tags.push('flag | test');
  assertSendable(tags);
  return tags;
}

function planTasterRefund(date, livemode) {
  if (!date) {
    throw Object.assign(new Error('Taster refund has no session date.'), { permanent: true });
  }
  const add = [`did | taster ${date} cancelled - refunded`];
  const remove = [`did | taster ${date} paid`];
  if (!livemode) add.push('flag | test');
  assertSendable(add);
  assertSendable(remove);
  return { add, remove };
}

function planProgrammeRefund(livemode) {
  const add = ['not going ahead | withdrew'];
  if (!livemode) add.push('flag | test');
  assertSendable(add);
  return { add, remove: [] };
}

function planBoardroomTags(livemode, meta) {
  const tags = ['boardroom-booked', 'source | website'];
  const codeTag = usedCodeTag(meta);
  if (codeTag) tags.push(codeTag);
  if (String(meta && meta.consent) === 'true') tags.push('marketing consent');
  if (String(meta && meta.oversold) === 'true') tags.push('flag | boardroom oversold');
  if (!livemode) tags.push('flag | test');
  assertSendable(tags);
  return tags;
}

function paymentKind(meta) {
  const product = String((meta && meta.product) || '');
  if (product === 'taster') return 'taster';
  if (product === 'boardroom') return 'boardroom';
  if (PROGRAMME_PRODUCTS.has(product)) return 'programme';
  return '';
}

function buyerEmail(meta) {
  return String((meta && meta.email) || '').trim().toLowerCase();
}

function logEvent(fields) {
  const line = {
    source: 'ghl',
    stripeEventId: fields.stripeEventId || null,
    contactId: fields.contactId || null,
    tagsAdded: fields.tagsAdded || [],
    tagsRemoved: fields.tagsRemoved || [],
    cardStage: fields.cardStage || null,
  };
  if (fields.dedupeNote) line.dedupeNote = fields.dedupeNote;
  if (fields.mail) line.mail = fields.mail;
  console.log(JSON.stringify(line));
}

function alertSupport(detail) {
  console.error(JSON.stringify({
    source: 'ghl',
    alert: 'support@tiin.co.uk',
    detail: String(detail || '').slice(0, 400),
  }));
}

function rememberEvent(stripeEventId) {
  if (!stripeEventId) return;
  processedEvents.add(stripeEventId);
  if (processedEvents.size > 500) {
    const oldest = processedEvents.values().next().value;
    processedEvents.delete(oldest);
  }
}

async function parseJsonResponse(res) {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text.slice(0, 180) };
  }
}

function retryable(err) {
  if (!err || err.permanent) return false;
  if (!err.status) return true;
  if (err.status === 429 || err.status >= 500) return true;
  return false;
}

async function ghlRequest(method, path, body) {
  let res;
  try {
    res = await fetch(`${GHL_API}${path}`, {
      method,
    headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
  });
  } catch (err) {
    const wrapped = new Error(`GHL ${method} ${path} failed: ${err.message}`);
    wrapped.cause = err;
    throw wrapped;
  }
  const data = await parseJsonResponse(res);
  if (!res.ok) {
    const message = data.message || data.msg || data.error || '';
    const wrapped = new Error(`GHL ${res.status} ${method} ${path}${message ? `: ${String(message).slice(0, 160)}` : ''}`);
    wrapped.status = res.status;
    throw wrapped;
  }
  return data;
}

async function withRetry(label, fn) {
  let last;
  for (let attempt = 1; attempt <= MAX_TRIES; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (!retryable(err) || attempt === MAX_TRIES) break;
      await sleep(100 * (2 ** (attempt - 1)));
    }
  }
  last.message = `${label}: ${last.message}`;
  throw last;
}

function contactPayload(meta) {
  const email = buyerEmail(meta);
  const phone = toE164(meta && meta.phone);
  const firstName = String((meta && meta.firstName) || '').trim();
  const lastName = String((meta && meta.lastName) || '').trim();
  const name = [firstName, lastName].filter(Boolean).join(' ').trim();
  const payload = {
    locationId: process.env.GHL_LOCATION_ID,
    source: 'TIIN Website',
    country: 'GB',
  };
  if (firstName) payload.firstName = firstName;
  if (lastName) payload.lastName = lastName;
  if (name) payload.name = name;
  if (email) payload.email = email;
  if (phone) payload.phone = phone;
  const customFields = [];
  if (meta && meta.utm_source) {
    customFields.push({ key: 'contact.tiin_lead_source', field_value: String(meta.utm_source) });
  }
  const date = sessionDate(meta);
  if (date) customFields.push({ key: 'contact.taster_date_booked', field_value: date });
  if (customFields.length) payload.customFields = customFields;
  return payload;
}

function unwrapContact(data) {
  return (data && (data.contact || data)) || {};
}

async function upsertContact(meta) {
  const email = buyerEmail(meta);
  const phone = toE164(meta && meta.phone);
  if (!email && !phone) {
    throw Object.assign(new Error('Payment has no email or phone to send to GHL.'), { permanent: true });
  }
  const upserted = await withRetry('upsert contact', () => ghlRequest('POST', '/contacts/upsert', contactPayload(meta)));
  const created = unwrapContact(upserted);
  if (!created.id) throw new Error('GHL upsert returned no contact id.');
  // Upsert does not reliably return the contact's existing tags or Email DND.
  const fresh = await withRetry('get contact', () => ghlRequest('GET', `/contacts/${created.id}`));
  const contact = unwrapContact(fresh);
  contact.id = contact.id || created.id;
  contact.isNew = !!upserted.new;
  if (!Array.isArray(contact.tags)) contact.tags = [];
  return contact;
}

function emailDndOn(contact) {
  const settings = (contact && contact.dndSettings) || {};
  const email = settings.Email || settings.email || {};
  const status = String(email.status || '').toLowerCase();
  return status === 'active' || status === 'permanent';
}

async function clearEmailDnd(contactId) {
  await withRetry('clear email dnd', () => ghlRequest('PUT', `/contacts/${contactId}`, {
    dndSettings: { Email: { status: 'inactive' } },
  }));
}

async function addTags(contactId, tags) {
  if (!tags.length) return;
  assertSendable(tags);
  await withRetry('add tags', () => ghlRequest('POST', `/contacts/${contactId}/tags`, { tags }));
}

async function removeTags(contactId, tags) {
  if (!tags.length) return;
  assertSendable(tags);
  try {
    await withRetry('remove tags', () => ghlRequest('DELETE', `/contacts/${contactId}/tags`, { tags }));
  } catch (err) {
    if (err.status === 404) return;
    throw err;
  }
}

function opportunityRows(data, pipelineId, contactId) {
  const rows = Array.isArray(data && data.opportunities) ? data.opportunities : [];
  return rows.filter((row) => {
    if (!row || !row.id) return false;
    if (row.pipelineId && row.pipelineId !== pipelineId) return false;
    if (row.contactId && row.contactId !== contactId) return false;
    return true;
  });
}

async function searchPipeline(contactId, pipelineId, status) {
  const params = new URLSearchParams({
    location_id: process.env.GHL_LOCATION_ID,
    contact_id: contactId,
    pipeline_id: pipelineId,
  });
  if (status) params.set('status', status);
  return ghlRequest('GET', `/opportunities/search?${params.toString()}`);
}

async function findCards(contactId, pipelineId) {
  let data;
  try {
    data = await searchPipeline(contactId, pipelineId, 'all');
    } catch (err) {
    if (err.status === 400 || err.status === 422) {
      const groups = await Promise.all(['open', 'won', 'lost', 'abandoned'].map(async (status) => {
        try {
          return opportunityRows(await searchPipeline(contactId, pipelineId, status), pipelineId, contactId);
        } catch (inner) {
          if (inner.status === 400 || inner.status === 404) return [];
          throw inner;
        }
      }));
      const byId = new Map();
      groups.flat().forEach((row) => byId.set(row.id, row));
      return [...byId.values()];
    }
    throw err;
  }
  const rows = opportunityRows(data, pipelineId, contactId);
  const total = data && data.meta && Number(data.meta.total);
  if (Number.isFinite(total) && total > 0 && rows.length === 0) {
    throw new Error('GHL returned existing cards that could not be read. Not creating another card.');
  }
  return rows;
}

function fullName(contact, meta) {
  const fromContact = [contact && contact.firstName, contact && contact.lastName].filter(Boolean).join(' ').trim();
  if (fromContact) return fromContact;
  const fromMeta = [meta && meta.firstName, meta && meta.lastName].filter(Boolean).join(' ').trim();
  return fromMeta || (contact && contact.email) || 'TIIN contact';
}

async function upsertCard({ contact, meta, pipelineId, stageId, stageLabel }) {
  const cards = await withRetry('find card', () => findCards(contact.id, pipelineId));
  const name = fullName(contact, meta);
  if (cards.length) {
    const current = cards[0];
    await withRetry('update card', () => ghlRequest('PUT', `/opportunities/${current.id}`, {
      pipelineId,
      pipelineStageId: stageId,
      status: 'open',
      name: current.name || name,
    }));
    const extra = cards.length > 1 ? `; ${cards.length - 1} extra card left in place` : '';
    return `${stageLabel}${extra}`;
  }
  await withRetry('create card', () => ghlRequest('POST', '/opportunities/', {
    pipelineId,
    locationId: process.env.GHL_LOCATION_ID,
    name,
    pipelineStageId: stageId,
    status: 'open',
    contactId: contact.id,
  }));
  return stageLabel;
}

const guideCardLocks = new Map();

function cardStageId(card) {
  return String((card && card.pipelineStageId) || '');
}

async function withGuideCardLock(contactId, fn) {
  const previous = guideCardLocks.get(contactId) || Promise.resolve();
  let release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => held, () => held);
  guideCardLocks.set(contactId, tail);
  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (guideCardLocks.get(contactId) === tail) guideCardLocks.delete(contactId);
  }
}

// Guide downloads may pull a nurture card back to New lead, or open one card
// when the person has none. Anyone already further along is left untouched.
// Only the stage changes on a move, so value, status, owner and name stay put.
async function syncGuideCard(contact) {
  if (!contact || !contact.id) return 'skipped';
  return withGuideCardLock(contact.id, async () => {
    const a = pipelineA();
    const b = pipelineB();
    const cardsA = await withRetry('find pipeline A card', () => findCards(contact.id, a.id));
    const cardsB = await withRetry('find pipeline B card', () => findCards(contact.id, b.id));
    if (cardsB.length) return 'leave-pipeline-b';

    const activeStages = new Set([
      a.newLead,
      a.webinarRegistered,
      a.afterWebinar,
      a.tasterBooked,
      a.afterTaster,
    ]);
    if (cardsA.some((card) => activeStages.has(cardStageId(card)))) return 'leave-active-stage';
    if (cardsA.some((card) => cardStageId(card) !== a.nurture)) return 'leave-other-stage';

    if (cardsA.length) {
      for (const card of cardsA) {
        await withRetry('move nurture card', () => ghlRequest('PUT', `/opportunities/${card.id}`, {
          pipelineId: a.id,
          pipelineStageId: a.newLead,
        }));
      }
      return 'moved-nurture';
    }

    const againA = await withRetry('recheck pipeline A card', () => findCards(contact.id, a.id));
    const againB = await withRetry('recheck pipeline B card', () => findCards(contact.id, b.id));
    if (againA.length || againB.length) return 'leave-existing';

    await withRetry('create guide card', () => ghlRequest('POST', '/opportunities/', {
      pipelineId: a.id,
      locationId: process.env.GHL_LOCATION_ID,
      name: fullName(contact),
      pipelineStageId: a.newLead,
      status: 'open',
      monetaryValue: 0,
      contactId: contact.id,
    }));
    return 'created';
  });
}

async function settlePipelineA(contact) {
  const action = aCardOn250();
  if (action === 'leave') return 'A leave';
  const pipeline = pipelineA();
  const cards = await withRetry('find pipeline A card', () => findCards(contact.id, pipeline.id));
  if (!cards.length) return `A ${action} (no card)`;
  if (action === 'delete') {
    await withRetry('delete pipeline A card', () => ghlRequest('DELETE', `/opportunities/${cards[0].id}`));
    return 'A deleted';
  }
  await withRetry('mark pipeline A won', () => ghlRequest('PUT', `/opportunities/${cards[0].id}`, {
    pipelineId: pipeline.id,
    pipelineStageId: cards[0].pipelineStageId,
    status: 'won',
    name: cards[0].name || fullName(contact),
  }));
  return 'A won';
}

async function alreadyProcessed(contactId, stripeEventId) {
  if (!stripeEventId) return false;
  if (processedEvents.has(stripeEventId)) return true;
  try {
    const data = await withRetry('read notes', () => ghlRequest('GET', `/contacts/${contactId}/notes`));
    const notes = Array.isArray(data && data.notes)
      ? data.notes
      : (Array.isArray(data) ? data : []);
    return notes.some((note) => String((note && note.body) || note || '').includes(`stripe-event:${stripeEventId}`));
  } catch {
    // A missed note only risks a repeated tag add, which GHL stores once.
    return false;
  }
}

async function markProcessed(contactId, stripeEventId, summary) {
  if (!stripeEventId) return 'skipped';
  try {
    await withRetry('write event note', () => ghlRequest('POST', `/contacts/${contactId}/notes`, {
      body: `stripe-event:${stripeEventId} ${summary}`.slice(0, 500),
    }));
    rememberEvent(stripeEventId);
    return 'saved';
  } catch {
    // Tags and the pipeline card are already idempotent if this note cannot be stored.
    return 'failed';
  }
}

function guardTestContact(livemode, email, stripeEventId) {
  if (livemode || isTestContact(email)) return false;
  logEvent({
    stripeEventId,
    contactId: null,
    tagsAdded: [],
    cardStage: 'skipped-test-mode',
  });
  return true;
}

function mailSendingEnabled() {
  return String(process.env.GHL_SEND_MAIL || '').trim().toLowerCase() === 'true';
}

const CARLY_EMAIL = 'carly@carly-houston.co.uk';

async function sendBoardroomStaffMail(contact, meta, livemode) {
  const message = boardroomStaffMail(meta, livemode);
  await withRetry('email carly boardroom booking', () => ghlRequest('POST', '/conversations/messages', {
    type: 'Email',
    contactId: contact.id,
    emailTo: CARLY_EMAIL,
    emailFrom: process.env.GHL_EMAIL_FROM || 'support@tiin.co.uk',
    subject: message.subject,
    html: message.html,
  }));
  return 'sent-to-carly';
}

async function deliverMail(contact, email, plan) {
  if (!mailSendingEnabled()) return 'held';
  if (!plan || !plan.messages || !plan.messages.length) return plan && plan.skipped ? plan.skipped : 'none';
  const sent = [];
  for (const message of plan.messages) {
    const body = {
      type: 'Email',
      contactId: contact.id,
      emailFrom: process.env.GHL_EMAIL_FROM || 'support@tiin.co.uk',
      subject: message.subject,
      html: message.html,
    };
    if (email) body.emailTo = email;
    if (message.sendAt) body.scheduledTimestamp = message.sendAt;
    await withRetry(`send ${message.label}`, () => ghlRequest('POST', '/conversations/messages', body));
    sent.push(message.label);
  }
  return sent.join(',');
}

async function runOnce(stripeEventId, fn) {
  if (stripeEventId && inFlight.has(stripeEventId)) {
    throw Object.assign(new Error('Sync already in progress for this event.'), { retryQuiet: true });
  }
  if (stripeEventId) inFlight.add(stripeEventId);
  try {
    return await fn();
  } catch (err) {
    if (!err.retryQuiet) alertSupport(`event ${stripeEventId || 'unknown'} failed: ${err.message}`);
    throw err;
  } finally {
    if (stripeEventId) inFlight.delete(stripeEventId);
  }
}

async function syncPaidContact(intent, livemode, options = {}) {
  const stripeEventId = options.stripeEventId || '';
  return runOnce(stripeEventId, async () => {
    if (!configured()) throw new Error('GHL_API_KEY or GHL_LOCATION_ID is missing.');
    const meta = (intent && intent.metadata) || {};
    const email = buyerEmail(meta);
    if (guardTestContact(livemode, email, stripeEventId)) return { skipped: true };

    const kind = paymentKind(meta);
    if (!kind) {
      throw Object.assign(
        new Error(`No GHL mapping for product "${String(meta.product || '')}".`),
        { permanent: true },
      );
    }

    const contact = await upsertContact(meta);
    if (await alreadyProcessed(contact.id, stripeEventId)) {
      logEvent({ stripeEventId, contactId: contact.id, tagsAdded: [], cardStage: 'duplicate' });
      rememberEvent(stripeEventId);
      return { contactId: contact.id, duplicate: true };
    }

    let tags = [];
    let cardStage = '';
    let mail = 'not-sent';
    if (kind === 'taster') {
      if (emailDndOn(contact)) await clearEmailDnd(contact.id);
      tags = planTasterTags(meta, livemode);
      await addTags(contact.id, tags);
      const pipeline = pipelineA();
      cardStage = await upsertCard({
        contact,
        meta,
        pipelineId: pipeline.id,
        stageId: pipeline.tasterBooked,
        stageLabel: 'A4 Taster booked',
      });
      mail = await deliverMail(contact, email, tasterMails(meta, livemode));
    } else if (kind === 'boardroom') {
      tags = planBoardroomTags(livemode, meta);
      await addTags(contact.id, tags);
      const pipeline = pipelineB();
      cardStage = await upsertCard({
        contact,
        meta,
        pipelineId: pipeline.id,
        stageId: pipeline.paid,
        stageLabel: 'B1 Boardroom booked',
      });
      try {
        mail = await sendBoardroomStaffMail(contact, meta, livemode);
      } catch (err) {
        mail = 'failed';
        alertSupport(`Boardroom notice to Carly failed for ${contact.id}: ${err.message}`);
      }
    } else {
      tags = planProgrammeTags(tagList(contact), livemode, meta);
      await addTags(contact.id, tags);
      const pipeline = pipelineB();
      const stageB = await upsertCard({
        contact,
        meta,
        pipelineId: pipeline.id,
        stageId: pipeline.paid,
        stageLabel: 'B1 £250 paid',
      });
      const stageA = await settlePipelineA(contact);
      cardStage = `${stageB}; ${stageA}`;
      mail = await deliverMail(contact, email, depositMails(meta, livemode));
    }

    const dedupeNote = await markProcessed(contact.id, stripeEventId, `${kind} ${cardStage}`);
    logEvent({ stripeEventId, contactId: contact.id, tagsAdded: tags, cardStage, dedupeNote, mail });
    return { contactId: contact.id, isNew: !!contact.isNew, tagsAdded: tags, cardStage };
  });
}

async function applyRefund({ meta, livemode, stripeEventId, amountPence }) {
  return runOnce(stripeEventId, async () => {
    if (!configured()) throw new Error('GHL_API_KEY or GHL_LOCATION_ID is missing.');
    const record = meta || {};
    const email = buyerEmail(record);
    if (guardTestContact(livemode, email, stripeEventId)) return { skipped: true };

    const kind = paymentKind(record);
    if (!kind) {
      throw Object.assign(
        new Error(`No GHL refund mapping for product "${String(record.product || '')}".`),
        { permanent: true },
      );
    }

    const contact = await upsertContact(record);
    if (await alreadyProcessed(contact.id, stripeEventId)) {
      logEvent({ stripeEventId, contactId: contact.id, tagsAdded: [], cardStage: 'duplicate' });
      rememberEvent(stripeEventId);
      return { contactId: contact.id, duplicate: true };
    }

    let planned;
    let cardStage;
    if (kind === 'taster') {
      planned = planTasterRefund(sessionDate(record), livemode);
      await addTags(contact.id, planned.add);
      await removeTags(contact.id, planned.remove);
      const pipeline = pipelineA();
      cardStage = await upsertCard({
        contact,
        meta: record,
        pipelineId: pipeline.id,
        stageId: pipeline.nurture,
        stageLabel: 'A6 Long-term nurture',
      });
    } else {
      planned = planProgrammeRefund(livemode);
      await addTags(contact.id, planned.add);
      const pipeline = pipelineB();
      cardStage = await upsertCard({
        contact,
        meta: record,
        pipelineId: pipeline.id,
        stageId: pipeline.notGoingAhead,
        stageLabel: 'B6 Not going ahead',
      });
    }

    const mailPlan = kind === 'taster'
      ? tasterRefundMails(record, livemode, amountPence)
      : { skipped: 'no-programme-refund-email', messages: [] };
    const mail = await deliverMail(contact, email, mailPlan);
    const dedupeNote = await markProcessed(contact.id, stripeEventId, `refund ${cardStage}`);
    logEvent({
      stripeEventId,
      contactId: contact.id,
      tagsAdded: planned.add,
      tagsRemoved: planned.remove,
      cardStage,
      dedupeNote,
      mail,
    });
    return { contactId: contact.id, tagsAdded: planned.add, tagsRemoved: planned.remove, cardStage };
  });
}

module.exports = {
  configured,
  upsertContact,
  addTags,
  ghlRequest,
  withRetry,
  assertSendable,
  alertSupport,
  syncPaidContact,
  syncGuideCard,
  applyRefund,
  planTasterTags,
  planProgrammeTags,
  planBoardroomTags,
  planTasterRefund,
  planProgrammeRefund,
  hasTasterHistory,
  cameViaPin,
  paymentKind,
};

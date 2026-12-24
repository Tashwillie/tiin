const test = require('node:test');
const assert = require('node:assert/strict');

process.env.GHL_API_KEY = 'test-key-not-live';
process.env.GHL_LOCATION_ID = '4yUVUpCxJN3NnTPsg5mS';
process.env.GUIDE_SEND_MAIL = 'true';
process.env.GUIDE_URL = 'https://www.tiin.co.uk/guide/responsible-investors-guide-to-childrens-homes.pdf';

const PIPELINE_A = 'WGAA9fTQN5IIkx3fvr4Z';
const PIPELINE_B = 'yhMvqEhioUUhMEXp768U';
const STAGE = {
  newLead: '03ca7098-103b-44e4-a077-e90acafb0d67',
  webinar: '03cf2754-9744-4d6a-9341-3d44c8e6be9e',
  afterWebinar: '4de84f74-1d96-4bae-ae52-23d37523b1ce',
  tasterBooked: '996262b9-abf9-499a-9125-46c8a6347539',
  afterTaster: '1b64929e-01b8-4024-a038-cb840c08f215',
  nurture: '0624474c-7b88-40ca-a5e6-c5d18596e4d7',
  paid: 'd9c97361-3cae-4288-8e82-77beebdd6285',
};

const handler = require('../api/guide');

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return JSON.stringify(body); },
  };
}

function guideBody(extra) {
  return {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada.guide.test@example.com',
    phone: '07123456789',
    investorType: 'new',
    stage: 'exploring',
    priorities: ['long-term-income'],
    marketing: true,
    ...extra,
  };
}

function installMock(options = {}) {
  const calls = [];
  const cards = (options.cards || []).map((card) => ({ ...card }));
  const original = global.fetch;
  global.fetch = async (url, init = {}) => {
    const parsed = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: parsed.pathname, search: parsed.search, body });

    if (options.failSearch && parsed.pathname === '/opportunities/search') {
      if (options.failSearch === 'timeout') {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }
      return jsonResponse(403, { message: 'The token is not authorized for this scope.' });
    }
    if (options.failEmail && parsed.pathname === '/conversations/messages') {
      return jsonResponse(500, { message: 'mail unavailable' });
    }

    if (method === 'POST' && parsed.pathname === '/contacts/upsert') {
      return jsonResponse(200, { new: false, contact: { id: 'contact-1' } });
    }
    if (method === 'GET' && parsed.pathname === '/contacts/contact-1') {
      return jsonResponse(200, {
        contact: {
          id: 'contact-1',
          firstName: 'Ada',
          lastName: 'Lovelace',
          email: 'ada.guide.test@example.com',
          tags: ['did | downloaded guide'],
          dnd: true,
          dndSettings: { Email: { status: 'active' } },
        },
      });
    }
    if (method === 'POST' && parsed.pathname === '/contacts/contact-1/tags') {
      return jsonResponse(200, { tags: body.tags });
    }
    if (method === 'POST' && parsed.pathname === '/contacts/contact-1/notes') {
      return jsonResponse(200, { note: { id: 'note-1' } });
    }
    if (method === 'GET' && parsed.pathname === '/opportunities/search') {
      const pipelineId = parsed.searchParams.get('pipeline_id');
      const contactId = parsed.searchParams.get('contact_id');
      const opportunities = cards.filter((card) => card.pipelineId === pipelineId && card.contactId === contactId);
      return jsonResponse(200, { opportunities, meta: { total: opportunities.length } });
    }
    if (method === 'PUT' && parsed.pathname.startsWith('/opportunities/')) {
      const id = parsed.pathname.slice('/opportunities/'.length);
      const card = cards.find((row) => row.id === id);
      if (card && body.pipelineStageId) card.pipelineStageId = body.pipelineStageId;
      return jsonResponse(200, { opportunity: card || { id } });
    }
    if (method === 'POST' && parsed.pathname === '/opportunities/') {
      const created = {
        id: `card-${cards.length + 1}`,
        contactId: body.contactId,
        pipelineId: body.pipelineId,
        pipelineStageId: body.pipelineStageId,
        status: body.status,
        monetaryValue: body.monetaryValue,
        name: body.name,
      };
      cards.push(created);
      return jsonResponse(200, { opportunity: created });
    }
    if (method === 'POST' && parsed.pathname === '/conversations/messages') {
      return jsonResponse(200, { messageId: 'msg-1' });
    }
    return jsonResponse(404, { message: `unmocked ${method} ${parsed.pathname}` });
  };
  return {
    calls,
    cards,
    restore() { global.fetch = original; },
  };
}

async function submit(body) {
  const res = {
    statusCode: 0,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    end(payload) { this.body = JSON.parse(payload); },
  };
  await handler({ method: 'POST', body }, res);
  return res;
}

function opportunityWrites(calls) {
  return calls.filter((call) => call.path.startsWith('/opportunities') && call.method !== 'GET');
}

test('a stage 6 card moves to stage 1 and keeps its value, status and owner', async () => {
  const mock = installMock({
    cards: [{
      id: 'opp-nurture',
      contactId: 'contact-1',
      pipelineId: PIPELINE_A,
      pipelineStageId: STAGE.nurture,
      status: 'open',
      monetaryValue: 250,
      assignedTo: 'owner-1',
      name: 'Ada Lovelace',
    }],
  });
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true, emailed: true });
    const writes = opportunityWrites(mock.calls);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].method, 'PUT');
    assert.equal(writes[0].path, '/opportunities/opp-nurture');
    assert.deepEqual(writes[0].body, { pipelineId: PIPELINE_A, pipelineStageId: STAGE.newLead });
    assert.equal(mock.cards[0].pipelineStageId, STAGE.newLead);
    assert.equal(mock.cards[0].monetaryValue, 250);
    assert.equal(mock.cards[0].status, 'open');
    assert.equal(mock.cards[0].assignedTo, 'owner-1');
    assert.equal(mock.calls.some((call) => call.method === 'PUT' && call.path.startsWith('/contacts/')), false);
    assert.equal(mock.calls.filter((call) => call.path === '/conversations/messages').length, 1);
    assert.equal(mock.calls.some((call) => call.path === '/contacts/contact-1/tags'), true);
    assert.equal(mock.calls.some((call) => call.path === '/contacts/contact-1/notes'), true);
  } finally {
    mock.restore();
  }
});

test('the PIN guide uses the same stage 6 move', async () => {
  const mock = installMock({
    cards: [{
      id: 'opp-pin',
      contactId: 'contact-1',
      pipelineId: PIPELINE_A,
      pipelineStageId: STAGE.nurture,
      status: 'open',
      monetaryValue: 0,
    }],
  });
  try {
    const res = await submit({
      variant: 'pin',
      name: 'Ada Lovelace',
      email: 'ada.guide.test@example.com',
      phone: '07123456789',
      marketing: true,
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.emailed, true);
    assert.equal(mock.cards[0].pipelineStageId, STAGE.newLead);
    const tagCall = mock.calls.find((call) => call.path === '/contacts/contact-1/tags');
    assert.ok(tagCall.body.tags.includes('source | pin'));
  } finally {
    mock.restore();
  }
});

test('a contact with no card gets one open stage 1 card valued at 0', async () => {
  const mock = installMock({ cards: [] });
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.emailed, true);
    const writes = opportunityWrites(mock.calls);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].method, 'POST');
    assert.equal(writes[0].body.pipelineId, PIPELINE_A);
    assert.equal(writes[0].body.pipelineStageId, STAGE.newLead);
    assert.equal(writes[0].body.status, 'open');
    assert.equal(writes[0].body.monetaryValue, 0);
    assert.equal(writes[0].body.name, 'Ada Lovelace');
    assert.equal(writes[0].body.contactId, 'contact-1');
    assert.equal(mock.cards.length, 1);
  } finally {
    mock.restore();
  }
});

for (const [label, stageId] of [
  ['stage 1', STAGE.newLead],
  ['stage 2', STAGE.webinar],
  ['stage 3', STAGE.afterWebinar],
  ['stage 4', STAGE.tasterBooked],
  ['stage 5', STAGE.afterTaster],
]) {
  test(`a card in ${label} is left alone`, async () => {
    const mock = installMock({
      cards: [{
        id: 'opp-active',
        contactId: 'contact-1',
        pipelineId: PIPELINE_A,
        pipelineStageId: stageId,
        status: 'open',
        monetaryValue: 0,
      }],
    });
    try {
      const res = await submit(guideBody());
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.emailed, true);
      assert.equal(opportunityWrites(mock.calls).length, 0);
      assert.equal(mock.cards.length, 1);
      assert.equal(mock.cards[0].pipelineStageId, stageId);
    } finally {
      mock.restore();
    }
  });
}

test('a pipeline B card is left alone', async () => {
  const mock = installMock({
    cards: [{
      id: 'opp-b',
      contactId: 'contact-1',
      pipelineId: PIPELINE_B,
      pipelineStageId: STAGE.paid,
      status: 'open',
      monetaryValue: 3600,
    }],
  });
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.equal(opportunityWrites(mock.calls).length, 0);
    assert.equal(mock.cards[0].pipelineStageId, STAGE.paid);
    assert.equal(mock.cards[0].monetaryValue, 3600);
  } finally {
    mock.restore();
  }
});

test('a pipeline B card is left alone even when a nurture card also exists', async () => {
  const mock = installMock({
    cards: [
      {
        id: 'opp-nurture',
        contactId: 'contact-1',
        pipelineId: PIPELINE_A,
        pipelineStageId: STAGE.nurture,
        status: 'open',
        monetaryValue: 0,
      },
      {
        id: 'opp-b',
        contactId: 'contact-1',
        pipelineId: PIPELINE_B,
        pipelineStageId: STAGE.paid,
        status: 'open',
        monetaryValue: 3600,
      },
    ],
  });
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.equal(opportunityWrites(mock.calls).length, 0);
    assert.equal(mock.cards[0].pipelineStageId, STAGE.nurture);
  } finally {
    mock.restore();
  }
});

test('a double submit creates only one card', async () => {
  const mock = installMock({ cards: [] });
  try {
    const [first, second] = await Promise.all([submit(guideBody()), submit(guideBody())]);
    assert.equal(first.statusCode, 200);
    assert.equal(second.statusCode, 200);
    assert.equal(first.body.emailed, true);
    assert.equal(second.body.emailed, true);
    const creates = opportunityWrites(mock.calls).filter((call) => call.method === 'POST');
    assert.equal(creates.length, 1);
    assert.equal(mock.cards.length, 1);
    assert.equal(mock.cards[0].pipelineStageId, STAGE.newLead);
  } finally {
    mock.restore();
  }
});

test('a pipeline search error still sends the guide and does not log the email', async () => {
  const mock = installMock({ failSearch: 'forbidden' });
  const errors = [];
  const original = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(' ')); };
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true, emailed: true });
    assert.equal(mock.calls.filter((call) => call.path === '/conversations/messages').length, 1);
    assert.equal(opportunityWrites(mock.calls).length, 0);
    const logged = errors.join('\n');
    assert.match(logged, /pipeline|scope|403|GHL/i);
    assert.equal(logged.includes('ada.guide.test@example.com'), false);
    assert.equal(logged.includes('Ada'), false);
    assert.equal(logged.includes('07123456789'), false);
  } finally {
    console.error = original;
    mock.restore();
  }
});

test('a pipeline timeout still sends the guide', async () => {
  const mock = installMock({ failSearch: 'timeout' });
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true, emailed: true });
    assert.equal(mock.calls.filter((call) => call.path === '/conversations/messages').length, 1);
    assert.equal(opportunityWrites(mock.calls).length, 0);
  } finally {
    mock.restore();
  }
});

test('a guide email failure still returns the guide link and does not error', async () => {
  const mock = installMock({
    failEmail: true,
    cards: [{
      id: 'opp-nurture',
      contactId: 'contact-1',
      pipelineId: PIPELINE_A,
      pipelineStageId: STAGE.nurture,
      status: 'open',
      monetaryValue: 0,
    }],
  });
  try {
    const res = await submit(guideBody());
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.emailed, undefined);
    assert.match(res.body.guideUrl, /^https:\/\//);
    assert.equal(mock.cards[0].pipelineStageId, STAGE.newLead);
  } finally {
    mock.restore();
  }
});

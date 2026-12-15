// One place for the Children's Homes Investor Programme sub-account.
// Override any value with an environment variable. Do not copy these IDs elsewhere.

const DEFAULT_TEST_EMAIL = 'ghl-connection-test@tiin.co.uk';

function pipelineA() {
  return {
    id: process.env.GHL_PIPELINE_A_ID || 'WGAA9fTQN5IIkx3fvr4Z',
    newLead: process.env.GHL_STAGE_A_NEW_LEAD || '03ca7098-103b-44e4-a077-e90acafb0d67',
    webinarRegistered: process.env.GHL_STAGE_A_WEBINAR || '03cf2754-9744-4d6a-9341-3d44c8e6be9e',
    afterWebinar: process.env.GHL_STAGE_A_AFTER_WEBINAR || '4de84f74-1d96-4bae-ae52-23d37523b1ce',
    tasterBooked: process.env.GHL_STAGE_A_TASTER_BOOKED || '996262b9-abf9-499a-9125-46c8a6347539',
    afterTaster: process.env.GHL_STAGE_A_AFTER_TASTER || '1b64929e-01b8-4024-a038-cb840c08f215',
    nurture: process.env.GHL_STAGE_A_NURTURE || '0624474c-7b88-40ca-a5e6-c5d18596e4d7',
  };
}

function pipelineB() {
  return {
    id: process.env.GHL_PIPELINE_B_ID || 'yhMvqEhioUUhMEXp768U',
    paid: process.env.GHL_STAGE_B_PAID || 'd9c97361-3cae-4288-8e82-77beebdd6285',
    callBooked: process.env.GHL_STAGE_B_CALL_BOOKED || 'a7311fe2-ba9a-47ed-bfac-96cbdeba3570',
    callDone: process.env.GHL_STAGE_B_CALL_DONE || '05fb6757-0473-474c-b7f7-bb6e8c58e409',
    accepted: process.env.GHL_STAGE_B_ACCEPTED || '14a5d8c4-6d8b-461f-a9fb-49bdde56fabc',
    enrolled: process.env.GHL_STAGE_B_ENROLLED || '9def9f66-181a-43bd-ab8a-c65f30d40f1f',
    notGoingAhead: process.env.GHL_STAGE_B_NOT_GOING_AHEAD || '2863428f-409e-42be-8aa8-58a920ceca8c',
  };
}

// leave | won | delete. Anything else is leave.
function aCardOn250() {
  const value = String(process.env.A_CARD_ON_250 || 'leave').trim().toLowerCase();
  if (value === 'won' || value === 'delete' || value === 'leave') return value;
  return 'leave';
}

const ALWAYS_TEST_EMAILS = ['systems@inkfishgroup.com'];

function testEmails() {
  const list = String(process.env.GHL_TEST_EMAIL || DEFAULT_TEST_EMAIL)
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return [...new Set([...list, ...ALWAYS_TEST_EMAILS])];
}

function isTestContact(email) {
  const list = testEmails();
  if (list.includes('*')) return true;
  return list.includes(String(email || '').trim().toLowerCase());
}

module.exports = {
  DEFAULT_TEST_EMAIL,
  pipelineA,
  pipelineB,
  aCardOn250,
  testEmails,
  isTestContact,
};

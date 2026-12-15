// Places left for the 13 and 14 February 2027 Boardroom.
// Eight seats in total. Three were sold offline, so the website can sell five.
// Online places are the successful Stripe payments tagged with this event.

const BOARDROOM_EVENT_ID = 'boardroom-2027-02-13';
const BOARDROOM_EVENT_LABEL = '2-Day Foundations Boardroom';
const BOARDROOM_EVENT_DATES = '13th & 14th Feb 2027';
const CAPACITY = 8;
const OFFLINE_SOLD = 3;
const ONLINE_CAP = CAPACITY - OFFLINE_SOLD;
const CACHE_MS = 15000;
const COUNT_SINCE = Math.floor(Date.UTC(2026, 11, 1) / 1000);
const PIN1000_CODE = 'PIN1000';
const PIN1000_PROMO_ID = 'promo_1UmVqURRCdHnOqgknHZCudf9';

let cache = { at: 0, value: null };

function placesFromCount(onlinePaid) {
  const paid = Math.max(0, Math.floor(Number(onlinePaid) || 0));
  const placesLeft = Math.max(0, ONLINE_CAP - paid);
  return {
    capacity: CAPACITY,
    offlineSold: OFFLINE_SOLD,
    onlineCap: ONLINE_CAP,
    onlinePaid: paid,
    placesLeft,
    booked: CAPACITY - placesLeft,
    soldOut: placesLeft === 0,
    oversold: paid > ONLINE_CAP,
  };
}

function placesLabel(state) {
  if (!state || state.soldOut) return 'Sold out';
  return `Only ${state.placesLeft} of ${state.capacity} places left`;
}

function countsAsPlace(intent) {
  if (!intent || intent.status !== 'succeeded') return false;
  const event = intent.metadata && intent.metadata.event;
  if (event !== BOARDROOM_EVENT_ID) return false;
  const charge = intent.latest_charge;
  if (charge && typeof charge === 'object') {
    if (charge.refunded === true) return false;
    if (charge.amount > 0 && charge.amount_refunded >= charge.amount) return false;
  }
  return true;
}

async function pagePaymentIntents(stripe, expandCharge) {
  let count = 0;
  let startingAfter;
  for (let page = 0; page < 20; page += 1) {
    const list = await stripe.paymentIntents.list({
      limit: 100,
      created: { gte: COUNT_SINCE },
      ...(expandCharge ? { expand: ['data.latest_charge'] } : {}),
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const rows = (list && list.data) || [];
    rows.forEach((intent) => {
      if (countsAsPlace(intent)) count += 1;
    });
    if (!list || !list.has_more || !rows.length) break;
    startingAfter = rows[rows.length - 1].id;
  }
  return count;
}

async function countFromList(stripe) {
  try {
    return await pagePaymentIntents(stripe, true);
  } catch (err) {
    console.error('[boardroom] list', err.message);
    return pagePaymentIntents(stripe, false);
  }
}

async function countFromSearch(stripe) {
  if (!stripe.paymentIntents || typeof stripe.paymentIntents.search !== 'function') return null;
  let count = 0;
  let page;
  for (let i = 0; i < 10; i += 1) {
    const res = await stripe.paymentIntents.search({
      query: `status:"succeeded" AND metadata["event"]:"${BOARDROOM_EVENT_ID}"`,
      limit: 100,
      ...(page ? { page } : {}),
    });
    const rows = (res && res.data) || [];
    rows.forEach((intent) => {
      if (countsAsPlace(intent)) count += 1;
    });
    if (!res || !res.has_more || !res.next_page) break;
    page = res.next_page;
  }
  return count;
}

function clearAvailabilityCache() {
  cache = { at: 0, value: null };
}

async function loadAvailability(stripe, options = {}) {
  const fresh = !!(options && options.fresh);
  const now = Date.now();
  if (!fresh && cache.value && (now - cache.at) < CACHE_MS) {
    return { ...cache.value, cached: true };
  }
  if (!stripe) return { error: 'Places cannot be checked right now.' };

  let fromList = null;
  let fromSearch = null;
  try {
    fromList = await countFromList(stripe);
  } catch (err) {
    console.error('[boardroom] list failed', err.message);
  }
  try {
    fromSearch = await countFromSearch(stripe);
  } catch (err) {
    console.error('[boardroom] search failed', err.message);
  }
  if (fromList == null && fromSearch == null) {
    return { error: 'Places cannot be checked right now.' };
  }
  const onlinePaid = fromList == null
    ? fromSearch
    : (fromSearch == null ? fromList : Math.max(fromList, fromSearch));
  const state = {
    ...placesFromCount(onlinePaid),
    event: BOARDROOM_EVENT_ID,
    dates: BOARDROOM_EVENT_DATES,
    cached: false,
  };
  state.placesLabel = placesLabel(state);
  cache = { at: now, value: state };
  return state;
}

async function reviewSucceededPayment(stripe, intent) {
  const meta = (intent && intent.metadata) || {};
  if (String(meta.product || '') !== 'boardroom') return { applies: false };
  if (String(meta.event || '') !== BOARDROOM_EVENT_ID) return { applies: false };
  const availability = await loadAvailability(stripe, { fresh: true });
  if (availability.error) return { applies: true, error: availability.error };
  return { applies: true, oversold: !!availability.oversold, availability };
}

module.exports = {
  BOARDROOM_EVENT_ID,
  BOARDROOM_EVENT_LABEL,
  BOARDROOM_EVENT_DATES,
  CAPACITY,
  OFFLINE_SOLD,
  ONLINE_CAP,
  CACHE_MS,
  PIN1000_CODE,
  PIN1000_PROMO_ID,
  placesFromCount,
  placesLabel,
  countsAsPlace,
  loadAvailability,
  clearAvailabilityCache,
  reviewSucceededPayment,
};

const { stripeClient, json } = require('../lib/stripe');
const { syncPaidContact, applyRefund, alertSupport } = require('../lib/ghl');
const { reviewSucceededPayment } = require('../lib/boardroom-availability');

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function fullyRefunded(charge) {
  if (!charge) return false;
  if (charge.refunded === true) return true;
  return charge.amount > 0 && charge.amount_refunded >= charge.amount;
}

async function refundContext(stripe, charge) {
  let email = (charge.billing_details && charge.billing_details.email)
    || charge.receipt_email
    || '';
  let phone = (charge.billing_details && charge.billing_details.phone) || '';
  let meta = {};
  if (charge.payment_intent) {
    const intent = await stripe.paymentIntents.retrieve(charge.payment_intent);
    meta = { ...(intent.metadata || {}) };
    email = email || meta.email || intent.receipt_email || '';
    phone = phone || meta.phone || '';
  }
  if (email && !meta.email) meta.email = email;
  if (phone && !meta.phone) meta.phone = phone;
  return { meta };
}

function crmFailure(res, err) {
  if (err && err.permanent) return json(res, 200, { received: true });
  return json(res, 500, { error: 'CRM sync failed. Stripe will retry.' });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return json(res, 405, { error: 'Method not allowed' });
  }

  const stripe = stripeClient();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) {
    return json(res, 503, { error: 'Webhook is not configured.' });
  }

  const raw = await readRawBody(req);
  const signature = req.headers['stripe-signature'];

  let event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, secret);
  } catch (err) {
    console.error('[webhook] signature', err.message);
    return json(res, 400, { error: 'Invalid signature.' });
  }

  try {
    if (event.type === 'payment_intent.succeeded') {
      const intent = event.data.object;
      try {
        const cap = await reviewSucceededPayment(stripe, intent);
        if (cap.oversold) {
          if (intent.metadata) intent.metadata.oversold = 'true';
          alertSupport(`Boardroom place cap exceeded by payment ${intent.id}. Review before confirming the seat.`);
        }
      } catch (err) {
        console.error('[webhook] boardroom cap', err.message);
      }
      await syncPaidContact(intent, event.livemode, { stripeEventId: event.id });
    } else if (event.type === 'charge.refunded') {
      const charge = event.data.object;
      if (!fullyRefunded(charge)) {
        console.log(JSON.stringify({
          source: 'ghl',
          stripeEventId: event.id,
          contactId: null,
          tagsAdded: [],
          tagsRemoved: [],
          cardStage: 'skipped-partial-refund',
        }));
      } else {
        const { meta } = await refundContext(stripe, charge);
        await applyRefund({
          meta,
          livemode: event.livemode,
          stripeEventId: event.id,
          amountPence: charge.amount_refunded || charge.amount,
        });
      }
    } else if (event.type === 'payment_intent.payment_failed') {
      console.log(JSON.stringify({
        source: 'ghl',
        stripeEventId: event.id,
        contactId: null,
        tagsAdded: [],
        tagsRemoved: [],
        cardStage: 'payment-failed-not-synced',
      }));
    }
  } catch (err) {
    return crmFailure(res, err);
  }

  return json(res, 200, { received: true });
};

module.exports.config = {
  api: { bodyParser: false },
};

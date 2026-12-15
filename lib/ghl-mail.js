const fs = require('fs');
const path = require('path');
const { isPinSource } = require('./pin-source');

const ZONE = 'Europe/London';

function esc(value) {
  return String(value || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function httpsUrl(value) {
  const url = String(value || '').trim();
  return /^https:\/\/\S+$/i.test(url) ? url : '';
}

function sessionDate(meta) {
  const value = String((meta && meta.session) || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
}

function sessionLabel(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function shiftDate(dateStr, days) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function londonUnix(dateStr, hour, minute) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  for (let i = 0; i < 4; i += 1) {
    const map = {};
    fmt.formatToParts(new Date(guess)).forEach((part) => {
      map[part.type] = part.value;
    });
    const got = Date.UTC(+map.year, +map.month - 1, +map.day, +map.hour, +map.minute);
    const diff = wanted - got;
    if (diff === 0) return Math.floor(guess / 1000);
    guess += diff;
  }
  return Math.floor(guess / 1000);
}

function todayLondon(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function fill(file, values) {
  let html = fs.readFileSync(path.join(__dirname, 'emails', file), 'utf8');
  Object.entries(values).forEach(([key, value]) => {
    html = html.split(key).join(value);
  });
  return html;
}

function valuesFor(meta, extras) {
  const firstName = String((meta && meta.firstName) || '').trim();
  return {
    '{{contact.first_name}}': esc(firstName || 'there'),
    '{{custom_values.taster_date}}': esc(extras.dateLabel || ''),
    '{{custom_values.zoom_link}}': esc(extras.zoom || ''),
    '{{custom_values.booking_link}}': esc(extras.booking || ''),
    '{{custom_values.support_phone}}': esc(process.env.GHL_SUPPORT_PHONE || '07931 781215'),
    '{{unsubscribe_url}}': 'mailto:support@tiin.co.uk?subject=Unsubscribe',
  };
}

function subjectFor(text, livemode) {
  return livemode ? text : `[test] ${text}`;
}

function stillAhead(unix, nowSeconds) {
  return unix > nowSeconds + 120;
}

function message(label, subject, file, values, sendAt) {
  const item = { label, subject, html: fill(file, values) };
  if (sendAt) item.sendAt = sendAt;
  return item;
}

function tasterMails(meta, livemode, now = new Date()) {
  const date = sessionDate(meta);
  const zoom = httpsUrl(process.env.GHL_ZOOM_LINK);
  if (!date) return { skipped: 'missing-session-date', messages: [] };
  if (!zoom) return { skipped: 'missing-zoom-link', messages: [] };

  const label = sessionLabel(date);
  const values = valuesFor(meta, { dateLabel: label, zoom });
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const messages = [
    message(
      'taster-confirm',
      subjectFor(`Your taster seat is confirmed — ${label}`, livemode),
      'taster-confirm.html',
      values,
    ),
  ];

  if (todayLondon(now) === date) {
    messages.push(message(
      'taster-same-day',
      subjectFor("Your Zoom link for today's taster", livemode),
      'taster-same-day.html',
      values,
    ));
  }

  const reminders = [
    ['taster-7-day', `Your taster is one week away — ${label}`, 'taster-7-day.html', shiftDate(date, -7), 9, 0],
    ['taster-1-day', `Your taster is tomorrow — ${label}`, 'taster-1-day.html', shiftDate(date, -1), 9, 0],
    ['taster-1-hour', 'Your taster starts in one hour', 'taster-1-hour.html', date, 12, 0],
  ];
  reminders.forEach(([id, subject, file, day, hour, minute]) => {
    const sendAt = londonUnix(day, hour, minute);
    if (stillAhead(sendAt, nowSeconds)) {
      messages.push(message(id, subjectFor(subject, livemode), file, values, sendAt));
    }
  });

  return { skipped: '', messages };
}

function depositMails(meta, livemode) {
  const booking = httpsUrl(process.env.GHL_CALL_BOOKING_LINK);
  if (!booking) return { skipped: 'missing-booking-link', messages: [] };
  const values = valuesFor(meta, { booking });
  return {
    skipped: '',
    messages: [
      message(
        'deposit-confirm',
        subjectFor('Your Programme deposit is confirmed — book your call', livemode),
        'deposit-confirm.html',
        values,
      ),
    ],
  };
}

function pounds(amountPence) {
  const amount = Number(amountPence);
  if (!Number.isFinite(amount) || amount <= 0) return '';
  const poundsValue = amount / 100;
  return Number.isInteger(poundsValue) ? String(poundsValue) : poundsValue.toFixed(2);
}

function tasterRefundMails(meta, livemode, amountPence) {
  const amount = pounds(amountPence);
  if (!amount) return { skipped: 'missing-refund-amount', messages: [] };
  const values = valuesFor(meta, {});
  const rendered = message(
    'refund-confirm',
    subjectFor('Your taster refund is being processed', livemode),
    'refund-confirm.html',
    values,
  );
  rendered.html = rendered.html.split('&pound;149').join(`&pound;${amount}`).split('£149').join(`£${amount}`);
  return { skipped: '', messages: [rendered] };
}

function boardroomStaffMail(meta, livemode) {
  const record = meta || {};
  const name = esc([record.firstName, record.lastName].filter(Boolean).join(' ').trim() || 'A delegate');
  const amount = record.price_inc_vat ? `&pound;${esc(record.price_inc_vat)}` : 'the full fee';
  const oversold = String(record.oversold) === 'true';
  const fromPin = isPinSource(record)
    ? '<p style="margin:0 0 12px;font-family:\'Helvetica Neue\',Helvetica,Arial,sans-serif;font-size:15px;line-height:24px;color:#101A5A;"><strong>This booking is from PIN page.</strong></p>'
    : '';
  const voucher = record.promoCode
    ? `<p style="margin:0 0 12px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:15px;line-height:24px;color:#3A3D48;">Voucher applied: ${esc(record.promoCode)}</p>`
    : '';
  const subject = subjectFor(
    oversold
      ? 'Boardroom booking is over the place cap'
      : 'New Boardroom booking — 13th & 14th Feb 2027',
    livemode,
  );
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"></head><body style="margin:0;padding:24px;background:#F7F5EF;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:8px;overflow:hidden;">
<div style="background:#101A5A;padding:18px 24px;color:#FECF67;font-weight:700;letter-spacing:.08em;text-transform:uppercase;font-size:13px;">Thrive Impact Investors Network</div>
<div style="padding:24px;color:#101A5A;">
<p style="margin:0 0 12px;font-size:16px;line-height:24px;">${oversold ? '<strong>This payment is over the five online places. Please review it before confirming the seat.</strong>' : 'A place has been paid in full.'}</p>
${fromPin}
<p style="margin:0 0 12px;font-size:15px;line-height:24px;"><strong>${name}</strong><br>${esc(record.email)}<br>${esc(record.phone)}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:24px;">2-Day Foundations Boardroom<br>13th &amp; 14th Feb 2027<br>Forder House, 1 Trafalgar Court, Brighton BN1 4FB</p>
<p style="margin:0 0 12px;font-size:15px;line-height:24px;">Amount paid, including VAT: ${amount}</p>
${voucher}
</div></div></body></html>`;
  return { subject, html };
}

module.exports = {
  tasterMails,
  depositMails,
  tasterRefundMails,
  boardroomStaffMail,
  londonUnix,
  sessionLabel,
};

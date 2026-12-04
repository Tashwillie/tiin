const GUIDE_URL = 'https://www.tiin.co.uk/assets/responsible-investors-guide.pdf';
const BOARDROOM_URL = 'https://www.tiin.co.uk/investor-programme';

function emailConfigured() {
  return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

function guideMessage(details) {
  const firstName = String(details.firstName || '').trim() || 'there';
  const text = [
    `Hello ${firstName},`,
    '',
    'Thank you for downloading the Responsible Investor\'s Guide.',
    `You can open it here: ${GUIDE_URL}`,
    '',
    'When you want to go further, the 2-Day Foundations Boardroom is on Sat 6 and Sun 7 Feb 2027:',
    BOARDROOM_URL,
    '',
    'Thrive Impact Investors Network',
    'support@tiin.co.uk',
  ].join('\n');
  return {
    to: String(details.email || '').trim(),
    subject: 'Your free guide from Thrive Impact Investors Network',
    text,
  };
}

async function sendViaResend(message) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [message.to],
      subject: message.subject,
      text: message.text,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.message || `Email provider returned ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return { sent: true, id: body.id || '' };
}

async function sendEmail(message) {
  if (!message || !message.to) return { sent: false, reason: 'missing_recipient' };
  if (!emailConfigured()) return { sent: false, reason: 'not_configured' };
  return sendViaResend(message);
}

module.exports = {
  GUIDE_URL,
  BOARDROOM_URL,
  emailConfigured,
  guideMessage,
  sendEmail,
};

function isPinPage(value) {
  const page = String(value || '')
    .trim()
    .toLowerCase()
    .split('?')[0]
    .split('#')[0]
    .replace(/\/+$/, '');
  return page === '/pinguide';
}

function isPinSource(record) {
  if (!record) return false;
  if (String(record.variant || '').trim().toLowerCase() === 'pin') return true;
  if (String(record.source || '').trim().toLowerCase() === 'pin') return true;
  return isPinPage(record.landing_page);
}

module.exports = {
  isPinPage,
  isPinSource,
};

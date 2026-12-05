const ORIGIN = 'https://foodhub.on2go.ca';
const MARKETPLACE_TICKET = /^\/ticket\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const DIRECT_TICKET = /^\/ticket\/direct\/dir_[A-Za-z0-9_]+$/;

function isHubUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === ORIGIN && !url.username && !url.password;
  } catch {
    return false;
  }
}

function orderTicket(value) {
  if (!isHubUrl(value)) return null;
  const url = new URL(value);
  const { pathname } = url;
  if ((!MARKETPLACE_TICKET.test(pathname) && !DIRECT_TICKET.test(pathname)) || url.hash || value !== url.href) return null;
  const options = url.searchParams;
  const keys = [...options.keys()];
  if (new Set(keys).size !== keys.length || keys.some((key) => key !== 'autoprint' && key !== 'copy')) return null;
  const copy = options.get('copy');
  const autoprint = options.get('autoprint');
  if (copy !== null && copy !== 'DUP' && copy !== 'RPR') return null;
  if (autoprint !== null && autoprint !== '0' && autoprint !== '1') return null;
  return { url: url.href, key: JSON.stringify([pathname, copy, autoprint !== '0']) };
}

module.exports = { ORIGIN, isHubUrl, orderTicket };

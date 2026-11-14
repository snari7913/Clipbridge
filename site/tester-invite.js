export function normalizeTesterToken(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value) ? value.toLowerCase() : null;
}
export function readTesterToken(hash) {
  return normalizeTesterToken(new URLSearchParams(hash.replace(/^#/, '')).get('tester'));
}
export function testerInviteUrl(value, inviteId) {
  const token = normalizeTesterToken(value);
  if (!token) throw new Error('invalid_invite');
  const id=typeof inviteId==='string'&&/^[0-9a-f-]{36}$/i.test(inviteId)?`?id=${inviteId}`:'';
  return `https://clipbridge.duckdns.org/invite/${id}#tester=${token}`;
}
export function desktopTesterInviteUrl(value) {
  const token = normalizeTesterToken(value);
  if (!token) throw new Error('invalid_invite');
  return `clipbridge://tester/invite#tester=${token}`;
}
export function readDesktopTesterInvite(url) {
  if (url.protocol !== 'clipbridge:' || url.hostname !== 'tester' || url.pathname !== '/invite') return null;
  return readTesterToken(url.hash);
}
export function isMobileDevice(device) {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(device.userAgent || '')
    || (device.platform === 'MacIntel' && device.maxTouchPoints > 1);
}
export function legacyInviteRedirect(location, device) {
  const token = readTesterToken(location.hash);
  if (!token || (!isMobileDevice(device) && new URLSearchParams(location.search).get('enroll') === 'web')) return null;
  return `/invite/#tester=${token}`;
}

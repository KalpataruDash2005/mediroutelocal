export function formatTime(iso) {
  if (!iso) return 'not recorded';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'not recorded';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

export function humanize(value) {
  if (!value) return '';
  const text = String(value).replace(/[_.]+/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatDistance(km) {
  return typeof km === 'number' ? `${km.toFixed(1)} km` : 'unavailable';
}

export function formatEta(minutes) {
  return typeof minutes === 'number' ? `${Math.round(minutes)} min` : 'unavailable';
}

export function byteLength(text) {
  return new TextEncoder().encode(text).length;
}

export function newIdempotencyKey() {
  // crypto.randomUUID only exists in secure contexts; getRandomValues works everywhere.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

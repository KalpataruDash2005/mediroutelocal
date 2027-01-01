import { formatTime, humanize } from './format.js';

/**
 * Describes a facility's availability for display. Only `fresh` is ever presented as current;
 * anything else is explicitly "not confirmed" with its source and last-confirmed time.
 */
export function describeAvailability(availability) {
  const { state, status, source, reportedAt } = availability ?? {};
  const statusText = status && status !== 'unknown' ? humanize(status) : 'Unknown';
  const origin = `Source: ${source || 'none'}. Last confirmed: ${reportedAt ? formatTime(reportedAt) : 'never'}.`;

  if (state === 'fresh') {
    const icons = { accepting: '✓', limited: '!', not_accepting: '✕' };
    return {
      tone: { accepting: 'good', limited: 'warn', not_accepting: 'bad' }[status] ?? 'muted',
      icon: icons[status] ?? '?',
      label: `Reported ${statusText.toLowerCase()} (current report)`,
      origin
    };
  }
  if (state === 'stale') {
    return {
      tone: status === 'not_accepting' ? 'bad' : 'warn',
      icon: status === 'not_accepting' ? '✕' : '!',
      label: `Not confirmed (stale). Last report: ${statusText.toLowerCase()}`,
      origin
    };
  }
  return { tone: 'muted', icon: '?', label: 'Not confirmed (unknown)', origin };
}

/** Short badge for a hospital card. Only a fresh report is shown as current. */
export function cardBadge(availability) {
  const { state, status, openBays } = availability ?? {};
  const bays = typeof openBays === 'number' ? ` · ${openBays} Bays` : '';
  const words = {
    accepting: 'Available',
    limited: 'Limited',
    not_accepting: 'At Capacity / Divert'
  };
  if (state === 'fresh' && words[status]) {
    const tone = { accepting: 'good', limited: 'warn', not_accepting: 'bad' }[status];
    return { tone, text: status === 'not_accepting' ? words[status] : words[status] + bays };
  }
  if (state === 'stale') {
    const last = words[status] ?? 'Unknown';
    return {
      tone: status === 'not_accepting' ? 'bad' : 'muted',
      text: `Not confirmed (stale) · last: ${last}`
    };
  }
  return { tone: 'muted', text: 'Unknown · Not confirmed' };
}

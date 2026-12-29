import { post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import {
  INPUT,
  MUTED,
  badge,
  button,
  empty,
  errorSlot,
  field,
  runAction,
  select
} from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { formatTime, humanize } from '../utils/format.js';
import { canEditIncident, isClosed } from '../utils/incident.js';
import { can } from '../utils/roles.js';

const TONE = { accepted: 'good', pending: 'warn', declined: 'bad', withdrawn: 'bad' };

const responseLine = (response) =>
  h(
    'p',
    { class: MUTED },
    `${humanize(response.decision)} · ${formatTime(response.respondedAt)} · ` +
      (response.responderName
        ? `${response.responderName} by ${humanize(response.channel).toLowerCase()}, recorded by ${response.responder.fullName}`
        : `${response.responder.fullName} (hospital portal)`) +
      (response.reason ? ` · ${response.reason}` : '')
  );

/** Records the answer a hospital gave by phone, radio or in person. */
function recordForm(request, reconfirm, reload) {
  const key = (name) => `${name}-${request.id}`;
  const decisions =
    request.status === 'pending'
      ? [
          ['accept', 'Hospital accepts'],
          ['decline', 'Hospital declines']
        ]
      : [
          ...(reconfirm ? [['accept', 'Hospital confirms again']] : []),
          ['withdraw', 'Hospital withdraws acceptance']
        ];
  const decision = select({ 'data-key': key('decision') }, decisions);
  const responder = h('input', {
    class: INPUT,
    required: true,
    maxlength: 200,
    'data-key': key('responder')
  });
  const channel = select({ 'data-key': key('channel') }, [
    ['phone', 'Phone'],
    ['radio', 'Radio'],
    ['in_person', 'In person']
  ]);
  const reason = h('input', { class: INPUT, maxlength: 500, 'data-key': key('reason') });
  const slot = errorSlot(key('error'));
  const submit = button('Record answer', null);
  const form = h(
    'form',
    { class: 'grid grid-cols-1 sm:grid-cols-2 gap-2' },
    field('Answer', decision),
    field('Responder name', responder),
    field('Channel', channel),
    field('Reason (needed unless accepting)', reason),
    slot,
    submit
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    runAction(submit, slot, async () => {
      const text = reason.value.trim();
      if (decision.value !== 'accept' && !text) throw new Error('A reason is required.');
      await post(paths.receivingResponses, {
        receivingRequestId: request.id,
        decision: decision.value,
        responderName: responder.value.trim(),
        channel: channel.value,
        ...(text && { reason: text })
      });
      form.reset();
      await reload();
    });
  });
  return h(
    'details',
    { 'data-key': key('record') },
    h('summary', { class: 'text-body-sm underline cursor-pointer' }, 'Record hospital answer'),
    form
  );
}

/** A refusal can be asked about again, with a written reason; the old answer stays on record. */
function askAgain(incident, request, reload) {
  const slot = errorSlot(`again-${request.id}`);
  return [
    button(
      `Ask ${request.facility.name} again`,
      async (event) => {
        const trigger = event.currentTarget;
        const answer = await confirmDialog({
          title: 'Ask again',
          message: `${request.facility.name} will have to accept again.`,
          confirmLabel: 'Send request',
          reasonLabel: 'Reason for asking again',
          reasonRequired: true
        });
        if (!answer) return;
        await runAction(trigger, slot, async () => {
          await post(paths.receivingRequests(incident.id), {
            facilityIds: [request.facility.id],
            reaskReason: answer.reason
          });
          await reload();
        });
      },
      { variant: 'link' }
    ),
    slot
  ];
}

export function renderRequests({ incident, user, reload }, card) {
  const changed = incident.alerts.some((a) => a.code === 'REQUIREMENTS_CHANGED');
  const canAsk = canEditIncident(incident.status) && can(user, 'receiving:request');
  // Newest first: only the latest request to a hospital can be asked about again.
  const latest = new Set(
    incident.receivingRequests
      .filter((r) => ['pending', 'accepted', 'declined', 'withdrawn'].includes(r.status))
      .filter((r, i, all) => all.findIndex((o) => o.facility.id === r.facility.id) === i)
      .map((r) => r.id)
  );
  const canRecord = can(user, 'receiving:record') && !isClosed(incident.status);
  return card(
    'Receiving requests',
    incident.receivingRequests.length === 0 && empty('No requests sent.'),
    incident.receivingRequests.map((request) =>
      h(
        'div',
        { class: 'border border-border rounded p-3 flex flex-col gap-1' },
        h(
          'p',
          { class: 'flex items-center justify-between gap-2' },
          h('span', { class: 'text-title-sm' }, request.facility.name),
          badge(humanize(request.status), TONE[request.status])
        ),
        h(
          'p',
          { class: MUTED },
          `Sent ${formatTime(request.requestedAt)} · expires ${formatTime(request.expiresAt)}`
        ),
        request.responses.map(responseLine),
        canRecord &&
          ['pending', 'accepted'].includes(request.status) &&
          recordForm(request, changed && request.facility.id === incident.destination?.id, reload),
        canAsk &&
          latest.has(request.id) &&
          ['declined', 'withdrawn'].includes(request.status) &&
          askAgain(incident, request, reload)
      )
    )
  );
}

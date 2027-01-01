import { post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import {
  MUTED,
  badge,
  button,
  checkbox,
  empty,
  errorSlot,
  runAction,
  select
} from '../ui/components.js';
import { describeAvailability } from '../utils/availability.js';
import { formatDistance, formatEta, formatTime, humanize } from '../utils/format.js';
import { canEditIncident, hasOpenRequest } from '../utils/incident.js';
import { can } from '../utils/roles.js';

function rankedItem(entry, box) {
  const availability = describeAvailability(entry.availability);
  return h(
    'li',
    { class: 'border border-border rounded p-3 flex flex-col gap-1' },
    h(
      'label',
      { class: 'flex items-center gap-2 text-title-sm' },
      box,
      `${entry.rank}. ${entry.name}`
    ),
    h(
      'p',
      { class: 'text-body-sm' },
      `${formatDistance(entry.distanceKm)} · ${formatEta(entry.etaMinutes)}`
    ),
    h(
      'p',
      { class: 'flex flex-wrap gap-2' },
      badge(availability.label, availability.tone),
      badge(
        `Receiving: ${humanize(entry.receivingStatus)}`,
        entry.receivingStatus === 'accepted' ? 'good' : 'muted'
      )
    ),
    h('p', { class: MUTED }, availability.origin),
    h(
      'ul',
      { class: `${MUTED} list-disc pl-5` },
      entry.explanation.map((line) => h('li', null, line))
    )
  );
}

export function renderRecommendation({ incident, recommendation, user, reload }, card) {
  const editable = canEditIncident(incident.status);
  const slot = errorSlot('recommendation-error');
  const objective = select({ 'data-key': 'objective', 'aria-label': 'Rank by' }, [
    ['eta', 'Rank by time'],
    ['distance', 'Rank by distance']
  ]);
  const run =
    editable &&
    can(user, 'recommendation:run') &&
    h(
      'div',
      { class: 'flex gap-2' },
      objective,
      button('Rank hospitals', (event) =>
        runAction(event.currentTarget, slot, async () => {
          await post(paths.recommendations(incident.id), { objective: objective.value });
          await reload();
        })
      )
    );

  if (!recommendation) {
    return card('Hospital ranking', empty('No ranking yet.'), run, slot);
  }

  const canRequest = editable && can(user, 'receiving:request');
  const boxes = recommendation.ranked.map((entry) => {
    const open = hasOpenRequest(incident, entry.facilityId);
    return {
      entry,
      input: checkbox(false, {
        'data-key': `pick-${entry.facilityId}`,
        disabled: open || !canRequest,
        'aria-label': `Request ${entry.name}`
      })
    };
  });

  return card(
    'Hospital ranking',
    h(
      'p',
      { class: MUTED },
      `${recommendation.message} Ranked ${formatTime(recommendation.createdAt)} by ${recommendation.routeProvider.type === 'road' ? 'road route, without live traffic' : 'straight-line estimate, not a road route'}.`
    ),
    run,
    h(
      'ol',
      { class: 'flex flex-col gap-2' },
      boxes.map(({ entry, input }) => rankedItem(entry, input))
    ),
    canRequest &&
      boxes.length > 0 &&
      button(
        'Send receiving requests',
        (event) =>
          runAction(event.currentTarget, slot, async () => {
            const facilityIds = boxes.filter((b) => b.input.checked).map((b) => b.entry.facilityId);
            if (!facilityIds.length) throw new Error('Choose at least one hospital.');
            await post(paths.receivingRequests(incident.id), { facilityIds });
            await reload();
          }),
        { variant: 'primary' }
      ),
    slot,
    recommendation.excluded.length > 0 &&
      h(
        'details',
        { 'data-key': 'excluded', class: 'text-body-sm' },
        h('summary', null, `Excluded hospitals (${recommendation.excluded.length})`),
        recommendation.excluded.map((entry) =>
          h(
            'p',
            { class: 'mt-1' },
            h('span', { class: 'font-medium' }, `${entry.name}: `),
            entry.reasons.map((r) => r.message).join(' ')
          )
        )
      ),
    h(
      'details',
      { 'data-key': 'assumptions', class: MUTED },
      h('summary', null, 'Assumptions'),
      recommendation.assumptions.map((line) => h('p', null, line))
    )
  );
}

import { get } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import { POLL_MS } from '../lib/page.js';
import { badge, empty } from '../ui/components.js';
import { humanize } from '../utils/format.js';
import { statusLabel } from '../utils/incident.js';
import { newestRanking } from '../utils/ranking.js';
import { can } from '../utils/roles.js';
import { renderIncident } from './incidentView.js';
import { mountNewIncident } from './newIncident.js';
import { tracked } from './sync.js';

const byId = (id) => document.getElementById(id);

export function mountPatient(page, user) {
  let selected = null;
  let detailPage = null;
  let lastList = [];
  let catalog = [];
  // The last ranking this page was given, shown even if the document store cannot return it.
  const rankings = new Map();
  get(paths.capabilities)
    .then((list) => {
      catalog = list;
    })
    .catch(() => {});

  const detail = byId('incident-detail');
  detail.replaceChildren(empty('Select an incident, or create one.'));

  function card(incident) {
    const active = incident.id === selected;
    return h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(active),
        class: `text-left bg-surface border rounded-md p-4 shadow-sm flex flex-col gap-1 ${active ? 'border-primary ring-2 ring-primary' : 'border-border'}`,
        onclick: () => open(incident.id)
      },
      h(
        'span',
        { class: 'flex items-center justify-between gap-2' },
        h('span', { class: 'text-title-sm' }, incident.reference),
        badge(
          statusLabel(incident) ?? humanize(incident.status),
          incident.hasAlert ? 'bad' : 'muted'
        )
      ),
      h('span', { class: 'text-body-sm' }, incident.pickupDescription),
      h(
        'span',
        { class: 'text-body-sm text-text-secondary' },
        [
          incident.ambulance?.callSign ?? 'No ambulance',
          incident.destination?.name ?? 'No destination'
        ].join(' · ')
      ),
      incident.hasAlert && h('span', null, badge('Alert', 'bad'))
    );
  }

  function renderList(list) {
    lastList = list;
    return [
      h('h2', { class: 'font-headline text-headline-md' }, `Active incidents (${list.length})`),
      list.length ? list.map(card) : empty('No active incidents.')
    ];
  }

  const list = page.live(
    tracked(() => get(`${paths.incidents}?status=active`)),
    renderList,
    {
      interval: POLL_MS
    }
  );
  list.element.lastElementChild.className = 'flex flex-col gap-3';
  byId('incident-list').replaceChildren(list.element);

  function open(incidentId) {
    selected = incidentId;
    detailPage?.dispose();
    detailPage = page.child();
    const region = detailPage.live(
      tracked(async () => {
        const [incident, stored, timeline, ambulances, facilities] = await Promise.all([
          get(paths.incident(incidentId)),
          // Not every role may see rankings, and a failure here must not hide the incident.
          can(user, 'recommendation:run')
            ? get(paths.latestRecommendation(incidentId)).catch(() => null)
            : null,
          get(paths.timeline(incidentId)),
          get(paths.ambulances),
          can(user, 'receiving:request') ? get(paths.facilities) : []
        ]);
        const recommendation = newestRanking(stored, rankings.get(incidentId));
        return { incident, recommendation, timeline, ambulances, facilities };
      }),
      (data) =>
        renderIncident({
          ...data,
          user,
          catalog,
          onRanked: (ranking) => rankings.set(incidentId, ranking),
          reload: async () => {
            await region.reload();
            await list.reload();
          }
        }),
      { interval: POLL_MS }
    );
    detail.replaceChildren(region.element);
    list.element.lastElementChild.replaceChildren(
      ...renderList(lastList).flat(Infinity).filter(Boolean)
    );
  }

  const resizeMap = mountNewIncident(byId('new-incident'), user, async (incidentId) => {
    open(incidentId);
    await list.reload();
  });
  return resizeMap;
}

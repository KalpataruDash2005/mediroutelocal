import { api, patch, post } from '../api/client.js';
import { paths } from '../api/paths.js';
import { h } from '../lib/dom.js';
import {
  CARD,
  HEADING,
  MUTED,
  TONES,
  badge,
  button,
  checkbox,
  empty,
  errorSlot,
  runAction,
  select
} from '../ui/components.js';
import { confirmDialog } from '../ui/dialog.js';
import { formatDistance, formatEta, formatTime, humanize } from '../utils/format.js';
import {
  canEditIncident,
  confirmableRequests,
  destinationStands,
  isClosed,
  isDriverAlert,
  statusLabel
} from '../utils/incident.js';
import { can } from '../utils/roles.js';
import { renderRecommendation } from './recommendation.js';
import { renderRequests } from './requests.js';

const card = (title, ...children) =>
  h('section', { class: CARD }, h('h3', { class: HEADING }, title), ...children);

function summary({ incident, user, reload }) {
  const slot = errorSlot('reports-error');
  const acknowledge =
    incident.alerts.some(isDriverAlert) &&
    can(user, 'incident:manage') &&
    button('Acknowledge driver reports', (event) =>
      runAction(event.currentTarget, slot, async () => {
        await post(paths.acknowledgeReports(incident.id), {});
        await reload();
      })
    );
  return card(
    `Incident ${incident.reference}`,
    h(
      'p',
      { class: 'flex flex-wrap gap-2' },
      badge(
        statusLabel(incident) ?? humanize(incident.status),
        statusLabel(incident) ? 'bad' : 'muted'
      ),
      incident.isSynthetic && badge('Synthetic data', 'warn')
    ),
    h('p', { class: 'text-body-md' }, incident.pickupDescription),
    h(
      'p',
      { class: MUTED },
      `Pickup ${incident.pickupLatitude}, ${incident.pickupLongitude} · ${formatTime(incident.occurredAt)}`
    ),
    incident.alerts.map((alert) =>
      h('p', { class: `px-3 py-2 rounded text-body-sm ${TONES.bad}`, role: 'alert' }, alert.message)
    ),
    acknowledge,
    slot
  );
}

function ambulanceCard({ incident, ambulances, user, reload }) {
  const current = incident.ambulance;
  const editable = canEditIncident(incident.status) && can(user, 'incident:manage');
  const slot = errorSlot('ambulance-error');
  const choice = select({ 'data-key': 'ambulance' }, [
    ['', 'Choose an ambulance'],
    ...ambulances
      .filter((a) => a.status !== 'out_of_service' && a.id !== current?.id)
      .map((a) => [a.id, `${a.callSign} · ${humanize(a.status)}`])
  ]);
  return card(
    'Ambulance',
    h('p', { class: 'text-body-md' }, current?.callSign ?? 'No ambulance assigned.'),
    current &&
      h(
        'p',
        { class: MUTED },
        incident.patientOnBoardAt
          ? `Patient on board since ${formatTime(incident.patientOnBoardAt)}.`
          : 'Patient not yet on board.'
      ),
    incident.ambulancePositionStale &&
      !isClosed(incident.status) &&
      h(
        'p',
        { class: `px-3 py-2 rounded text-body-sm ${TONES.warn}` },
        `Ambulance position is old (last at ${formatTime(incident.ambulanceLocation.recordedAt)}). Routes do not use it.`
      ),
    editable &&
      h(
        'div',
        { class: 'flex gap-2' },
        choice,
        button(current ? 'Reassign' : 'Assign', (event) =>
          runAction(event.currentTarget, slot, async () => {
            if (!choice.value) throw new Error('Choose an ambulance first.');
            await patch(paths.incidentAmbulance(incident.id), { ambulanceId: choice.value });
            await reload();
          })
        )
      ),
    slot
  );
}

function requirementsCard({ incident, catalog, user, reload }) {
  const editable = canEditIncident(incident.status) && can(user, 'incident:manage');
  const chosen = new Set(incident.requirements.map((r) => r.code));
  if (!editable) {
    return card(
      'Required facilities',
      h(
        'p',
        { class: 'text-body-md' },
        incident.requirements.map((r) => r.label).join(', ') || 'None recorded.'
      )
    );
  }
  const boxes = catalog.map((item) => ({
    code: item.code,
    input: checkbox(chosen.has(item.code), { 'data-key': `req-${item.code}` }),
    label: item.label
  }));
  const slot = errorSlot('requirements-error');
  return card(
    'Required facilities',
    h('p', { class: MUTED }, 'Chosen by the paramedic. The system does not triage.'),
    h(
      'div',
      { class: 'grid grid-cols-2 gap-2 text-body-sm' },
      boxes.map(({ input, label }) =>
        h('label', { class: 'flex items-center gap-2' }, input, label)
      )
    ),
    slot,
    button('Save requirements', (event) =>
      runAction(event.currentTarget, slot, async () => {
        const capabilityCodes = boxes.filter((b) => b.input.checked).map((b) => b.code);
        if (!capabilityCodes.length) throw new Error('Choose at least one required facility.');
        await api(paths.requirements(incident.id), { method: 'PUT', body: { capabilityCodes } });
        await reload();
      })
    )
  );
}

function destinationCard({ incident, user, reload }) {
  const slot = errorSlot('destination-error');
  const changing = Boolean(incident.destination);
  const allowed = canEditIncident(incident.status) && can(user, 'destination:confirm');

  async function confirm(trigger, request) {
    const name = request.facility.name;
    const answer = await confirmDialog({
      title: changing ? 'Change destination' : 'Confirm destination',
      message: changing
        ? `Change the destination from ${incident.destination.name} to ${name}?`
        : `Send the ambulance to ${name}?`,
      confirmLabel: changing ? 'Change destination' : 'Confirm destination',
      reasonLabel: changing ? 'Reason for the change' : undefined,
      reasonRequired: changing
    });
    if (!answer) return;
    await runAction(trigger, slot, async () => {
      await post(paths.destination(incident.id), {
        facilityId: request.facility.id,
        confirmed: true,
        expectedVersion: incident.version,
        ...(answer.reason && { reason: answer.reason })
      });
      await reload();
    });
  }

  const options = confirmableRequests(incident);
  return card(
    'Destination',
    h('p', { class: 'text-body-lg' }, incident.destination?.name ?? 'No destination confirmed.'),
    incident.destination &&
      !isClosed(incident.status) &&
      !destinationStands(incident) &&
      h(
        'div',
        { class: `px-3 py-2 rounded text-body-sm font-semibold ${TONES.bad}`, role: 'alert' },
        h('p', null, 'This destination is NOT currently confirmed.'),
        incident.alerts.filter((a) => !isDriverAlert(a)).map((alert) => h('p', null, alert.message))
      ),
    allowed &&
      options.map((request) =>
        button(
          `${changing ? 'Change to' : 'Confirm'} ${request.facility.name}`,
          (event) => confirm(event.currentTarget, request),
          { variant: 'primary' }
        )
      ),
    allowed &&
      !options.length &&
      h('p', { class: MUTED }, 'A destination needs a recorded acceptance first.'),
    slot,
    incident.destinationDecisions.map((d) =>
      h(
        'p',
        { class: MUTED },
        `${formatTime(d.confirmedAt)}: ${d.facility.name}, confirmed by ${d.confirmedBy.fullName}. ` +
          `${formatDistance(d.distanceKm)}, ${formatEta(d.etaMinutes)} (${d.routeProvider === 'osrm' ? 'road route, no live traffic' : 'straight-line estimate'}, route data ${formatTime(d.routeDataAt)}).` +
          (d.reason ? ` Reason: ${d.reason}` : '')
      )
    )
  );
}

function progressCard({ incident, user, reload }) {
  const slot = errorSlot('progress-error');
  const actions = [];
  const step = (label, path, dialog, body) =>
    button(label, async (event) => {
      const trigger = event.currentTarget;
      const answer = await confirmDialog({ confirmLabel: label, title: label, ...dialog });
      if (!answer) return;
      await runAction(trigger, slot, async () => {
        await post(path, { expectedVersion: incident.version, ...body(answer) });
        await reload();
      });
    });

  if (!incident.patientOnBoardAt && canEditIncident(incident.status) && incident.ambulance) {
    if (can(user, 'incident:progress')) {
      actions.push(
        step(
          'Patient on board',
          paths.patientOnBoard(incident.id),
          { message: 'Record that the patient is in the ambulance?' },
          () => ({})
        )
      );
    }
  }
  if (incident.status === 'destination_confirmed' && can(user, 'incident:progress')) {
    actions.push(
      step(
        'Record arrival',
        paths.arrival(incident.id),
        { message: 'Record arrival at the destination?' },
        () => ({})
      )
    );
  }
  if (incident.status === 'arrived' && can(user, 'incident:progress')) {
    actions.push(
      step(
        'Record handover',
        paths.handover(incident.id),
        { message: 'Record that the patient was handed over?', reasonLabel: 'Note (optional)' },
        ({ reason }) => (reason ? { note: reason } : {})
      )
    );
  }
  if (incident.status === 'arrived' && can(user, 'incident:progress')) {
    actions.push(
      step(
        'Undo arrival',
        paths.revertArrival(incident.id),
        {
          message: 'Use this if arrival was recorded by mistake or the patient was turned away.',
          reasonLabel: 'Reason',
          reasonRequired: true
        },
        ({ reason }) => ({ reason })
      )
    );
  }
  if (canEditIncident(incident.status) && can(user, 'incident:manage')) {
    actions.push(
      step(
        'Cancel incident',
        paths.cancel(incident.id),
        { message: 'This closes the incident.', reasonLabel: 'Reason', reasonRequired: true },
        ({ reason }) => ({ reason })
      )
    );
  }
  if (isClosed(incident.status)) actions.push(empty('This incident is closed.'));
  return card('Progress', h('div', { class: 'flex flex-wrap gap-2' }, actions), slot);
}

const timelineCard = (timeline) =>
  card(
    'Timeline',
    h(
      'ol',
      { class: 'flex flex-col gap-2 text-body-sm' },
      [...timeline]
        .reverse()
        .map((entry) =>
          h(
            'li',
            null,
            h('span', { class: 'font-medium' }, humanize(entry.action)),
            ` · ${formatTime(entry.createdAt)} · ${entry.actor?.fullName ?? 'System'}`,
            entry.reason &&
              h('span', { class: 'block text-text-secondary' }, `Reason: ${entry.reason}`)
          )
        )
    )
  );

export function renderIncident(context) {
  return h(
    'div',
    { class: 'flex flex-col gap-4' },
    summary(context),
    ambulanceCard(context),
    requirementsCard(context),
    renderRecommendation(context, card),
    renderRequests(context, card),
    destinationCard(context),
    progressCard(context),
    timelineCard(context.timeline)
  );
}

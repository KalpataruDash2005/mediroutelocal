// End-to-end smoke test against a running stack with seeded demo data.
// Usage: node tests/e2e/smoke.mjs [baseUrl]   (default http://localhost:4000)
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const base = process.argv[2] ?? 'http://localhost:4000';
let failures = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${ok ? '' : extra}`);
};
async function call(token, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, error: json.error };
}
const login = async (name, domain = 'demo') => {
  const r = await call(null, 'POST', '/v1/auth/login', {
    email: `${name}@${domain}.mediroute.test`,
    password: env.SEED_PASSWORD,
  });
  if (r.status !== 200) throw new Error(`login ${name}: ${r.status} ${JSON.stringify(r.error)}`);
  return r.data.accessToken;
};

const medic = await login('paramedic');
const driver = await login('ambulance');
const admin = await login('admin');
const other = await login('dispatcher', 'other');
const show = (r) => `${r.status} ${JSON.stringify(r.error ?? r.data).slice(0, 300)}`;

// free the demo ambulance if an earlier run left an incident open
const open = await call(medic, 'GET', '/v1/incidents?status=active');
for (const i of open.data ?? []) {
  await call(medic, 'POST', `/v1/incidents/${i.id}/cancel`, { expectedVersion: i.version, reason: 'e2e cleanup' });
}

const me = await call(driver, 'GET', '/v1/me');
const ambulanceId = me.data.ambulanceId;
const created = await call(medic, 'POST', '/v1/incidents', {
  pickupLatitude: 12.9716,
  pickupLongitude: 77.5946,
  pickupDescription: 'SYNTHETIC e2e pickup',
  ambulanceId,
});
check('create incident', created.status === 201, show(created));
const id = created.data.id;
const req = await call(medic, 'PUT', `/v1/incidents/${id}/requirements`, { capabilityCodes: ['icu'] });
check('record requirements', req.status === 200, show(req));
const rec = await call(medic, 'POST', `/v1/incidents/${id}/recommendations`, {});
check('recommendations', rec.status === 200 || rec.status === 201, show(rec));
const ranked = rec.data.ranked;
const excluded = rec.data.excluded;
console.log('  ranked:', ranked.map((r) => `${r.name}[${r.availability.state}]`).join(', '));
console.log('  excluded:', excluded.map((r) => `${r.name}:${r.reasons.map((x) => x.code)}`).join(', '));
check('missing capability excluded with reason', excluded.some((e) => e.reasons.some((x) => /CAPABILITY/.test(x.code))));
check('nothing selectable before acceptance', ranked.every((r) => !r.selectable));
check('demo route labelled simulated', rec.data.isSimulated === true);

const bad = await call(medic, 'POST', `/v1/incidents/${id}/receiving-requests`, { facilityIds: [excluded[0].facilityId] });
check('ineligible facility cannot be asked', bad.status === 422, show(bad));
const noAccept = await call(medic, 'POST', `/v1/incidents/${id}/destination`, {
  facilityId: ranked[0].facilityId, confirmed: true, expectedVersion: (await call(medic, 'GET', `/v1/incidents/${id}`)).data.version,
});
check('destination needs acceptance', noAccept.status === 422, show(noAccept));

const sent = await call(medic, 'POST', `/v1/incidents/${id}/receiving-requests`, {
  facilityIds: ranked.slice(0, 2).map((r) => r.facilityId),
});
check('send receiving requests', sent.status === 201, show(sent));
const [first, second] = sent.data.receivingRequests.filter((r) => r.status === 'pending');
const noName = await call(medic, 'POST', '/v1/receiving-responses', { receivingRequestId: first.id, decision: 'accept' });
check('recording without responder name rejected', noName.status === 400, show(noName));
const declined = await call(medic, 'POST', '/v1/receiving-responses', {
  receivingRequestId: second.id, decision: 'decline', reason: 'no bed', responderName: 'Nurse SYNTHETIC', channel: 'phone',
});
check('record decline', declined.status < 300, show(declined));
const accepted = await call(medic, 'POST', '/v1/receiving-responses', {
  receivingRequestId: first.id, decision: 'accept', responderName: 'Dr SYNTHETIC', channel: 'radio',
});
check('record acceptance', accepted.status < 300, show(accepted));

let detail = (await call(medic, 'GET', `/v1/incidents/${id}`)).data;
const declinedPick = await call(medic, 'POST', `/v1/incidents/${id}/destination`, {
  facilityId: second.facility.id, confirmed: true, expectedVersion: detail.version,
});
check('declined hospital cannot be selected', declinedPick.status === 422, show(declinedPick));
const unconfirmed = await call(medic, 'POST', `/v1/incidents/${id}/destination`, {
  facilityId: first.facility.id, expectedVersion: detail.version,
});
check('confirmation flag mandatory', unconfirmed.status === 400, show(unconfirmed));
const driverConfirm = await call(driver, 'POST', `/v1/incidents/${id}/destination`, {
  facilityId: first.facility.id, confirmed: true, expectedVersion: detail.version,
});
check('driver cannot confirm destination', driverConfirm.status === 403, show(driverConfirm));
const confirmed = await call(medic, 'POST', `/v1/incidents/${id}/destination`, {
  facilityId: first.facility.id, confirmed: true, expectedVersion: detail.version,
});
check('confirm destination', confirmed.status < 300, show(confirmed));

const seen = await call(driver, 'GET', `/v1/incidents/${id}`);
check('driver sees destination', seen.data?.destination?.id === first.facility.id, show(seen));
check('destination has facility coordinates', typeof seen.data?.destinationFacility?.latitude === 'number');
check('destination has ETA', typeof seen.data?.destinationDecisions?.at(-1)?.etaMinutes === 'number');
const report = await call(driver, 'POST', `/v1/incidents/${id}/driver-reports`, { type: 'obstruction' });
check('driver report recorded', report.status === 200, show(report));
const cross = await call(other, 'GET', `/v1/incidents/${id}`);
check('other tenant gets 404', cross.status === 404, show(cross));
const arrived = await call(driver, 'POST', `/v1/incidents/${id}/arrival`, { expectedVersion: seen.data.version });
check('driver confirms arrival', arrived.status < 300, show(arrived));
detail = (await call(medic, 'GET', `/v1/incidents/${id}`)).data;
const handover = await call(medic, 'POST', `/v1/incidents/${id}/handover`, { expectedVersion: detail.version });
check('handover', handover.status < 300 && handover.data.status === 'handed_over', show(handover));
const timeline = await call(medic, 'GET', `/v1/incidents/${id}/timeline`);
console.log('  timeline:', timeline.data.map((t) => t.action).join(', '));
check('timeline has actor and time', timeline.data.every((t) => t.createdAt) && timeline.data.length >= 8);
const audit = await call(admin, 'GET', '/v1/audit?limit=20');
check('superadmin reads audit', audit.status === 200, show(audit));
const run = await call(medic, 'GET', `/v1/optimization/runs/${rec.data.runId}`);
check('optimizer document stored in MongoDB', run.data?.documentStatus === 'stored', show(run));

console.log(failures ? `${failures} FAILED` : 'ALL PASSED');
process.exit(failures ? 1 : 0);

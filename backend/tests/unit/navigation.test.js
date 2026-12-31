import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, openSync, readFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { costingFor } from '../../src/services/nav/costing.js';
import { decodePolyline, metres, nearestOnLine, viaPoints } from '../../src/services/nav/geo.js';
import { stretchOf } from '../../src/services/nav/stretch.js';
import { etaSeverity, offerReason } from '../../src/services/nav/rerouteRule.js';
import { isBlockingIncident } from '../../src/services/nav/tomtomClient.js';
import { edgeSpeed, levelOf, median, selectEdgeSpeed } from '../../src/services/nav/trafficService.js';
import { encodeSpeed, openTrafficTar } from '../../src/services/nav/trafficTar.js';

/** A one-member tar holding a traffic tile with `edges` empty records. */
function tarFile(tileId, edges) {
  const body = Buffer.alloc(32 + 8 * edges);
  body.writeBigUInt64LE(tileId, 0);
  body.writeUInt32LE(edges, 16);
  body.writeUInt32LE(3, 20);
  const header = Buffer.alloc(512);
  header.write('2/000/001.gph', 0);
  header.write(body.length.toString(8).padStart(11, '0'), 124);
  const path = join(mkdtempSync(join(tmpdir(), 'tar-')), 'traffic.tar');
  const fd = openSync(path, 'w');
  writeSync(fd, Buffer.concat([header, body, Buffer.alloc(512 - (body.length % 512)), Buffer.alloc(1024)]));
  closeSync(fd);
  return path;
}

describe('traffic file', () => {
  const tileId = 0x1234n;
  const edgeId = Number((3n << 25n) | tileId);

  it('writes one edge record at its place and clears it again', () => {
    const path = tarFile(tileId, 5);
    const tar = openTrafficTar(path);
    const record = () => readFileSync(path).readBigUInt64LE(512 + 32 + 8 * 3);
    assert.equal(tar.write(edgeId, 30), true);
    assert.equal(record(), 15n | (15n << 7n) | (255n << 28n));
    tar.clearAll();
    assert.equal(record(), 0n);
    tar.close();
  });

  it('refuses edges outside the map', () => {
    const tar = openTrafficTar(tarFile(tileId, 2));
    assert.equal(tar.write(edgeId, 30), false);
    assert.equal(tar.write(99, 30), false);
    tar.close();
  });

  it('never encodes a slow speed as a closed road', () => {
    assert.equal(encodeSpeed(0) & 127n, 1n);
    assert.equal(encodeSpeed(1000) & 127n, 126n);
    assert.equal(encodeSpeed(null), 0n);
  });
});

describe('vehicle costing', () => {
  it('maps vehicles to safe public-road router profiles', () => {
    const moto = costingFor({ type: 'two_wheeler' });
    assert.equal(moto.costing, 'motorcycle');
    assert.equal(moto.costing_options.motorcycle.private_access_penalty, 10000);
    assert.equal(moto.costing_options.motorcycle.exclude_unpaved, true);

    const amb = costingFor({ type: 'ambulance' });
    assert.equal(amb.costing, 'auto');
    assert.equal(amb.costing_options.auto.private_access_penalty, 10000);

    const tall = costingFor({ type: 'ambulance', height: 2.8 });
    assert.equal(tall.costing, 'truck');
    assert.equal(tall.costing_options.truck.height, 2.8);
    assert.equal(tall.costing_options.truck.private_access_penalty, 10000);

    const heavy = costingFor({ type: 'ambulance', width: 2.5, weight: 4.2 });
    assert.equal(heavy.costing, 'truck');
    assert.equal(heavy.costing_options.truck.width, 2.5);
    assert.equal(heavy.costing_options.truck.weight, 4.2);

    assert.equal(costingFor({ type: 'truck' }).costing, 'truck');
  });
});

describe('traffic consensus', () => {
  it('requires two trips, computes median, and keeps simulated speeds isolated from real consensus', () => {
    assert.equal(median([10, 40, 20]), 20);
    assert.equal(median([10, 20, 30, 40]), 25);
    assert.equal(edgeSpeed([30], 2), null);
    assert.equal(edgeSpeed([20, 40], 2), 30);
    assert.equal(levelOf(10, 50), 'heavy');
    assert.equal(levelOf(25, 50), 'slow');
    assert.equal(levelOf(40, 50), 'free');

    // 1 real + 1 simulated must not form consensus or leak simulated speed
    assert.equal(
      selectEdgeSpeed(
        [
          { kph: 45, simulated: false },
          { kph: 5, simulated: true },
        ],
        2,
      ),
      null,
    );
    // 2 real + 1 simulated must use only the real median and stay real
    assert.deepEqual(
      selectEdgeSpeed(
        [
          { kph: 40, simulated: false },
          { kph: 50, simulated: false },
          { kph: 5, simulated: true },
        ],
        2,
      ),
      { kph: 45, simulated: false },
    );
    // 2 simulated with <2 real produces labelled simulated traffic
    assert.deepEqual(
      selectEdgeSpeed(
        [
          { kph: 5, simulated: true },
          { kph: 7, simulated: true },
        ],
        2,
      ),
      { kph: 6, simulated: true },
    );
  });

  it('flags blocking external incidents and severe jams for rerouting', () => {
    assert.equal(isBlockingIncident({ type: 'road_closed', delaySeconds: 0 }), true);
    assert.equal(isBlockingIncident({ type: 'accident', delaySeconds: 30 }), true);
    assert.equal(isBlockingIncident({ type: 'jam', delaySeconds: 60 }), false);
    assert.equal(isBlockingIncident({ type: 'jam', delaySeconds: 180 }), true);
    assert.equal(isBlockingIncident({ type: 'roadworks', delaySeconds: 0 }), false);
  });
});

describe('reroute rule', () => {
  it('needs a saving of a minute and a tenth', () => {
    assert.equal(offerReason({ currentSeconds: 400, bestSeconds: 345 }), null);
    assert.equal(offerReason({ currentSeconds: 400, bestSeconds: 340 }), 'faster');
    assert.equal(offerReason({ currentSeconds: 1200, bestSeconds: 1090 }), null);
  });
  it('always offers a way round a block', () => {
    assert.equal(offerReason({ currentSeconds: 400, bestSeconds: 500, blockedAhead: true }), 'blocked_ahead');
  });
  it('classifies ETA deterioration zones and suppresses normal-zone churn', () => {
    assert.equal(etaSeverity(0), 'normal');
    assert.equal(etaSeverity(120), 'normal');
    assert.equal(etaSeverity(180), 'warning');
    assert.equal(etaSeverity(300), 'warning');
    assert.equal(etaSeverity(301), 'critical');
    assert.equal(etaSeverity(600), 'emergency');
    assert.equal(offerReason({ currentSeconds: 500, bestSeconds: 400, etaDiffSeconds: 90 }), null);
    assert.equal(offerReason({ currentSeconds: 500, bestSeconds: 400, etaDiffSeconds: 240 }), null);
    assert.equal(offerReason({ currentSeconds: 500, bestSeconds: 400, etaDiffSeconds: 320 }), 'faster');
    assert.equal(offerReason({ currentSeconds: 500, bestSeconds: 400, etaDiffSeconds: 650 }), 'faster');
    assert.equal(
      offerReason({
        currentSeconds: 500,
        bestSeconds: 380,
        etaDiffSeconds: 350,
        currentFuelLiters: 0.6,
        bestFuelLiters: 0.9,
      }),
      null,
    );
  });
});

describe('geometry', () => {
  const line = [[22.3, 73.17], [22.3, 73.19]];
  it('decodes six-decimal polylines', () => {
    assert.deepEqual(decodePolyline('_izlhA~rlgdF_{geC~ywl@'), [[38.5, -120.2], [40.7, -120.95]]);
  });
  it('measures distance to a route', () => {
    const { distance } = nearestOnLine({ latitude: 22.301, longitude: 73.18 }, line);
    assert.ok(distance > 105 && distance < 117, String(distance));
  });
  it('spreads via points along a route', () => {
    const points = viaPoints([[22.3, 73.17], [22.3, 73.175], [22.3, 73.18], [22.3, 73.185], [22.3, 73.19]]);
    assert.ok(points.length >= 2);
    assert.ok(metres(points[0], points[1]) >= 400);
  });
});

describe('simulator stretch', () => {
  const line = [[22.3, 73.17], [22.3, 73.19]]; // about 2 km east

  it('starts ahead, steps evenly and stops after its length', () => {
    const points = stretchOf(line, { ahead: 300, length: 400, step: 100 });
    assert.equal(points.length, 5);
    assert.ok(Math.abs(metres({ latitude: 22.3, longitude: 73.17 }, points[0]) - 300) < 1);
    assert.ok(Math.abs(metres(points[0], points.at(-1)) - 400) < 1);
  });

  it('uses a short road from its start', () => {
    assert.equal(stretchOf(line, { ahead: 5000, length: 200, step: 100 })[0].longitude, 73.17);
  });
});

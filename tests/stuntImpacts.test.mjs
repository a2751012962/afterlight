import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { Game } from '../src/game/game.js';
import { FxRings } from '../src/render/fxrings.js';
import { stuntPose } from '../src/world/stunts.js';
import { trafficContact } from '../src/game/vehicleContact.js';
import { fixture, types, airborne } from './trafficFixture.mjs';

test('rival wrecks give points and local sparks without covering the chase view', () => {
  for (const kind of [null, 'helix', 'loop', 'tube']) for (const silent of [true, false]) {
    const { g } = fixture('sedan', { kind, phase: .42 });
    g.fx = new FxRings(new Group());
    const sparks = [], sounds = [];
    g._sparks = (...args) => sparks.push(args);
    g._impactFx = () => assert.fail('a rival wreck must not trigger a camera flash');
    g.audio.blip = key => sounds.push(key);
    g.run.takedowns = 0;
    const { position: p, N } = g.trackBody.frame;
    Game.prototype._takedownReward.call(g, p.x, p.y, p.z, 'impact', 1, silent);
    assert.equal(g.run.takedowns, 1);
    assert.ok(g.run.score > 0 && !g.flashFx && !g.impactBlur);
    assert.equal(g.fx.pillars.filter(e => e.m.visible).length, 0);
    assert.equal(g.fx.rings.filter(e => e.m.visible).length, 0);
    assert.equal(sparks.length, 1);
    assert.ok(new Vector3(...sparks[0]).sub(p).dot(N) > 0);
    assert.deepEqual(sounds, []);
  }
});

test('short hops on a rising deck keep their trajectory without starting an unfinished trick', t => {
  let cases = 0;
  for (const kind of ['loop', 'tube', 'helix', 'skyjump']) for (const idx of [0, 1]) {
    for (const speed of [64, 80]) for (const spin of [false, true]) {
      const long = kind === 'skyjump';
      const { g } = fixture('sedan', { kind, idx, speed, phase: long ? .01 : .42 });
      g._ctl = { steer: idx ? -1 : 1 };
      g.nitroOn = spin;
      g.fx = { ring() {} };
      const launch = g.trackBody.frame.position.clone();
      g._hop();
      assert.equal(g.air.vy, 10.5);
      assert.ok(!g.trackBody.flight && g.trackBody.frame.position.equals(launch));
      assert.equal(g.vehicle.vz, speed);
      for (let i = 0; i < 101 && g.air.y; i++)
        g.routeProj = g.trackBody.step(g, g.routeProj, 1/120, {}, {});
      assert.equal(!!g.air.y, long, kind);
      assert.equal(g.trick?.kind ?? null, long ? (spin ? 'spin' : 'roll') : null, kind);
      cases++;
    }
  }
  t.diagnostic(JSON.stringify({ trickLaunches: cases }));
});

test('a sideways roll clears the roof by a centimetre or makes one real landing contact', t => {
  let hits = 0, misses = 0;
  for (const kind of ['loop', 'helix', 'tube', 'skyjump']) for (const idx of [0, 1]) {
    for (const type of types) for (const dir of [-1, 1]) for (const gap of [-0.01, 0.01]) {
      const { g, c } = fixture(type, { kind, idx, phase: .4, speed: 86 });
      g.rammer = true;
      // Inverse smoothstep at 1/4 turn. The bumper now reaches 0.99 m
      // below the pivot 0.60 m above the wheel plane.
      g.trick = { kind: 'roll', dir, t: 0.32635182233306964, T: 1 };
      airborne(g, c.T.h + 0.39 + gap, -12);
      assert.equal(trafficContact(g, c, {}), gap < 0, kind);
      g._trafficHits();
      g._syncHull();
      g._solveTrafficChain();
      g.skills._flyover(g, g.air);
      if (gap > 0) {
        assert.ok(!c.taken && !g.rewards && !g.damage && g.air.vy === -12);
        assert.equal(g.skills.flyN, 1);
        misses++;
      } else {
        assert.ok(c.taken && c._bodyLive && g.air.vy > 0);
        assert.ok(c.body.vel.dot(g.trackBody.frame.N) < 0);
        for (let i = 0; i < 3; i++) g._trafficHits(true);
        assert.equal(g.rewards, 1);
        assert.equal(g.run.nitro, 0);
        hits++;
      }
    }
  }
  t.diagnostic(JSON.stringify({ rollContacts: hits, rollClearances: misses }));
});

// Project each corner independently, starting on the correct sheet of the
// track. The centre tangent alone misses the rise under long bumpers.
function clearance(net, point, z) {
  const delta = new Vector3(), side = new Vector3(), f = {};
  let lat = 0;
  for (let i = 0; i < 7; i++) {
    assert.ok(stuntPose(net, z, lat, f));
    delta.subVectors(point, f);
    side.crossVectors(f.T, f.N);
    z += delta.dot(f.T) / f.stretch;
    lat += delta.dot(side);
  }
  if (Math.abs(lat) > net.main.half + net.main.shoulder || f.air) return Infinity;
  return delta.dot(f.N);
}

test('rolling wreck corners stay above curved and banked decks on both mirrored lines', t => {
  let cases = 0, penetrations = 0, worst = 0, contacts = 0;
  const point = new Vector3();
  for (const kind of ['loop', 'helix', 'tube', 'tiltloop', 'corkscrew']) {
    for (const type of types) for (const idx of [0, 1]) for (const roll of [0, 6]) {
      const { g, c } = fixture(type, { kind, idx, phase: .43 });
      const { stretch, N } = c.driver.trackBody.frame;
      const z = c.z;
      g.traffic.launch(c, 0, 72, -4, 0, roll, roll ? -2 : 0);
      const b = c.body;
      b.pos.addScaledVector(N, 0.08);
      let min = Infinity;
      for (let tick = 1; tick <= 12; tick++) {
        b.step(1 / 120, () => null, c.wreckDeck);
        if (b.grounded) contacts++;
        for (let i = 0; i < 8; i++) {
          point.set(i & 1 ? b.h.x : -b.h.x, i & 2 ? b.h.y : -b.h.y, i & 4 ? b.h.z : -b.h.z)
            .applyQuaternion(b.q).add(b.pos);
          min = Math.min(min, clearance(g.net, point, z + tick * 0.6 / stretch));
        }
      }
      assert.ok(Number.isFinite(min) && b.vel.length() < 85);
      if (min < -0.001) penetrations++;
      worst = Math.max(worst, -min);
      cases++;
    }
  }
  t.diagnostic(JSON.stringify({ cases, contacts, penetrations, worst }));
  assert.ok(contacts >= cases);
  assert.equal(penetrations, 0);
});

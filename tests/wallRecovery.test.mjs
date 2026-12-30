import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Vector3 } from 'three';
import { fixture, airborne } from './trafficFixture.mjs';
import { syncTraffic } from '../src/game/trafficDriver.js';
import { recoverySpot } from '../src/game/recovery.js';
import { CameraRig } from '../src/game/camera.js';
import { KINDS } from '../src/world/stunts.js';

function scene(opts = {}) {
  const f = fixture('sedan', { speed: 82, ...opts });
  const {g} = f;
  Object.assign(g, {railContact:[0,0], railT:[-10,-10], sparks:{emit(){}},
    obstacles:{list:[]}, destr:{items:()=>[]}, drift:{}, graceT:0, stopEffects(){}, _chainBreak(){}});
  g.traffic.scene = new Group();
  g.net.structureAt = () => null;
  return f;
}

test('a four-car squeeze respects both walls after the last pair, including detached cars', () => {
  for (const side of [-1,1]) for (const wreck of [false,true]) for (const reverse of [false,true]) {
    const {g} = scene();
    const cars = [8.5,6.83,5.16,3.49].map(x => {
      const {c} = scene();
      c.x = side*x;
      syncTraffic(c);
      if (wreck) g.traffic.launch(c,0,75,0,0,0);
      return c;
    });
    g.traffic.cars = reverse ? [...cars].reverse() : cars;
    assert.ok(g.traffic.solvePairs());
    assert.ok(side*cars[0].x+.91 <= 9.37501, 'outer edge '+(side*cars[0].x+.91));
    for (let i=1;i<4;i++) {
      assert.ok(side*(cars[i-1].x-cars[i].x) >= 1.819, 'pair '+i);
      assert.equal(cars[i].root.position.x,cars[i].x);
    }
  }
});

test('a flat-road air wall contains the actual spinning nose without damage or braking', () => {
  for (const side of [-1,1]) {
    const {g} = scene({x:side*8.3});
    g.traffic.clear();
    airborne(g,5,3);
    g.trick = {kind:'spin',dir:side,t:.32,T:1};
    g.vehicle.vx = side*36;
    for (let i=0;i<60;i++) {
      g._physicsStep(1/120,{steer:0,throttle:0,brake:0,nitro:0},1);
      const t=g.trick.t, a=2*Math.PI*t*t*(3-2*t);
      const edge=Math.abs(g.trackBody.flight.x)+2.28*Math.abs(Math.sin(a))+.99*Math.abs(Math.cos(a));
      assert.ok(edge <= 9.37501, 'nose at '+edge);
    }
    assert.equal(g.damage,0);
    assert.ok(!g.fall && !g.wrecked && g.vehicle.vz>80);
  }
});

test('a sideways sliding car can cross a recovery lane before the fade lifts', () => {
  const {g,c} = scene({x:-1.75});
  c.x=2; c.vx=-16; c.vz=32;
  syncTraffic(c);
  const spot = recoverySpot(g,0,32);
  assert.ok(spot.z < -9, JSON.stringify(spot && [spot.z,spot.l]));
  c.vx=16;
  syncTraffic(c);
  assert.equal(recoverySpot(g,0,32).z,0);
});

test('traffic wrecks still collide during the player fall countdown without awarding a KO', () => {
  const {g,c} = scene({kind:'skyjump',phase:.5});
  g.destr.step = () => {};
  airborne(g,-1.6,-5);
  g._gapFall();
  const other = scene().c;
  g.traffic.cars.push(other);
  for (const [car,z,speed] of [[c,320,70],[other,325,-30]]) {
    car.hazard={};
    car.z=z;
    syncTraffic(car);
    g.traffic.launch(car,0,speed,0,0,0);
    car.body.pos.set(0,10,z);
    car.body.q.identity();
    car.body.vel.set(0,0,speed);
  }
  g._driveSlice({},true,true);
  assert.ok(c.body.pos.z+4.599<=other.body.pos.z && c.body.vel.z < other.body.vel.z);
  assert.ok(g.fall && g.run.gapFalls===1 && !g.rewards);
});

test('reset lens and horizon are independent of the preceding inverted fall', () => {
  const camera = new PerspectiveCamera(), rig = new CameraRig(camera);
  const car = {pos:new Vector3(),vehicle:{psi:0,u:0}};
  const road = {groundAt:()=>0, ceilingAt:()=>null, speed:20, cameraReset:true};
  rig.update(1/60,car,road);
  const fresh = camera.fov;
  for(let i=0;i<60;i++) rig.update(1/60,car,{...road,cameraReset:false,speed:88,air:{y:9},
    stunt:{pos:new Vector3(0,60,10),N:new Vector3(0,-1,0),T:new Vector3(0,0,-1)}});
  rig.update(1/60,car,road);
  assert.ok(camera.up.y>.99);
  assert.ok(Math.abs(camera.fov-fresh)<.01, 'FOV drift '+(camera.fov-fresh));
});

test('three rivals squeezing the player against either rail separate within one tick', () => {
  for (const side of [-1,1]) for (const reversed of [false,true]) {
    const {g} = scene({x:8.42*side});
    g.traffic.clear();
    g.race.on = true;
    const cars = [6.57,4.72,2.87].map(x => {
      const {r} = scene({x:side*x});
      r.model = {root:new Group()};
      return r;
    });
    g.race.list = reversed ? [...cars].reverse() : cars;
    g.race.playerHits(g,0);
    g._solveTrafficChain(false);
    g._syncHull();
    let last = side*g.vehicle.x;
    assert.ok(last+.99 <= 9.37501);
    for (const r of cars) {
      assert.ok(last-side*r.x >= 1.979, 'overlap '+(1.98-last+side*r.x));
      assert.equal(r.mode,'race');
      last = side*r.x;
    }
    assert.ok(!g.damage && !g.rewards && !g.fall);
  }
});

test('high-speed stunt descents keep the chassis above the contact plane and settle without snapping', t => {
  let landings=0, misses=0, worst=0, snap=0;
  for (const kind of Object.keys(KINDS)) for (const speed of [40,60,84]) for (let k=1;k<=23;k++) {
    const {g} = scene({kind,speed,phase:k/25}), b=g.trackBody;
    if (b.frame.air) continue;
    g.air.y=.01; g.air.vy=10.5;
    for (let tick=0;tick<360;tick++) {
      const q=b.attitude.clone();
      g.routeProj=b.step(g,g.routeProj,1/120,{nitro:0},{});
      if (b.missed) { misses++; break; }
      if (!b.flight) {
        landings++;
        snap=Math.max(snap,q.angleTo(b.frame.q)*180/Math.PI);
        break;
      }
      if (b.frame.air) continue;
      const n=b.frame.N.clone().applyQuaternion(b.attitude.clone().invert());
      worst=Math.max(worst,2.28*Math.abs(n.z)+.99*Math.abs(n.x)-b.clearance);
    }
  }
  t.diagnostic(JSON.stringify({landings,misses,worst,snap}));
  assert.ok(landings>900 && misses>0);
  assert.ok(worst<.02 && snap<5);
});

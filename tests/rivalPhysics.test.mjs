import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { MainRoute, RoadNetwork } from '../src/world/roads.js';
import { stuntPose, KINDS } from '../src/world/stunts.js';
import { Vehicle } from '../src/car/physics.js';
import { TrackBody } from '../src/car/trackBody.js';
import { Rivals } from '../src/game/rivals.js';
import { SpeedTraps } from '../src/game/speedtraps.js';
import { Race } from '../src/game/race.js';
import { Traffic } from '../src/game/traffic.js';
import { Game } from '../src/game/game.js';
import { Destructibles } from '../src/game/destructibles.js';
import { Ramps } from '../src/game/ramps.js';
import { rivalContact } from '../src/game/vehicleContact.js';

const dt = 1 / 120;
function field(kind, height = () => 0) {
  const piece = kind && { z0: 0, kind, len: KINDS[kind].len, idx: 0 };
  const net = {
    mainAt(z, s) { s.x = s.tan = 0; s.s = z; }, mainHeight: height,
    stuntAt(z) { return piece && z >= 0 && z < piece.len ? piece : null; },
    gapAt: () => null, forkAt: () => null,
  };
  net.main = new MainRoute(net);
  const race = new Rivals(null, net, []);
  const g = { net, route:net.main, race, time:0, run:{}, vehicle:new Vehicle(), air:{y:0,vy:0},
    ramps:{live:new Map()}, boss:{}, destr:{items:()=>[]}, traffic:{cars:[]},
    _sparks(){}, _impactFx(){}, _explodeFx(){}, _damage(){}, addToast(){},
    _takedownReward(){ this.rewards=(this.rewards||0)+1; }, audio:{ blip(){} },
    smoke:{emit(){}}, sparks:{emit(){}}, routeProj:{y:0,z:0,sin:0,cos:1,lateral:0},
  };
  g.vehicle.reset(50,0,0);
  g.add = (s,v,lat=0,hop=0,hopVy=0) => {
    const r = { active:true, mode:'race', s, lat, targetLat:lat, latV:0, v, targetSpeed:v, hop, hopVy,
      spec:{name:'Test'}, tag:new Group(), model:{root:new Group()}, flameMat:{} };
    race.list.push(r); race._place(r); return r;
  };
  g.step = () => { g.time+=dt; race.playerHits(g,dt); };
  return g;
}

test('airborne AI and its wreck can hit cargo without granting player credit', () => {
  const g=field();
  const r=g.add(0,55,0,5);
  const d=g.destr=Object.assign(Object.create(Destructibles.prototype), {
    net:g.net, dyn:[], statics:[], broken:new Set(), shards:[], maxShards:320,
  });
  d.drop('crate',0,3.98,0,0,0,0,0);
  d.drop('crate',0,4.02,0,0,0,-25,0);
  g.step();
  assert.equal(d.dyn.length,1);
  assert.equal(d.dyn[0].y,3.98);
  assert.ok(r.v<53 && r.mode==='race');
  d.drop('tnt',0,5,1,0,0,0,0);
  g.step();
  assert.ok(r._bodyLive && r.mode==='down');
  d.drop('crate',r.body.pos.x,r.body.pos.y,r.body.pos.z,0,0,0,0);
  g.step();
  assert.equal(d.dyn.length,1);
  assert.equal(d.shards.length,16+18+16);
  assert.ok(!g.rewards && !g.run.smashed);
});

test('an AI can shatter a prop on a loop without breaking the one on the lower deck', () => {
  const g=field('loop');
  const r=g.add(KINDS.loop.len*.4,55);
  g.step();
  const at=r.driver.position.clone();
  assert.ok(Math.abs(at.z-r.zw)>8 && at.y>10);
  const d=g.destr=Object.assign(Object.create(Destructibles.prototype), {
    net:g.net, dyn:[], statics:[], broken:new Set(), shards:[], maxShards:320,
  });
  d.statics.push({id:'low',type:'crate',x:at.x,y:0,z:at.z,yaw:0},
                 {id:'high',type:'crate',x:at.x,y:at.y-.5,z:at.z,yaw:0});
  g.step();
  assert.deepEqual([...d.broken],['high']);
  assert.ok(!g.rewards && r.mode==='race');
});

test('AI uses tyre forces on a crest, and cannot change lanes in free flight', () => {
  const g = field(null, z => -0.005*z*z);
  const a = g.add(0,50);
  g.step();
  a.targetLat = 5; a.targetSpeed = 0;
  for (let i=1; i<30; i++) g.step();
  assert.ok(a.hop>0.3);
  assert.ok(a.driver.trackBody instanceof TrackBody && a.driver.vehicle instanceof Vehicle);
  assert.ok(Math.abs(a.lat)<0.001);
  assert.ok(a.driver.trackBody.flight.y < -0.25);
  assert.equal(a.driver.trackBody.load,0);
});

test('a slow inverted rival falls in world space, then recovers before the loop without a KO', () => {
  const g=field('loop'), z=KINDS.loop.len/2, apex=stuntPose(g.net,z,0,{});
  const r=g.add(z,3);
  for(let i=0;i<30;i++) g.step();
  g.race._pose(r);
  assert.ok(r.model.root.position.y < apex.y-0.2 && r.hop>0);
  assert.ok(r.driver.trackBody.flight.distanceTo(r.model.root.position)<0.01);
  for(let i=0;i<300 && r.s>0;i++) g.step();
  assert.ok(r.s<0 && !r.out && !g.rewards);
});

test('a gap with no takeoff drops the AI without manufacturing an arc', () => {
  const g=field();
  g.net.gapAt=z=>z>0 && z<45 ? {z0:0,z1:45}:null;
  const r=g.add(-0.2,20);
  for(let i=0;i<30;i++) g.step();
  g.race._pose(r);
  assert.ok(r.model.root.position.y < -0.15);
  assert.ok(!g.rewards && !r.out);
});

test('a three-car rear-end chain separates and transfers momentum within a single render frame', () => {
  for(const reverse of [true,false]) {
    const g=field(), a=g.add(0,97), b=g.add(4.58,32), c=g.add(9.16,32);
    if(reverse) g.race.list.reverse();
    for (let i=0;i<12;i++) {
      g.step();
      assert.ok(b.s-a.s>=4.55 && c.s-b.s>=4.55, [a.s,b.s,c.s].join(','));
    }
    assert.ok(c.v>42 && a.v<80 && !g.rewards);
  }
});

test('an AI landing on another car gets roof support, with no remote or duplicate player KO', () => {
  const g=field(), below=g.add(0,45), above=g.add(0,45,0,1.8,-5);
  for(let i=0;i<26;i++) {
    g.step();
    assert.ok(above.hop>=1.139 && Math.abs(above.lat)<0.02);
    assert.ok(!g.rewards && above.mode==='race' && below.mode==='race');
  }
});

test('a ram sounds once and the tumbling rival never creates a delayed explosion or camera flash', () => {
  const g=field(), sounds=[];
  g.vehicle.reset(0,0,0); g.vehicle.vz=65; g.rammer=true;
  const r=g.add(4,30);
  g.audio.blip=key=>sounds.push(key);
  g._explodeFx=g._impactFx=()=>assert.fail('wreck obscured the player view');
  g.step();
  assert.equal(r.mode,'down');
  assert.deepEqual(sounds,['wreck']);
  r._land=12;
  g.step();
  assert.deepEqual(sounds,['wreck'], 'a launch contact must not double the impact');
  for(let i=0;i<60;i++) g.step();
  assert.ok(r.downT>.4);
  r._land=12;
  g.step();
  assert.ok(sounds.includes('rebound'));
  assert.equal(sounds.filter(key=>key==='wreck').length,1);
});

test('rear contact by a faster AI never credits the boosted car in front with a takedown', () => {
  const g=field(); g.vehicle.reset(0,5,0); g.vehicle.vz=20; g.rammer=true;
  const r=g.add(0,85);
  g.step();
  assert.ok(!g.rewards && r.mode==='race' && g.vehicle.vz>20);
});

test('AI landing on the player cannot be mistaken for a boosted player ramming the AI', () => {
  const g=field(); g.vehicle.reset(0,0,0); g.vehicle.vz=50; g.rammer=true;
  const r=g.add(0,50,0,1.16,-6);
  g.step();
  assert.ok(!g.rewards && r.mode==='race' && r.hop>=1.14 && Math.abs(r.lat)<0.01);
});

test('all stunt profiles carry AI on three lines at racing speed, without snapping to gaps', t => {
  let runs=0, airSteps=0, unsupported=0, maxStep=0;
  const failed=[];
  for (const [kind, spec] of Object.entries(KINDS)) for (const lane of [0,1.75,5.25]) {
    const g=field(kind), r=g.add(-8,60,lane);
    const last=r.model.root.position.clone().set(-lane,0,-8);
    for (let n=0; n<4000 && r.s<spec.len+6; n++) {
      g.step();
      if (r.falls) break;
      const d=r.driver, b=d.trackBody;
      maxStep=Math.max(maxStep,last.distanceTo(d.position));
      last.copy(d.position);
      if (b.frame.air) {
        airSteps++;
        if (!b.flight || b.load>0) unsupported++;
      }
      assert.ok(!r.out && !g.rewards && r.mode==='race');
    }
    if (r.falls || !(r.s>=spec.len+6)) failed.push([kind,lane,r.s]);
    runs++;
  }
  t.diagnostic(JSON.stringify({runs,airSteps,unsupported,maxStep}));
  assert.deepEqual(failed,[]);
  assert.ok(maxStep<1.2);
  assert.equal(unsupported,0);
});

test('six-car chain leaves no overlapping hulls in either traversal order', () => {
  for (const reverse of [true,false]) {
    const g=field(), cars=Array.from({length:6},(_,i)=>g.add(4.565*i,i?32:97));
    if (reverse) g.race.list.reverse();
    for(let n=0;n<16;n++) {
      g.step();
      for (let i=1;i<cars.length;i++) {
        const hit={};
        assert.ok(!rivalContact(cars[i-1].driver,cars[i],hit),JSON.stringify({reverse,n,i,hit}));
      }
    }
    assert.ok(!g.rewards && cars[5].v>36);
  }
});

test('eliminated and recovering cars stay solid but give no KO or damage', () => {
  for(const protection of [{out:true},{ghostT:3}]) {
    const g=field(), r=Object.assign(g.add(4.1,25),protection);
    g.vehicle.reset(0,0,0); g.vehicle.vz=90; g.rammer=true;
    g._damage=()=>assert.fail('protected hit');
    g.step();
    assert.ok(g.vehicle.vz<90 && r.v>25);
    assert.ok(!g.rewards && r.mode==='race' && !rivalContact(g,r,{}));
  }
});

test('remote AI uses the bridge takeoff even outside the rendered ramp window', () => {
  const g=field(), sec={theme:'skyway',gap0:0,gap1:45,idx:1};
  g.net.sectionAt=()=>sec;
  g.net.plan={list:[sec],ensure(){}};
  g.net.gapAt=z=>z>=0 && z<45 ? {z0:0,z1:45}:null;
  g.ramps=Object.assign(Object.create(Ramps.prototype),{live:new Map(),net:g.net});
  const r=g.add(-10,57);
  for(let i=0;i<350;i++) {
    g.step();
    if (r.s>5 && r.s<45) assert.ok(r.hop>2 && r.driver.trackBody.flight);
  }
  assert.ok(r.s>115 && !r.falls && !r.hop);
});

test('extreme AI-only collision transfers impulse before wrecking, without player credit', () => {
  const g=field(), a=g.add(0,98), b=g.add(4.58,10), c=g.add(9.16,10);
  g.step();
  assert.ok(c.v>20);
  assert.ok(a._bodyLive && b._bodyLive && !g.rewards);
  for(let i=0;i<12;i++) g.step();
  assert.ok(a.body.pos.toArray().every(Number.isFinite) && b.body.pos.z>a.body.pos.z && !g.rewards);
});

test('a falling player cannot get a roof KO on a protected car', () => {
  const g=field(), r=g.add(0,40);
  r.ghostT=3;
  g.vehicle.reset(0,0,0); g.vehicle.vz=40;
  Object.assign(g.air,{y:1.12,vy:-13,t0:5});
  g.skills={lv:{},syn:()=>false};
  g.step();
  assert.ok(!g.rewards && r.mode==='race' && g.air.y>=1.14);
});

test('an airborne AI can break an overhead beam without damaging the player', () => {
  for(const y of [2,6]) {
    const g=field(), r=g.add(0,60,0,y);
    const group=new Group();
    g.traps=Object.assign(Object.create(SpeedTraps.prototype),{
      live:new Map([[1,{z:0,route:g.route,group}]]),used:new Set()
    });
    g._breakFrame=Game.prototype._breakFrame;
    g._damage=()=>assert.fail('remote damage');
    g.step();
    assert.equal(group.visible,y===2);
    assert.equal(r.v<55,y===6);
    assert.ok(!g.rewards);
  }
});

test('shockwave respects height and a common epicentre cannot give NaN impulses', () => {
  for(const y of [0,22]) {
    const g=field(), r=g.add(0,0,0,y);
    g.step();
    g.race.shockwave(0,0,16,g);
    assert.equal(!!g.rewards,y===0);
    if (!y) assert.ok(r.body.vel.toArray().every(Number.isFinite));
  }
});

test('a loop shockwave throws the AI away and originates its reward on the visible deck', () => {
  const g=field('loop'), r=g.add(KINDS.loop.len*.4,55);
  g.step();
  const p=r.driver.position.clone(), f=r.driver.trackBody.frame;
  const origin=p.clone().addScaledVector(f.T,-4);
  let reward;
  g._takedownReward=(x,y,z)=>{ reward=[x,y,z]; };
  const carry=r.v*.6;
  g.race.shockwave(origin.x,origin.z,22,g,origin.y);
  assert.equal(r.mode,'down');
  assert.deepEqual(reward,p.toArray());
  assert.ok(Math.abs(r.body.vel.dot(f.T)-carry-14)<.1);
});

test('a gate beam slows a jumping AI but the empty opening does not', () => {
  for(const height of [5,8]) {
    const g=field(), r=g.add(0,60,0,height);
    const race=g.race;
    Object.assign(race,{gateZ:0,gate:new Group(),_hzUpdate(){},_gateContact:Race.prototype._gateContact});
    g._breakFrame=Game.prototype._breakFrame;
    g._damage=()=>assert.fail('remote damage');
    g.vehicle.reset(0,50,0); g.routeProj.z=50;
    g.step();
    Race.prototype.stepHazards.call(race,dt,g);
    assert.equal(race.gate.visible,height===5);
    assert.equal(r.driver.vehicle.vz<55,height===8);
    assert.ok(!g.rewards && !r.out);
  }
});

test('detached rivals interact with each other and traffic without changing race progress', () => {
  const g=field(), a=g.add(0,20), b=g.add(4.3,10);
  const traffic=new Traffic(new Group(),g.net);
  const sedan=Object.assign(traffic._take('sedan'),{
    route:g.route,zr:8.5,dir:1,l:0,lTarget:0,v:0,cruise:0,
    yOff:0,yawOff:0,spin:0,roll:0,pitchA:0,taken:false,free:false,_bodyLive:false
  });
  traffic._place(sedan); traffic.cars.push(sedan);
  for(const r of [a,b]) {
    g.race.takedown(r,g,'',0,r.v);
    r.body.vel.set(0,0,r.v); r.body.w.set(0,0,0);
  }
  traffic.solvePairs(g.race.list);
  assert.ok(b.body.pos.z-a.body.pos.z>=4.5 && sedan.z-b.body.pos.z>=4.5);
  assert.ok(sedan.vz>0 && a.body.vel.z<20 && !g.rewards);
  assert.equal(traffic.cars.length,1);
  assert.equal(a.s,0); assert.equal(b.s,4.3);
});

test('AI traverses generated stunt approaches at varied speeds and lanes', t => {
  const net=new RoadNetwork(7), done=new Set(), falls=[];
  let runs=0;
  for(const p of net.stuntsNear(0,500000)) {
    if(done.has(p.kind)) continue;
    done.add(p.kind);
    for (const [speed,lane] of [[42,1.75],[60,5.25],[85,1.75]]) {
      const g=field();
      g.race.net=g.net=net; g.route=net.main;
      const r=g.add(p.z0-25,speed,lane);
      const end=p.z0+p.len+8;
      for(let i=0;i<4500 && r.s<end && !r.falls;i++) {
        g.step();
        assert.ok(!r.out && !g.rewards && Number.isFinite(r.v+r.y+r.lat+r.s));
      }
      if (r.falls || r.s<end) falls.push([p.kind,speed,lane,Math.round(r.s-p.z0)]);
      runs++;
    }
  }
  t.diagnostic(JSON.stringify({runs,profiles:done.size,falls}));
  assert.equal(done.size,Object.keys(KINDS).length);
  assert.deepEqual(falls,[]);
});

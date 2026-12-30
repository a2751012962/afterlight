import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { fixture, airborne, types } from './trafficFixture.mjs';
import { applyTrick, trafficContact } from '../src/game/vehicleContact.js';
import { CAR_DIMS } from '../src/car/dimensions.js';

function flight(opts={}) {
  const {g}=fixture('sedan',{speed:55,...opts});
  g.traffic.scene=new Group();
  g.traffic.clear();
  Object.assign(g,{railContact:[0,0],railT:[-10,-10],obstacles:{list:[]},destr:{items:()=>[]}});
  airborne(g,4,6);
  return g;
}

function hold(g, airSteer, ticks) {
  for(let i=0;i<ticks;i++)
    g._physicsStep(1/120,{airSteer,steer:0,brake:0,throttle:0,nitro:0},1);
  return g.vehicle.x;
}

test('held air steering adjusts the landing line progressively in both directions', () => {
  for (const sign of [-1,1]) {
    const g=flight();
    const first=sign*hold(g,sign,30);
    const later=sign*hold(g,sign,60);
    assert.ok(first>.17 && first<.2 && later>1 && later<1.1, [first,later].join(','));
    const oneSecond=sign*hold(g,sign,30);
    assert.ok(oneSecond>1.45 && oneSecond<1.52, String(oneSecond));
    const released=sign*hold(g,0,24);
    assert.ok(released>=oneSecond && released<oneSecond+.2);
    assert.ok(Math.abs(g.vehicle.vx)<.01 && g.trackBody.flight);
    assert.ok(sign*hold(g,-sign,60)<released-.4);
  }
});

test('air steering leaves gravity, initial side speed and collision momentum intact', () => {
  const g=flight(), control=flight();
  for (const car of [g,control]) {
    car.vehicle.vx=2;
    hold(car,car===g ? 1 : 0,36);
    car.vehicle.vx-=8;
    hold(car,0,36);
  }
  assert.ok(g.vehicle.x>control.vehicle.x+.25 && g.vehicle.x<control.vehicle.x+.5);
  assert.ok(Math.abs(g.vehicle.vx-control.vehicle.vx)<.01);
  assert.ok(Math.abs(g.air.y-control.air.y)<.001 && Math.abs(g.air.vy-control.air.vy)<.001);
});

test('holding into the air wall does not store a sideways kick on release', () => {
  for (const sign of [-1,1]) {
    const g=flight({x:sign*8});
    const hit=hold(g,sign,60);
    assert.ok(sign*hit>8.3 && sign*hit<8.39);
    assert.ok(Math.abs(hold(g,0,60)-hit)<.01);
    assert.ok(!g.fall && !g.damage && !g.rewards);
    assert.ok(sign*hold(g,-sign,45)<8.15);
  }
});

test('short hops and long jumps land on the requested side of the unassisted line', () => {
  for (const [kind,phase] of [['skyjump',.1],['loop',.42],['helix',.42]]) {
    const land = sign => {
      const g=flight({kind,phase});
      airborne(g,.01,10.5);
      for(let i=0;i<420 && g.trackBody.flight;i++) hold(g,i<120 ? sign : 0,1);
      assert.ok(!g.fall && !g.trackBody.flight && g.air.landing && !g.rewards,kind);
      return {lateral:g.routeProj.lateral, halfLane:g.route.spec.laneW/2};
    };
    const neutral=land(0);
    for (const sign of [-1,1]) {
      const correction=sign*(neutral.lateral-land(sign).lateral);
      // Include the short coast after release, keeping a one-second input within half a lane.
      assert.ok(correction>.06 && correction<neutral.halfLane,kind+' '+correction);
    }
  }
});

test('upgraded steering moves the collision body on the same tick and releases without a kick', () => {
  for (const sign of [-1,1]) for (const level of [1,2]) {
    const g=flight({kind:'skyjump',phase:.01});
    g.skills.lv.aircontrol=level;
    const x=sign*hold(g,sign,30);
    assert.ok(x>(level===1 ? .31 : .45) && x<.55, String(x));
    const body=g.trackBody;
    assert.equal(body.lastX,g.vehicle.x);
    assert.ok(Math.abs(body.flight.x-g.vehicle.x)<.001);
    hold(g,0,26);
    assert.ok(Math.abs(body.airTrim)<.001 && Math.abs(g.vehicle.vx)<.01);
    assert.ok(!g.damage && !g.rewards && body.flight);
  }
});

test('rolling and reversing steering above moving traffic only scores a flyover', t => {
  let passes=0;
  for(const type of types) for(const idx of [0,1]) for(const sign of [-1,1]) for(const level of [0,2]) {
    const {g,c}=fixture(type,{kind:'skyjump',phase:.075,idx,offset:-35,speed:80,trafficSpeed:12});
    Object.assign(g,{railContact:[0,0],railT:[-10,-10],obstacles:{list:[]},destr:{items:()=>[]},
      rammer:true,fx:{ring(){}},_ctl:{steer:sign}});
    g.skills.lv.aircontrol=level;
    g._hop();
    assert.equal(g.trick?.kind,'roll');
    let above=false;
    for(let i=0;i<90;i++){
      const airSteer=i<34?sign:i<68?-sign:0;
      g._physicsStep(1/120,{airSteer,steer:0,brake:0,throttle:0,nitro:0},1);
      if(Math.abs(g.vehicle.z-c.z)<.5) {
        above=true;
        assert.ok(g.air.y>c.T.h+.5 && g.trick.t>g.trick.T/2);
      }
      g.skills._flyover(g,g.air);
    }
    assert.ok(above && c.z>45 && g.vehicle.z>c.z+5,type);
    assert.equal(g.skills.flyN,1,type);
    assert.ok(!c.taken && !c.free && !g.damage && !g.rewards,type);
    passes++;
  }
  t.diagnostic(JSON.stringify({passes}));
});

test('the same approach on a rising section hits a tall truck only at hull contact', () => {
  for(const sign of [-1,1]) {
    const {g,c}=fixture('truck',{kind:'skyjump',phase:.1,offset:-35,speed:80,trafficSpeed:12});
    Object.assign(g,{railContact:[0,0],railT:[-10,-10],obstacles:{list:[]},destr:{items:()=>[]},
      rammer:true,fx:{ring(){}},_ctl:{steer:sign}});
    g._hop();
    let contact=false;
    const hits=g._trafficHits;
    g._trafficHits=function(...args){
      if(!c.free && trafficContact(this,c,{})) contact=true;
      return hits.apply(this,args);
    };
    for(let i=0;i<90 && !c.free;i++){
      g._physicsStep(1/120,{airSteer:i<34?sign:-sign,steer:0,brake:0,throttle:0,nitro:0},1);
      if(!contact) assert.ok(!c.free && !g.damage && !g.rewards);
    }
    assert.ok(contact && c.free && g.damage && !c.taken && !g.rewards);
  }
});

test('countersteering and diving during a roll keeps the hull clear until wheels-down', t => {
  let cases=0, dives=0, rolls=0, gapMisses=0;
  for(const [kind,phase] of [['wallride',.28],['skyjump',.01],['helix',.78],['twister',.1],['wave',.9],['loop',.42],['tube',.42]]) {
    for(const idx of [0,1]) for(const sign of [-1,1]) for(const speed of [55,80]) {
      const g=flight({kind,phase,idx,speed});
      g._resetContact(); g.trackBody.syncContact(g);
      g.skills.lv={aircontrol:2,dive:2};
      g._ctl={steer:sign}; g.fx={ring(){}}; g.sparks={emit(){}};
      g._hop();
      const b=g.trackBody, tr=g.trick, last=b.frame.q.clone();
      const label=[kind,phase,idx,sign,speed].join('/');
      Object.assign(g,{spray:{},flameMat:{},waves:[],_chainBreak(){}});
      g._damage=(_,cause)=>assert.equal(cause,g.fall?'fall':'rail',label);
      if(tr) rolls++;
      for(let i=0;i<420 && g.air.y;i++){
        const airSteer=i<45?sign:i<90?-sign:0;
        g._physicsStep(1/120,{airSteer,steer:0,brake:1,throttle:0,nitro:0},1);
        if(g.fall) break;
        const f=b.frame, p=(b.flight||f.position).clone(), q=(b.flight?b.attitude:f.q).clone();
        if(tr && b.flight) applyTrick(tr,p,q);
        assert.ok(last.angleTo(q)<.16,label+' abrupt change at '+i);
        last.copy(q);
        if(b.flight && !f.air) {
          const n=f.N.clone().applyQuaternion(q.clone().invert());
          const bottom=p.sub(f.position).dot(f.N) - Math.abs(n.x)*CAR_DIMS.width/2
            - Math.abs(n.z)*CAR_DIMS.length/2 + Math.min(0,n.y)*.86;
          assert.ok(bottom>-.025,label+' hull clearance '+bottom);
        }
      }
      if(g.air.dived) dives++;
      if(g.fall) {
        assert.ok(kind==='skyjump' && b.frame.air && b.clearance < -1.5 && !g.air.landing && !g.rewards,label);
        assert.ok(g.run.gapFalls===1 && !g.trick && g.fall.remaining>0,label);
        gapMisses++;
        continue;
      }
      assert.ok(g.air.landing && !b.flight && !g.fall && !g.rewards,label);
      assert.ok(!tr || tr.t>=tr.T*.97,label+' unfinished roll');
      cases++;
    }
  }
  assert.equal(gapMisses,4);
  assert.ok(rolls>=16 && dives>=16,JSON.stringify({rolls,dives}));
  t.diagnostic(JSON.stringify({cases,rolls,dives,gapMisses}));
});

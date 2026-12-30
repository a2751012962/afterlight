import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Scene, Vector3 } from 'three';
import { SpeedTraps } from '../src/game/speedtraps.js';
import { Rivals } from '../src/game/rivals.js';
import { Vehicle } from '../src/car/physics.js';
import { TrackBody } from '../src/car/trackBody.js';
import { MainRoute, RoadNetwork } from '../src/world/roads.js';
import { KINDS } from '../src/world/stunts.js';
import { Game } from '../src/game/game.js';
import { Destructibles, DTYPES } from '../src/game/destructibles.js';
import { Traffic } from '../src/game/traffic.js';
import { Ramps } from '../src/game/ramps.js';
import { trafficContact } from '../src/game/vehicleContact.js';

const dt=1/120;
function field(height=()=>0, world) {
  const net=world || {
    mainAt(z,s) { s.x=s.tan=0; s.s=z; }, mainHeight:height,
    stuntAt:()=>null, gapAt:()=>null, forkAt:()=>null,
  };
  net.main ??= new MainRoute(net);
  const traffic=new Traffic(new Scene(),net);
  const g=Object.assign(Object.create(Game.prototype),{
    net,traffic,vehicle:new Vehicle(),route:net.main,air:{y:0,vy:0,t:0,t0:1},run:{},time:1,
    pos:new Vector3(),routeProj:{sin:0,cos:1,y:0,z:0,lateral:0},
    skills:{lv:{},syn:()=>false},_impactFx(){},_damage(){},_takedownReward(){this.kos++},
    debris:{burst(){}},audio:{blip(){}},say(){},kos:0
  });
  g.vehicle.reset(50,0,0);
  g.add=(z,speed,type='sedan',l=0,hop=0,vy=0)=>{
    const c=Object.assign(traffic._take(type),{
      route:net.main,zr:z,dir:speed<0?-1:1,l,lTarget:l,v:Math.abs(speed),cruise:Math.abs(speed),
      yawOff:0,yOff:hop,vy,spin:0,contactT:-10,free:false,crashT:0,taken:false,_bodyLive:false
    });
    traffic._place(c); traffic.cars.push(c); return c;
  };
  g.step=()=>{g.time+=dt;traffic.update(dt,g.vehicle,0);};
  return g;
}

test('all traffic body types lose tyre load over a crest in either direction',()=>{
  for(const type of ['hatch','sedan','van','truck']) for(const sign of [-1,1]) {
    const g=field(z=>-0.012*z*z),c=g.add(0,sign*30,type);
    for(let i=0;i<30;i++)g.step();
    assert.ok(c.root.position.y>-0.34 && c.root.position.y<-.27);
    assert.ok(c.driver.trackBody instanceof TrackBody && c.driver.vehicle instanceof Vehicle);
    assert.equal(c.driver.trackBody.load,0);
    assert.equal(c.driver.vehicle.p.mass,c.T.mass);
    assert.ok(sign*c.vz>29 && !c.taken);
    assert.ok(c.root.position.distanceTo(c.driver.trackBody.flight)<1e-6);
  }
});

test('a forward ramp launches traffic, and steering cannot move it sideways in mid-air',()=>{
  const g=field(), c=g.add(-10,36);
  g.traffic.ramps=Object.assign(Object.create(Ramps.prototype),{net:g.net,playerZ:0,
    live:new Map([[1,{route:g.route,z:0,l:0,w:4}]])});
  let peak=0,landed=false;
  for(let i=0;i<240;i++){
    g.step();
    if(c.air) {
      c.lTarget=3;
      peak=Math.max(peak,c.root.position.y);
      assert.ok(Math.abs(c.x)<.01);
    } else if(peak>0) { landed=true; break; }
  }
  assert.ok(peak>2 && landed && !c.taken && c.root.position.y>=0);
});

test('traffic and wrecks fall through missing roadway without vanishing at the lip',()=>{
  for(const loose of [false,true]) {
    const g=field(), c=g.add(-1,25);
    g.net.gapAt=z=>z>=0 && z<45?{z0:0,z1:45}:null;
    if(loose)g.traffic.launch(c,0,25,0,0,0);
    for(let i=0;i<36;i++)g.step();
    assert.ok(c.active && c.z>5 && c.root.position.y<-.09);
    assert.equal(g.kos,0);
  }
});

test('a fast car traverses a physical loop, a slow inverted one drops',()=>{
  const piece={kind:'loop',z0:0,len:KINDS.loop.len,idx:0};
  for(const slow of [false,true]) {
    const g=field(), c=g.add(slow?piece.len/2:-10,slow?2:66);
    g.net.stuntAt=z=>z>=0&&z<piece.len?piece:null;
    let inverted=false,apex;
    for(let i=0;i<(slow?45:1800);i++){
      g.step();
      assert.ok(c.active);
      apex??=c.root.position.y;
      if(new Vector3(0,1,0).applyQuaternion(c.root.quaternion).y<-.8)inverted=true;
      if(c.zr>piece.len+5)break;
    }
    assert.ok(inverted && !g.kos);
    if(slow)assert.ok(c.root.position.y<apex-.45 && c.air);
    else assert.ok(c.zr>piece.len);
  }
});

test('a descending traffic car gets support from the player roof without a boosted KO',()=>{
  const g=field(), c=g.add(0,20,'sedan',0,1.16,-6);
  g.vehicle.reset(0,0,0);g.vehicle.vz=45;g.rammer=true;
  g.step();g._trafficHits();
  assert.ok(c.root.position.y>=1.14 && c.vy>=0 && !c.taken);
  assert.equal(g.kos,0);
  assert.ok(!trafficContact(g,c,{}));
});

test('a car above a boosted player can pass overhead in both directions without a KO',()=>{
  for(const speed of [-28,22]) {
    const g=field(), c=g.add(4.1,speed,'van',0,3,-2);
    g.vehicle.reset(0,0,0);g.vehicle.vz=85;g.rammer=true;
    for(let i=0;i<22;i++) {
      g.step();g.vehicle.z+=g.vehicle.vz*dt;g._trafficHits();
      assert.ok(!g.kos && !c.taken && !c.free);
    }
  }
});

test('transition to wreck on a grade retains chassis pose and vertical speed',()=>{
  const g=field(z=>0.22*z), c=g.add(1,35,'sedan',0,2,4);
  g.step();
  const start=c.root.position.clone(), attitude=c.root.quaternion.clone();
  g.traffic.launch(c,c.vx,c.vz,c.vy,0,0);
  c.body.pose(c.root);
  assert.ok(c.root.position.distanceTo(start)<1e-6 && c.root.quaternion.angleTo(attitude)<1e-6);
  assert.ok(c.body.vel.y>10);
});

test('six-car queue transmits a player nose impact without pushing the first car back through the player',()=>{
  for(const reverse of [false,true]){
    const g=field(), cars=Array.from({length:6},(_,i)=>g.add(4.24+4.751*i,20));
    if(reverse)g.traffic.cars.reverse();
    g.step();
    g.vehicle.reset(0,0,0); g.vehicle.vz=32;
    g._trafficHits();
    g._solveTrafficChain();
    assert.ok(!trafficContact(g,cars[0],{}),'player overlap '+(cars[0].z-g.vehicle.z));
    assert.ok(cars.at(-1).vz>20 && !g.kos);
    for(let i=1;i<cars.length;i++)assert.ok(cars[i].z-cars[i-1].z>=4.749);
  }
});

test('a falling wreck above a jumping player cannot pop the player up through it',()=>{
  const g=field(), c=g.add(0,20);
  g.traffic.launch(c,0,20,-8,0,0);
  g.vehicle.reset(0,0,0);g.vehicle.vz=20;g.air.y=.8;g.air.vy=3;
  c.body.pos.y=.8+1.14+c.body.h.y-.02;
  g._trafficHits();
  assert.ok(g.air.y<=.8 && c.body.pos.y>=g.air.y+1.14+c.body.h.y-.001);
  assert.ok(c.body.vel.y>=g.air.vy && !g.kos);
});

test('a rearmost player being hit never gets a KO just for having boost active',()=>{
  const g=field(), c=g.add(-4.65,57);
  g.vehicle.reset(0,0,0);g.vehicle.vz=12;g.rammer=true;
  g.step();g._trafficHits();
  assert.ok(g.vehicle.vz>12 && c.vz<57 && !g.kos);
});

test('traffic stays in its lane in both directions around a generated bend',()=>{
  const net=new RoadNetwork(7);
  const g=field(undefined,net);
  for (const dir of [-1,1]) {
    g.traffic.clear();
    const c=g.add(dir===1?350:1050,22*dir,'sedan',dir*1.75);
    let worst=0;
    for(let n=0;n<3500;n++){
      g.vehicle.z=c.z-70;g.vehicle.x=c.x+30;
      g.step();
      worst=Math.max(worst,Math.abs(c.l-c.lTarget));
      assert.ok(c.active && !c.taken && Math.sign(c.vz)===dir);
    }
    assert.ok(worst<1.3,'lane error '+worst);
  }
});

test('a truck approaching the high side of a ramp cannot teleport onto its lip',()=>{
  const g=field(), c=g.add(8,-23,'truck');
  g.traffic.ramps=Object.assign(Object.create(Ramps.prototype),{net:g.net,playerZ:0,
    live:new Map([[1,{route:g.route,z:0,l:0,w:10,big:true}]])});
  let previous=c.root.position.clone();
  for(let i=0;i<60;i++){
    g.step();
    assert.ok(previous.distanceTo(c.root.position)<.45);
    assert.ok(c.z>4.7 && !g.kos);
    previous.copy(c.root.position);
  }
});

test('a vehicle already clear of a following car does not cause braking in mid-air',()=>{
  const g=field(), a=g.add(0,25),b=g.add(9,10,'sedan',0,3,0);
  g.step();
  assert.ok(b.air && a.v>=24.999);
});

test('real traffic landing on a rival stays above its roof without an AI or player KO',()=>{
  const g=field(), c=g.add(0,35,'sedan',0,1.17,-8);
  const race=new Rivals(null,g.net,[]);
  const r={s:0,lat:0,latV:0,v:35,hop:0,hopVy:0};
  race._place(r);g.step();
  race._trafficHits(r,g);
  assert.ok(c.root.position.y>=1.14 && c.vy>=0 && !g.kos && !c.taken);
});

test('a high speed diagonal near miss clears a tumbling car on a separate level',()=>{
  const g=field(), c=g.add(5,-45);
  g.traffic.launch(c,0,-45,0,0,0);
  c.body.pos.y=5;
  c.body.q.setFromAxisAngle(new Vector3(1,0,0),1.3);
  g.vehicle.reset(0,0,0);g.vehicle.vz=100;g.rammer=true;
  for(let i=0;i<9;i++){
    g.vehicle.z+=100*dt;g.step();g._trafficHits();g._solveTrafficChain();
    assert.ok(!g.kos && g.vehicle.vz===100);
  }
});

test('an inverted pileup tests a tumbling vehicle at its world pose, not its unfolded progress',()=>{
  const g=field(), piece={kind:'loop',z0:0,len:KINDS.loop.len,idx:0};
  g.net.stuntAt=z=>z>=0&&z<piece.len?piece:null;
  const z=piece.len*.45, c=g.add(z,50);
  g.vehicle.reset(0,z,0);g.vehicle.vz=65;
  g.trackBody=new TrackBody();g.ramps={live:new Map()};
  g.route.project(0,z,g.routeProj);
  g.pos.set(0,0,z);g.trackBody.syncContact(g);
  g.step();
  g.traffic.launch(c,0,5,0,1,0);
  const f=g.trackBody.frame;
  assert.ok(c.body.w.dot(f.N)>.95);
  c.body.pos.copy(f.position).addScaledVector(f.N,c.body.h.y).addScaledVector(f.T,4.25);
  c.x=c.body.pos.x; c.z=c.body.pos.z;
  assert.ok(Math.abs(c.z-z)>20);
  c.body.vel.copy(f.T).multiplyScalar(5);
  g._trafficHits();
  assert.ok(g.vehicle.vz<65 && c.body.vel.dot(f.T)>5 && !g.kos);
});

test('a truck upper box hits a gantry that a low hatch can clear without scoring',()=>{
  for(const type of ['truck','hatch']) {
    const g=field(), c=g.add(0,38,type,0,3.6,-1),group=new Group();
    g.traffic.game=g;
    g.traps=Object.assign(Object.create(SpeedTraps.prototype),{
      live:new Map([[1,{z:0,route:g.route,group}]]),used:new Set()
    });
    g.audio={blip(){}};g._sparks=()=>{};g.debris=null;
    g._damage=()=>assert.fail('traffic charged player damage');
    g.step();
    assert.equal(group.visible,type==='hatch');
    assert.equal(c.vz<37,type==='truck');
    assert.equal(g.kos,0);
  }
});

test('a pooled traffic car starts the next life with no prior flight or impact state',()=>{
  const g=field(),c=g.add(0,22,'sedan',0,3,-6);
  g.step();g.traffic.clear();
  const d=g.add(0,-24);
  g.step();
  assert.equal(d,c);
  assert.ok(!d.air && d.vz<0 && d.root.position.y===0 && !d.taken);
});

test('opposing traffic across every body combination cannot swap sides or hit across an air gap',t=>{
  const types=['hatch','sedan','van','truck'],g=field();
  let impacts=0,clearances=0,maxClosing=0;
  for(const left of types)for(const right of types)for(const speed of [30,50,72,100]) {
    for(const reverse of [false,true])for(const flying of [true,false]){
      g.traffic.clear();
      const a=g.add(-8,speed,left), b=g.add(8,-speed,right,0,flying?6:0);
      if(reverse)g.traffic.cars.reverse();
      let hit=false;
      for(let n=0;n<72;n++){
        g.step();
        const closing=a.vz-b.vz;
        if(g.traffic.solvePairs()){
          assert.ok(!flying && a.free && b.free,[left,right,speed].join());
          assert.ok(a.z<b.z && a.vz<b.vz && !g.kos);
          assert.ok(b.z-a.z>=(a.T.len+b.T.len)/2-.01);
          maxClosing=Math.max(maxClosing,closing);
          hit=true;
          impacts++;
          break;
        }
      }
      if(flying) {
        assert.ok(a.z>b.z && !a.free && !b.free && !g.kos);
        clearances++;
      } else assert.ok(hit,[left,right,speed].join());
    }
  }
  t.diagnostic(JSON.stringify({impacts,clearances,maxClosing}));
});

test('an upward hit from below cannot be credited as a player roof slam',()=>{
  for(const ascending of [true,false]){
    const g=field(), c=g.add(0,25,'sedan',0,ascending?1:0,ascending?13:0);
    g.vehicle.reset(0,0,0);g.vehicle.vz=25;g.rammer=true;
    g.step();
    g.air.y=c.root.position.y+c.T.h-.02;
    g.air.vy=ascending?1:-12;
    const momentum=()=>c.T.mass*c.vy + g.vehicle.p.mass*g.air.vy;
    const before=momentum();
    g._trafficHits();
    assert.equal(g.kos,ascending?0:1);
    if(ascending) assert.ok(g.air.vy>c.vy && Math.abs(momentum()-before)<1e-6);
    assert.ok(g.air.vy>0);
  }
});


// Start a bumper-width queue with a one-millimetre gap at every joint.
// The first car travels far enough to close those gaps in a single tick.
function queue(g, types, speed, reverse) {
  let z=0, half=0;
  const cars=types.map((type,i)=>{
    const c=g.add(0,i===0 ? speed : 15,type);
    const next=(c.T.len+.15)/2;
    c.zr=z+=i===0 ? 0 : half+next+.001;
    half=next;
    g.traffic._place(c);
    return c;
  });
  if(reverse)g.traffic.cars.reverse();
  return cars;
}

test('mixed heavy and light queues transmit a low-energy rear impact without crossing bumpers', t=>{
  const g=field(),failures=[];
  let worst=0,runs=0,tailImpulses=0;
  for (const length of [3,6,9,12]) for (const reverse of [false,true]) {
    for(const order of [['truck','hatch'],['van','sedan','truck'],['hatch','truck','sedan'],['sedan']]){
      g.traffic.clear();
      const cars=queue(g,Array.from({length},(_,i)=>order[i%order.length]),26,reverse);
      g.step();
      const momentum=()=>cars.reduce((p,c)=>p+c.T.mass*c.vz,0);
      const before=momentum();
      const frontMomentum=()=>cars.slice(-2).reduce((p,c)=>p+c.T.mass*c.vz,0);
      const beforeFront=frontMomentum();
      assert.ok(g.traffic.solvePairs());
      assert.ok(Math.abs(momentum()-before)<1e-6);
      assert.ok(cars.every(c=>!c.taken && c.root.position.distanceTo(c.driver.position)<1e-6));
      // A light hatch can lose its closing speed against a heavy truck.
      // Require momentum to reach the leading pair, but don't force the
      // last bumper to transfer an impulse when already separating.
      const tail=cars.at(-1), behind=cars.at(-2);
      assert.ok(frontMomentum()>beforeFront);
      if(tail.vz>15)tailImpulses++;
      else assert.ok(!tail.free && tail.vz>=behind.vz && tail.vz===15);
      let depth=0;
      for(let i=1;i<length;i++) {
        const a=cars[i-1],b=cars[i];
        depth=Math.max(depth,(a.T.len+b.T.len)/2+.15-(b.z-a.z));
      }
      worst=Math.max(worst,depth);
      runs++;
      if(depth>1e-5) failures.push({length,reverse,order,depth,tail:cars.at(-1).vz});
    }
  }
  t.diagnostic(JSON.stringify({mixedQueues:runs,worstOverlap:worst,tailImpulses,failures:failures.length}));
  assert.deepEqual(failures,[]);
});

test('a player squeezed between opposing traffic contacts is separated in the same tick',t=>{
  let worst=0,runs=0;
  const g=field();
  for(const front of ['sedan','truck','van','hatch'])for(const rear of ['sedan','truck','van','hatch'])for(const reverse of [false,true]){
    g.traffic.clear();
    g.vehicle.reset(0,0,0);g.vehicle.vz=20;
    const a=g.add(0,25,rear),b=g.add(0,15,front);
    for(const [c,dir] of [[a,-1],[b,1]]){
      c.zr=dir*(2.28+c.T.len/2+.075+.001);
      g.traffic._place(c);
    }
    if(reverse)g.traffic.cars.reverse();
    g.step();g.vehicle.z+=20*dt;
    g._solveTrafficChain(g._trafficHits());
    assert.ok(!g.kos && !a.taken && !b.taken);
    worst=Math.max(worst,2.28+a.T.len/2+.075-(g.vehicle.z-a.z),2.28+b.T.len/2+.075-(b.z-g.vehicle.z));
    runs++;
  }
  t.diagnostic(JSON.stringify({squeezes:runs,worstOverlap:worst}));
  assert.ok(worst<1e-5);
});

test('a centred ram pitches along the impact, mirrored bumper offsets reverse yaw regardless of cosmetic randomness',()=>{
  function hit(offset,random){
    const g=field(),c=g.add(4.8,-26);
    g.vehicle.reset(offset,0,0);g.vehicle.vz=64;g.rammer=true;
    const original=Math.random;
    try{
      Math.random=()=>random;
      g.step();g._trafficHits();
    }finally{Math.random=original;}
    assert.ok(c._bodyLive && g.kos===1);
    return c.body.w.clone();
  }
  const left=hit(-.6,.1),right=hit(.6,.1),middle=hit(0,.7);
  assert.ok(Math.abs(middle.y)<1e-6 && Math.abs(middle.z)<1e-6 && middle.x>1);
  assert.ok(Math.abs(left.y+right.y)<1e-6 && Math.abs(left.y)>.1);
  assert.ok(left.distanceTo(hit(-.6,.9))<1e-6);
});

function cargoField() {
  const g = field();
  g.destr = Object.assign(Object.create(Destructibles.prototype), {
    net:g.net, statics:[], dyn:[], broken:new Set(), shards:[], maxShards:320,
  });
  g.traffic.game = g;
  g.blasts = 0;
  g._explodeFx = () => g.blasts++;
  return g;
}

test('ordinary traffic breaks cargo only when its own hull reaches the item', t => {
  let hits=0, misses=0;
  const g=cargoField();
  for(const type of ['hatch','sedan','van','truck']) for(const dir of [-1,1]) {
    for(const item of Object.keys(DTYPES)) for(const speed of [18,55,96]) {
      for(const gap of [-.01,.01]) {
        g.traffic.clear(); g.destr.reset(); g.blasts=0;
        const c=g.add(0,speed*dir,type,0,4);
        const T=DTYPES[item];
        // A one-centimetre vertical clearance must not trigger even TNT.
        g.destr.drop(item,0,4-T.h-gap,0,0,0,-dir*15,.2);
        g.step();
        const hit=gap<0, label=[type,dir,item,speed,gap].join('/');
        assert.equal(g.destr.dyn.length,hit?0:1,label);
        assert.equal(g.destr.shards.length,hit?T.shards+4:0,label);
        assert.equal(g.blasts,Number(hit && !!T.explosive),label);
        assert.equal(c._bodyLive,hit && !!T.explosive,label);
        if(hit) {
          hits++;
          assert.ok(Math.abs(c.vz)<speed-.025,label);
          g.step();
          assert.equal(g.destr.shards.length,T.shards+4,label);
        } else {
          misses++;
          assert.ok(!c.free && !c.taken,label);
        }
        assert.equal(g.kos,0,label);
      }
    }
  }
  t.diagnostic(JSON.stringify({hits,misses}));
});

test('rotated wrecks break a second crate with the visible roof and leave the one above intact', () => {
  for(const type of ['hatch','sedan','van','truck']) {
    const g=cargoField(), c=g.add(0,30,type);
    g.traffic.launch(c,0,40,0,0,0);
    const b=c.body;
    b.pos.y=8;
    b.q.setFromAxisAngle(new Vector3(1,0,0),Math.PI/2);
    g.destr.drop('crate',0,8+b.h.z+.01,0,0,0,0,0);
    g.destr.drop('crate',0,8+b.h.z-.01,0,0,0,0,0);
    const upper=g.destr.dyn[0];
    g.step();
    assert.deepEqual(g.destr.dyn,[upper],type);
    assert.equal(g.destr.shards.length,16);
    assert.ok(b.vel.z<39.8 && c.vz===b.vel.z);
    assert.equal(g.kos,0);
  }
});

test('an oncoming crate slows a car more than a moving crate going its way', () => {
  function run(cargoSpeed) {
    const g=cargoField(), c=g.add(0,40);
    g.destr.drop('crate',0,0,2,0,0,cargoSpeed,0);
    g.step();
    assert.equal(g.destr.dyn.length,0);
    return c.vz;
  }
  assert.ok(run(-25)<run(25)-1);
});

test('two cars sharing a tick cannot both shatter the same obstacle', () => {
  const g=cargoField();
  g.add(-2.8,30); g.add(2.8,-30);
  g.destr.statics.push({id:'shared',type:'crate',x:0,y:0,z:0,yaw:0});
  g.step();
  assert.equal(g.destr.statics.length,0);
  assert.equal(g.destr.shards.length,16);
  assert.equal(g.kos,0);
});

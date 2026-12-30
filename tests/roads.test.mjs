import { RoadNetwork, biomeAt } from '../src/world/roads.js';
import assert from 'node:assert/strict';
const net = new RoadNetwork();
const s = {};
let maxTan = 0, maxJump = 0, prevX = null, maxK = 0, maxGrade = 0, prevY = null;
for (let z = -390; z < 60000; z += 0.5) {
  net.main.sample(z, s);
  maxTan = Math.max(maxTan, Math.abs(s.tan));
  maxK = Math.max(maxK, Math.abs(s.k));
  if (prevX !== null) { maxJump = Math.max(maxJump, Math.abs(s.x - prevX - s.tan * 0.5)); maxGrade = Math.max(maxGrade, Math.abs(s.y - prevY) / 0.5 * s.cos); }
  prevX = s.x; prevY = s.y;
}
console.log('main max heading deg', (Math.atan(maxTan) * 180 / Math.PI).toFixed(1), 'min radius', (1 / maxK).toFixed(1), 'max x jump err', maxJump.toFixed(4), 'max grade', (maxGrade*100).toFixed(1)+'%');
const forks = net.plan.forks.filter(f => f.z0 < 60000);
console.log('forks', forks.length, forks.slice(0, 8).map(f => `${f.type}@${f.z0.toFixed(0)}-${f.z1.toFixed(0)} side${f.side}`).join(' | '));
for (const f of forks) {
  const alt = net.alt(f);
  let mt = 0, mk = 0, pt = null, mg=0, py=null;
  for (let z = f.z0; z <= f.z1; z += 0.5) {
    alt.sample(z, s); mt = Math.max(mt, Math.abs(s.tan));
    if (pt !== null) { const dpsi = Math.atan(s.tan) - Math.atan(pt); const ds = 0.5 / s.cos; mk = Math.max(mk, Math.abs(dpsi / ds)); mg=Math.max(mg, Math.abs(s.y-py)/ds); }
    pt = s.tan; py=s.y;
  }
  if (Math.atan(mt) > 1.15 || 1/mk < 40 || mg > 0.1) console.log('  WARN fork', f.type, f.z0.toFixed(0), 'maxHeading', (Math.atan(mt)*57.3).toFixed(0), 'minR', (1/mk).toFixed(0), 'grade', (mg*100).toFixed(1));
}
const feats = net.plan.features.filter(f => f.zc < 60000);
console.log('features', feats.length, feats.slice(0,6).map(f=>`${f.kind}@${f.zc.toFixed(0)} ${biomeAt(f.zc)}`).join(' | '));
// fork overlaps
for (let i = 1; i < forks.length; i++) assert.ok(forks[i].z0 >= forks[i-1].z1);
assert.ok(maxJump < 0.01 && maxGrade < 0.11 && maxK < 1/90);
const p = {}; net.main.sample(1234.5, s); net.main.project(s.x + s.nx*3, 1234.5 + s.nz*3, p); console.log('project lateral (expect 3):', p.lateral.toFixed(3), 'z', p.z.toFixed(3));
assert.ok(Math.abs(p.lateral-3) < 0.01 && Math.abs(p.z-1234.5) < 0.01);

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PointLight,Vector3} from 'three';
import {Game} from '../src/game/game.js';

test('tunnel volumes precede entry, survive promotion to the direct pool and clear on exit',()=>{
  const game=Object.assign(Object.create(Game.prototype),{
    vehicle:{x:0,z:0},inTunnel:false,tunnelBlend:0,boss:{present:false},
    world:{lamps:[new Vector3(9,8,0)],tunnelLights:[[-3,6,4],[3,6,4],[-3,6,13],[3,6,13]]},
    poolLights:Array.from({length:4},()=>new PointLight()),distantLights:[],
  });
  const active=lights=>lights.filter(l=>l.intensity>0).map(l=>[l.position.x,l.position.z,l.intensity]).sort();
  const all=()=>active([...game.poolLights,...game.distantLights]);
  game._roadLights(false);
  assert.deepEqual(active(game.poolLights),[[9,0,55]]);
  const expected=[[-3,4,13],[3,4,13],[-3,13,13],[3,13,13],[9,0,55]].sort();
  assert.deepEqual(all(),expected);
  game.inTunnel=true;
  game._roadLights(false);
  assert.equal(active(game.poolLights).length,4);
  assert.deepEqual(all(),expected);
  game.vehicle.z=300;
  game._roadLights(false);
  assert.deepEqual(all(),[]);
});

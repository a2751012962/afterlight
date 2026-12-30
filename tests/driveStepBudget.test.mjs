import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/game/game.js';
import { DriveStepBudget } from '../src/game/driveStepBudget.js';

function replay(frames,auto=true) {
  const clock=new DriveStepBudget();
  const state={time:0,run:{time:0},acc:0,timeScale:1,slowT:0,hitStop:0,
    _driveSlice(_ctl,_first,tick){if(tick)this.steps++;}};
  const counts=[];
  for(const dt of frames){
    state.steps=0;
    const seconds=clock.advance(dt,auto);
    assert.ok(seconds>0 && seconds<=.1);
    Game.prototype._advanceDrive.call(state,seconds,{});
    counts.push(state.steps);
  }
  return {time:state.run.time,counts};
}

test('an isolated stall spreads physics work without losing ticks or elapsed time',()=>{
  const frames=[...Array(30).fill(1/60),.1,...Array(30).fill(1/60)];
  const raw=replay(frames,false), paced=replay(frames);
  assert.equal(raw.counts[30],12);
  assert.ok(Math.max(...paced.counts)<=5);
  assert.ok(Math.abs(paced.time-1.1)<1e-9);
  assert.equal(paced.counts.reduce((s,n)=>s+n,0),132);
});

test('steady refresh rates keep their original simulation steps',()=>{
  for(const fps of [10,20,30,60,90,120,165]){
    const frames=Array(50).fill(1/fps);
    assert.deepEqual(replay(frames),replay(frames,false));
  }
});

test('repeated stalls cannot accumulate unbounded lag and new runs have a clean clock',()=>{
  const clock=new DriveStepBudget();
  let behind=0;
  for(const dt of [1/60,...Array(30).fill(.1),...Array(20).fill(1/60)]){
    behind+=dt-clock.advance(dt,true);
    assert.ok(behind>=-1e-9 && behind<=.067);
  }
  assert.ok(behind<1e-9);
  assert.ok(clock.advance(.1,true)<.1);
  clock.reset();
  assert.equal(clock.advance(1/60,true),1/60);
});

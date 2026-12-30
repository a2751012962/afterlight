import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawingRatio, qualityTier, streamBudget } from '../src/render/drawingBuffer.js';

function pixels(w,h,dpr=1,cap=2,max=8192) {
  const ratio=drawingRatio(w,h,dpr,cap,max);
  return [Math.floor(w*ratio),Math.floor(h*ratio)];
}

test('manual high retains QHD supersampling',()=>{
  for(const [w,h] of [[1280,720],[1536,864],[1920,1080],[1229,691],[900,600],[390,844]]) {
    const [x,y]=pixels(w,h,1.25,2);
    assert.ok(Math.max(x,y)>=2560 && Math.min(x,y)>=1440);
    assert.ok(Math.abs(x/w-y/h)<=1/Math.min(w,h));
  }
});
test('auto keeps the high preset and adapts only distant scenery work',()=>{
  assert.equal(qualityTier('auto'),'high');
  for (const tier of ['high','medium','low']) assert.equal(qualityTier(tier),tier);
  assert.ok(streamBudget(.05) < streamBudget(.012));
  assert.ok(streamBudget(.1) > 0);
  assert.ok(streamBudget(.01) <= 1);
});
test('manual lower tiers avoid forcing QHD in smaller windows',()=>{
  assert.equal(drawingRatio(1280,720,1,1.5,8192),1);
  assert.deepEqual(pixels(390,844,3,1.5),[585,1266]);
  assert.deepEqual(pixels(390,844,3,1),[390,844]);
});
test('native and high density displays retain their higher pixel counts',()=>{
  assert.deepEqual(pixels(2560,1440),[2560,1440]);
  assert.deepEqual(pixels(3840,2160),[3840,2160]);
  assert.deepEqual(pixels(1920,1080,2),[3840,2160]);
});
test('a hidden or excessively wide viewport cannot allocate a giant target',()=>{
  assert.deepEqual(pixels(1,1),[1,1]);
  assert.deepEqual(pixels(3840,2160,1,2,2048),[2048,1152]);
  assert.ok(pixels(3200,1)[0]<=4096);
});

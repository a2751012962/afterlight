export function makeGain(ctx, gain) { const node = ctx.createGain(); node.gain.value = gain; return node; }

export function oscillator(ctx, type, frequency) {
  const node = ctx.createOscillator(); node.type = type; if (frequency !== undefined) node.frequency.value = frequency;
  return node;
}

export function biquad(ctx, type, frequency, Q) {
  const node = ctx.createBiquadFilter(); node.type = type; if (frequency !== undefined) node.frequency.value = frequency; if (Q !== undefined) node.Q.value = Q;
  return node;
}

export function bufferSource(ctx, buffer, loop) { const node = ctx.createBufferSource(); node.buffer = buffer; if (loop !== undefined) node.loop = loop; return node; }

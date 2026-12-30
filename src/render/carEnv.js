// Road reflections for car paint and glass. The car gets its own env map (darker sky, side light
// panels) so the clear coat shows crisp highlight lines over deep colour instead of mirroring the
// bright sky as a pink wash. Cars register their materials; the atmosphere pushes each new map.
let tex = null; const users = new Set();

function apply(M) { for (const k of ['paint', 'glass']) { const m = M[k]; if (!m) continue; if (!m.envMap !== !tex) m.needsUpdate = true; m.envMap = tex; } }

export function useRoadEnv(mats) { users.add(mats); apply(mats); }

export function releaseRoadEnv(mats) { users.delete(mats); const t = tex; tex = null; apply(mats); tex = t; }

export function setRoadCarEnv(t) { tex = t; for (const M of users) apply(M); }

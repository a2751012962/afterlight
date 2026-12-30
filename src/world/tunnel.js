// The mesh, vehicle envelope and camera sample the same eight arch segments.
const profiles = new WeakMap();
export function tunnelProfile(route) {  // Tunnel tube: inner surface polygon in (l, y)
  if (profiles.has(route)) return profiles.get(route);
  const W = route.half + route.shoulder + 0.4, pts = []; pts.push([-W, -0.1], [-W, 1.0], [-W, 4.3]); const rise = 2.6;
  const N = 8;
  for (let i = 1; i < N; i++) { const a = Math.PI - (i / N) * Math.PI; pts.push([Math.cos(a) * W, 4.3 + Math.sin(a) * rise]); }
  pts.push([W, 4.3], [W, 1.0], [W, -0.1]);
  profiles.set(route, pts);
  return pts;
}

export function tunnelHeight(route, lateral) {
  const pts = tunnelProfile(route);
  for (let i = 3; i <= 10; i++) {
    const [x, y] = pts[i], [lastX, lastY] = pts[i - 1];
    if (lateral <= x) return lastY + (y - lastY) * Math.max(0, (lateral - lastX) / (x - lastX));
  }
  return 4.3;
}

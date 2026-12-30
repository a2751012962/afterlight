import { FX } from '../game/tree.js';

const P = {  // Line icons for the garage tree (24×24, stroke = currentColor). One per stat effect, branch and keystone.
  // stats
  power: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', drive: '<path d="M5 6l6 6-6 6M12 6l6 6-6 6"/>', drag: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/>',
  mu: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
  stiff: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3.5 10h17M12 14v7"/>',
  stab: '<path d="M3 17h18M6 17l6-10 6 10"/><circle cx="12" cy="13" r="1.5"/>',
  brake: '<circle cx="12" cy="12" r="6"/><path d="M5 6a9 9 0 0 0 0 12M19 6a9 9 0 0 1 0 12M12 9v3.5M12 15v.01"/>',
  mass: '<path d="M8 8a4 4 0 0 1 8 0"/><path d="M5 9h14l2 12H3z"/>', dur: '<path d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-3 4.5 4.5 0 0 1 8 3c0 6-8 11-8 11z"/>',
  armor: '<path d="M12 2 4 5v6c0 5 3.5 9 8 11 4.5-2 8-6 8-11V5z"/>',
  regen: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  cap: '<rect x="7" y="6" width="10" height="16" rx="3"/><path d="M10 2h4v4h-4zM7 12h10"/>',
  gain: '<rect x="4" y="8" width="8" height="14" rx="2"/><path d="M18 14V4M14 8l4-4 4 4"/>',
  burst: '<path d="M12 22c4 0 7-3 7-7 0-5-5-7-4-13-4 2-6 6-5 9-2-1-3-3-3-4-2 2-2 5-2 8 0 4 3 7 7 7z"/>',
  drift: '<path d="M4 18c0-7 5-12 12-12"/><path d="M13 3l3 3-3 3"/><path d="M4 22v-2M8 21l-1-2" />',
  prize: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8"/>', dist: '<path d="M5 22V3M5 4h12l-2 4 2 4H5"/>',
  mission: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>', pickup: '<path d="M12 2l5 8-5 12-5-12z"/><path d="M7 10h10"/>',
  gem: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9 3 7.5 9 12 21l4.5-12L15 3"/>',
  handling: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M3.5 10h17M12 14v7"/>',  // branches
  body: '<path d="M3 15l2-6h14l2 6v4H3z"/><circle cx="7.5" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/><path d="M6 9l2-4h8l2 4"/>',
  nitro: '<rect x="7" y="6" width="10" height="16" rx="3"/><path d="M10 2h4v4h-4z"/><path d="M12 11l-2 4h4l-2 4"/>',
  sponsor: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20"/>',
  flag: '<path d="M5 22V3M5 4h12l-2 4 2 4H5"/>', play: '<path d="M7 4l13 8-13 8z"/>', pause: '<path d="M8 5v14M16 5v14"/>',  // ui
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  home: '<path d="M3 11l9-8 9 8M5 9v12h14V9"/>', redo: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M20 4v5h-5"/>',
  pin: '<path d="M12 22s7-7 7-12a7 7 0 0 0-14 0c0 5 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>', road: '<path d="M8 3 4 21M16 3l4 18M12 4v3M12 11v3M12 18v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8"/>',
  chainlink: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  gauge: '<path d="M4 18a9 9 0 1 1 16 0"/><path d="M12 14l4-5"/>', target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-2 0-3h3a4 4 0 0 0 4-4c0-5-4-9-9-9z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  gift: '<rect x="3" y="8" width="18" height="5"/><path d="M5 13v8h14v-8M12 8v13M12 8c-2-4-6-4-6-1s6 1 6 1zM12 8c2-4 6-4 6-1s-6 1-6 1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>', sfx: '<path d="M2 12h3l3-7 4 14 3-9 2 2h5"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>', mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l5 6M22 9l-5 6"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>', phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  tilt: '<rect x="7" y="2" width="10" height="20" rx="2" transform="rotate(20 12 12)"/>',
  pedal: '<rect x="7" y="3" width="10" height="16" rx="2"/><path d="M9 7h6M9 11h6M9 15h6M12 19v3"/>', expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  vibrate: '<rect x="8" y="3" width="8" height="18" rx="2"/><path d="M4 8v8M20 8v8"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
  out: '<circle cx="12" cy="12" r="9"/><path d="M8 8l8 8M16 8l-8 8"/>', skill: '<path d="M12 2l2.4 5.6L20 8l-4.3 4 1.2 6L12 15l-4.9 3 1.2-6L4 8l5.6-.4z"/>',
  car: '<path d="M3 15l2-6h14l2 6v4H3z"/><circle cx="7.5" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>', info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v.01"/>',
  missile: '<path d="M5 19l4-4M14 4l6 0 0 6-9 9-6-6z"/><path d="M8 13l3 3"/>', jump: '<path d="M4 20h16M7 16c2-8 8-12 13-12"/><path d="M16 4h4v4"/>',
  hand: '<path d="M8 13V5a1.5 1.5 0 0 1 3 0v6M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V6a1.5 1.5 0 0 1 3 0v7c0 5-3 8-7 8s-6-3-7-6l-1-3a1.5 1.5 0 0 1 3-1l1 2"/>',
  rescue: '<path d="M4 12a8 8 0 1 0 8-8"/><path d="M4 4v4h4M12 8v4l3 2"/>', crosshair: '<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9z"/>', check: '<path d="M4 12l5 5L20 6"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  launch: '<path d="M5 19c-1-3 0-6 2-8l6-6c2-2 5-2 6-2 0 1 0 4-2 6l-6 6c-2 2-5 3-8 2z"/><path d="M9 15l-4 4M7 11l-3 1M13 17l-1 3"/>',  // keystones
  draft: '<path d="M3 9h9M3 13h13M3 17h9"/><path d="M15 6l4 7-4 7" />', redline: '<path d="M4 18a9 9 0 1 1 16 0"/><path d="M12 14l5-5"/><path d="M18 18h3" stroke-width="3"/>',
  overclock: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/><path d="M20 3v4M22 5h-4"/>', lander: '<path d="M4 21h16"/><path d="M12 3v12M7 10l5 5 5-5"/>',
  skimmer: '<path d="M4 5v14M20 5v14"/><path d="M12 4v16" stroke-dasharray="2 3"/><path d="M9 9l3-3 3 3"/>',
  rammer: '<path d="M2 12h8M7 8l4 4-4 4"/><path d="M14 6l2 3 3-2-1 4 4 1-4 2 1 4-3-2-2 3"/>',
  ironheart: '<path d="M12 21s-8-5-8-11a4.5 4.5 0 0 1 8-3 4.5 4.5 0 0 1 8 3c0 6-8 11-8 11z"/><path d="M12 9v4M10 11h4"/>',
  fulltank: '<rect x="7" y="6" width="10" height="16" rx="3"/><path d="M10 2h4v4h-4z"/><rect x="9" y="9" width="6" height="11" rx="1" fill="currentColor"/>',
  chain: '<path d="M12 22c4 0 7-3 7-7 0-5-5-7-4-13-4 2-6 6-5 9-2-1-3-3-3-4-2 2-2 5-2 8 0 4 3 7 7 7z"/><path d="M9 15a3 3 0 1 0 3-3"/>',
};
P.light = P.mass; P.heavy = P.armor; P.tank = P.cap; P.quick = P.gain;
P.grip = P.mu;

export function icon(name, cls = '') {
  const d = P[name] || P.star;
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

export function fxChips(fx, k = 1) {  // a node's effect as icons: "[bolt] +4%  [chevrons] +1%" (per level unless k says otherwise)
  return Object.entries(fx)
    .map(([key, v]) => {
      const f = FX[key], val = v * k; let t;
      if (f.add) t = `+${Math.round(val)}`; else if (f.sec) t = `+${val.toFixed(2).replace(/0$/, '')}s`; else t = `${f.pct < 0 ? '−' : '+'}${Math.round(val * 1000) / 10}%`;
      return `<span class="fxc" title="${f.name}">${icon(key)}<b>${t}</b></span>`;
    })
    .join('');
}
// a keystone's effect: [[icon, text], ...]
export function keyChips(list) { return list.map(([ic, t]) => `<span class="fxc">${ic ? icon(ic) : ''}${t ? `<b>${t}</b>` : ''}</span>`).join(''); }

export function hydrateIcons(root = document) {  // static markup: <x data-ic="gear">设置</x> gets the icon put in front of its text
  for (const el of root.querySelectorAll('[data-ic]')) { if (el.querySelector(':scope > svg.ic')) continue; el.insertAdjacentHTML('afterbegin', icon(el.dataset.ic)); }
}

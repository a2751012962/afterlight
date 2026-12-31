import { headlights, lampGlints, updateHeadlights } from './render/headlights.js';
// AFTERLIGHT / 余晖公路 — bootstrap, render pipeline, state machine and screen flow.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { ScenePass } from './render/scenePass.js';
import { drawingRatio, qualityTier, streamBudget } from './render/drawingBuffer.js';
import { DriveStepBudget } from './game/driveStepBudget.js';
import { prepareTerrainTextures } from './render/terrainTex.js';
import { addDisplayHall } from './render/displayHall.js';
import { World, CHUNK } from './world/world.js';
import { FantasySky, fantasyTick, updateArcLights, arcLights, finPositions } from './world/fantasy.js';
import { biomeWeights, biomeAt, WORLD_SEED } from './world/roads.js';
import { Atmosphere } from './render/atmosphere.js';
import { Game } from './game/game.js';
import { Voice } from './audio/voice.js';
import { Tilt } from './tilt.js';
import { CameraRig } from './game/camera.js';
import { RoadGame } from './engine.js';
import { Input } from './input.js';
import { AudioSys } from './audio/audio.js';
import { PRIZE } from './game/prizes.js';
import { Progress, PAINTS, RIMS } from './game/progression.js';
import { runXp, TIERS, NODES, KEYS } from './game/tree.js';
import { fxChips, keyChips, icon, hydrateIcons } from './ui/icons.js';
// the next thing to buy, drawn as icons: [bolt] +4% Lv 3
const upHtml = (up) => (up.kind === 'node' ? `${fxChips(NODES[up.key].fx)} <small>Lv ${progress.lv(up.key) + 1}</small>` : keyChips(KEYS[up.key].fx));
import { CarModel, carRim, carFx } from './car/carModel.js';
import { leafLight } from './world/props.js';
import { Hud } from './ui/hud.js';
import { GarageUI } from './ui/garage.js';
import { clamp, damp, formatInt } from './util.js';
import { loadPhotoAssets, loadGarageHDR, gradedHDR } from './render/photoAssets.js';
import { loadCarAsset } from './car/carAsset.js';
import { loadIslandLight } from './world/skyIsles.js';
import { loadPropAssets } from './world/propAssets.js';
import { releaseRoadEnv } from './render/carEnv.js';
import { accelerationLevel, createGradePass, updateSpeedLines, updateImpact } from './render/speedfx.js';
import { CarReflection } from './render/carReflect.js';
import { placeGroundShadow } from './render/groundLight.js';
import { prepareRanges } from './world/ranges.js';
import { PaintProbe } from './render/paintProbe.js';
import { watchWear } from './render/wear.js';
import { CAM_BLOCKERS } from './world/stunts.js';

const $ = (id) => document.getElementById(id);
// yield to the browser (paint + input) without depending on rAF, which stalls in background tabs
const _mc = new MessageChannel(), _mq = []; _mc.port1.onmessage = () => _mq.shift()?.(); const nextFrame = () => new Promise((r) => { _mq.push(r); _mc.port2.postMessage(0); });
const screens = ['loading', 'menu', 'pause', 'settings', 'results', 'garage', 'confirm'];
function showScreen(id, on = true) { $(id).classList.toggle('show', on); }
function only(...ids) { for (const s of screens) showScreen(s, ids.includes(s)); }
function setLoad(f, text) { $('loadBar').style.width = Math.round(f * 100) + '%'; if (text) $('loadText').textContent = text; }
// Start network requests and worker generation before the driver initializes WebGL.
const terrainReady = prepareTerrainTextures();
const bootAssets = Promise.all([prepareRanges(), loadPhotoAssets(), loadCarAsset(), loadPropAssets(), loadIslandLight()]);
// ---------------------------------------------------------------- renderer
let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false }); } catch (e) {
  only(); showScreen('nogl');
  throw e;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; $('app').appendChild(renderer.domElement);
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  // keep the current run: it can be continued after reloading
  try { if (game && game.active && !game.wrecked) game.persist(); } catch (_) {}
  $('noglTitle').textContent = '3D 渲染中断'; $('noglText').textContent = '画面中断 · 已存档。可尝试：'; only(); showScreen('nogl');
});

const isTouch = 'ontouchstart' in window || matchMedia('(pointer: coarse)').matches; if (isTouch) document.body.classList.add('touch');

const scene = new THREE.Scene(), carRefl = new CarReflection(), paintProbe = new PaintProbe(), camFill = new THREE.PointLight(0xf2f4ff, 5, 16, 2); scene.add(camFill);
camFill.userData.fillOnly = true;
const lensGlints=lampGlints(); scene.add(lensGlints);
// Both the road reflection and the main camera read the same transforms.
scene.matrixAutoUpdate = scene.matrixWorldAutoUpdate = false;
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, .68, 6000);
// garage studio scene with the real car model
const gScene = new THREE.Scene(); gScene.background = new THREE.Color(0x141619); const gCam = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 100);
let garageStudio = null, garageUplights = null;
function buildGarageEnv() {  // reflections for the showroom car: the studio scene, plus the photographed neon room once it has loaded
  const studio = garageStudio, pm = new THREE.PMREMGenerator(renderer);
  // a real photographed neon studio (CC0 HDRI) behind the softbox strips: the clear coat then mirrors
  // actual room detail instead of a flat grey box mostly desaturated: the room's pink neon otherwise dyes the paint and the wheels
  const hdr = !studio.userData.room && gradedHDR('ferndale_studio_06', 0.0, window.__gGain ?? 0.12);
  if (hdr) {
    const room = new THREE.Mesh(new THREE.SphereGeometry(30, 64, 32), new THREE.MeshBasicMaterial({ map: hdr, side: THREE.BackSide })); studio.children[0].visible = false;
    studio.add(room); studio.userData.room = room;
  }
  if (gScene.environment) gScene.environment.dispose();
  gScene.environment = pm.fromScene(studio, 0, 0.1, 100, { size: 1024 }).texture; gScene.environmentIntensity = 1.55; pm.dispose();
}
function initGarage() {
  // photo-studio environment: a dark room with long softbox strips, so the clear coat shows the crisp
  // highlight lines that sell car paint (a uniform room reflection just reads as plastic)
  const studio = new THREE.Scene(); studio.add(new THREE.Mesh(new THREE.BoxGeometry(40, 16, 40), new THREE.MeshBasicMaterial({ color: 0x23272e, side: THREE.BackSide })));
  const strip = (w, h, x, y, z, rx, ry, c) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0); studio.add(m);
  };
  for (const x of [-4.4, -2.0, 2.0, 4.4]) strip(1.05, 16, x, 7.5, 0, Math.PI / 2, 0, new THREE.Color(2.4, 2.6, 2.8));
  // two thin bands on the back wall: crisp reflected lines on the clear coat instead of one broad wash
  strip(16, 0.5, 0, 2.2, -19.5, 0, 0, new THREE.Color(1.5, 1.6, 1.9)); strip(16, 0.25, 0, 4.4, -19.5, 0, 0, new THREE.Color(2.0, 2.2, 2.6));
  strip(12, 1.6, -19.5, 2.4, 0, 0, Math.PI / 2, new THREE.Color(3.2, 2.5, 1.7)); strip(12, 1.6, 19.5, 2.4, 0, 0, -Math.PI / 2, new THREE.Color(1.8, 2.2, 3));
  strip(40, 0.6, 0, 0.4, 19.5, 0, Math.PI, new THREE.Color(.65, .72, .77));
  // broad low softboxes at the sides, so wheel faces and lower flanks read as metal rather than black
  strip(30, 2.4, -19.4, 0.6, 0, 0, Math.PI / 2, new THREE.Color(0.6, 0.62, 0.68)); strip(30, 2.4, 19.4, 0.6, 0, 0, -Math.PI / 2, new THREE.Color(0.6, 0.62, 0.68));
  garageStudio = studio;
  garageUplights = addDisplayHall(gScene);
  // Cool rim lights from either side, plus a neutral overhead softbox.
  for (const [x, col] of [[-5, 0xb9e6ff], [5, 0xf0f5ff]]) {
    const lamp = new THREE.SpotLight(col, 52, 30, .58, .86, 1.65);
    lamp.position.set(x, 5.35, -5.4);
    lamp.target.position.set(0, .86, -.45);
    gScene.add(lamp, lamp.target);
  }
  const key = new THREE.SpotLight(0xfff8ef, 68, 40, .64, .82, 1.6);
  key.position.set(3, 9, 4); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0004;
  gScene.add(key, key.target); const rim = new THREE.DirectionalLight(0x9fc4ff, 1.4); rim.position.set(-6, 3, -6); gScene.add(rim);
  gScene.add(new THREE.HemisphereLight(0xd4eaff, 0x778794, 1.02));
  gCar = new CarModel(0x9c0c08); releaseRoadEnv(gCar.mats); // the garage car reflects the studio
  gCar.root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    // the studio's light strips mirrored in the canopy as a white zebra over the cabin: dim the glass reflection on the showroom car only
    const m = o.material;
    if (m && m.isMeshPhysicalMaterial && m.transparent && m.color && m.color.getHex() === 0x182a35) {
      m.opacity = .91; m.roughness = 0.076; m.clearcoatRoughness = 0.04; m.envMapIntensity = 0.32; m.specularIntensity = 0.4;
    }
  });
  gCar.mats.rim.envMapIntensity = .78;
  // Limit the lower softbox return on machined wheel faces in the studio.
  gCar.mats.spoke.envMapIntensity = .64;
  gCar.mats.hub.envMapIntensity = .62;
  gCar.mats.disc.envMapIntensity = .46;
  gCar.mats.carbon.envMapIntensity = .66;
  gScene.add(gCar.root); garageUI = new GarageUI(progress, audio, () => syncGarageCar());
}
// ---------------------------------------------------------------- systems
const progress = new Progress(), settings = progress.data.settings, input = new Input(), audio = new AudioSys();
const voice = new Voice(audio), tilt = new Tilt(), tiltMeterEl = document.getElementById('tiltMeter'); let world;
let atmo, fantasySky, game, hud;
let camRig, garageUI, gCar;
// ---------------------------------------------------------------- quality
const QUAL = {
  // never render below the CSS resolution: an upscaled frame makes the car look blurry; save cost elsewhere
  low: { pr: 1, sh: 'low', samples: 2, view: 820 }, medium: { pr: 1.5, sh: 'medium', samples: 2, view: 1050 },
  high: { pr: 2, sh: 'high', samples: 4, view: 1250 },
};
let qLevel = 'high', composer, renderPass;
let gradePass = null; const _dbs = new THREE.Vector2(); const _sunW = new THREE.Vector3();
const _camF = new THREE.Vector3();
function resolveQuality() { return qualityTier(settings.quality); }
let resizePending = true, pendingQuality = null, pauseDirty = false, revealDrive = false;
const context = renderer.getContext();
const maxDimension = Math.min(renderer.capabilities.maxTextureSize,
  context.getParameter(context.MAX_RENDERBUFFER_SIZE), ...context.getParameter(context.MAX_VIEWPORT_DIMS));
function syncSize() {
  resizePending = false; const w = Math.max(1, innerWidth); const h = Math.max(1, innerHeight);
  const ratio = drawingRatio(w,h,devicePixelRatio,QUAL[qLevel].pr,maxDimension);
  const size = renderer.getSize(_dbs);
  if (size.x !== w || size.y !== h || renderer.getPixelRatio() !== ratio) {
    // Resize at frame start so the browser never presents the cleared canvas between frames.
    renderer.setDrawingBufferSize(w, h, ratio); camera.aspect = gCam.aspect = w / h; camera.updateProjectionMatrix(); gCam.updateProjectionMatrix();
    renderer.getDrawingBufferSize(_dbs); composer?.setSize(_dbs.x, _dbs.y);
  }
  const sizePx=renderer.getDrawingBufferSize(_dbs);
  const tier={low:'低',medium:'中',high:'高'}[qLevel];
  $('sQualityNote').dataset.tier=qLevel;
  $('sQualityNote').textContent=(settings.quality==='auto' ? '自动 · '+tier+' · ' : '')+
    '渲染分辨率 '+sizePx.x+' × '+sizePx.y;
}

function configureComposer(Q) {
  if (!composer) {
    const size = renderer.getDrawingBufferSize(_dbs), rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false });
    composer = new EffectComposer(renderer, rt);
    // Work in integer drawing-buffer pixels, including at fractional display scales.
    composer.setPixelRatio(1); renderPass = new ScenePass(scene, camera, Q.samples); composer.addPass(renderPass);
    // The final pass writes to the screen. Reuse one HDR intermediate on every frame.
    gradePass = createGradePass(); gradePass.needsSwap = false; composer.addPass(gradePass);
  }
  renderPass.setSamples(Q.samples, qLevel);
}
function applyQuality(level) {
  qLevel = level; const Q = QUAL[level]; syncSize(); atmo?.setShadowQuality(Q.sh);
  const compact = isTouch && level !== 'high';
  world?.setViewDistance(compact ? (level === 'low' ? 620 : 820) : Q.view, compact);
  configureComposer(Q);
}
addEventListener('resize', () => { resizePending = true; });
// ---------------------------------------------------------------- state
let settingsReturn = 'menu', menuOrbit = 0, lastResults = null;
let confirmCb = null, wreckHandled = false;

function askConfirm(text, cb) { $('cText').textContent = text; confirmCb = cb; showScreen('confirm'); $('cNo').focus(); }
$('cNo').onclick = () => { showScreen('confirm', false); confirmCb = null; audio.blip('ui', 0.4); };
$('cYes').onclick = () => { showScreen('confirm', false); const cb = confirmCb; confirmCb = null; cb && cb(); };
// ---------------------------------------------------------------- world prep
async function buildRoad(z, ahead, onProgress) {
  const need = Math.ceil((world.ahead + world.behind) / CHUNK) + 1;
  for (let i = 0; i < 600 && !world.isReady(z, ahead); i++) {
    world.update(z, onProgress ? 12 : 5, 1);
    onProgress?.(Math.min(1, world.chunks.size / need));
    await nextFrame();
  }
}
async function prepareWorld(z, text = '铺路中…') {
  if (world.isReady(z, world.ahead)) return;
  engine.show('loading'); only('loading'); setLoad(0, text);
  let far = false;
  for (const ci of world.chunks.keys()) if (Math.abs(ci * CHUNK - z) > 2500) far = true;
  if (far) world.clear();
  await buildRoad(z, world.ahead, f => setLoad(Math.min(0.95, f)));
  try {
    await prepareShaders();
  } catch (error) {
    console.warn('Route prewarm unavailable, compiling on first use', error);
  } finally {
    setLoad(1);
  }
}

// Compile for the HDR scene target. The driver can work on programs while
// the first road finishes building. Re-seeded routes can introduce new variants.
async function prepareShaders(firstZ) {
  renderer.setRenderTarget(carRefl.rt);
  try {
    const compile = () => renderer.compileAsync(scene, camera);
    if (firstZ === undefined) await compile();
    else {
      const shaders = game.prewarm(compile);
      setLoad(.88, '准备起跑…');
      await Promise.all([shaders, buildRoad(firstZ, world.ahead)]);
      setLoad(.97);
    }
    for (const program of renderer.info.programs) program.getUniforms();
  } finally {
    renderer.setRenderTarget(null);
  }
}
function showcase(z) { game.newRun(z); game.active = false; game._visual(0.016); game._hud(); menuOrbit = 0.6; }
// ---------------------------------------------------------------- menu
function fillMenu() {
  const d = progress.data; $('menuCurrency').textContent = formatInt(d.currency); const R = progress.rating(); const DL = progress.driver();
  $('menuRating').innerHTML = `${icon('star')}<b>Lv ${DL.lv}</b> · ${icon('car')}<b>${R.cls}</b> <span class="num">${R.pi}</span>`;
  // what to chase next: an upgrade (with how close you are), today's bonus, a grudge, a new look
  const nAff = progress.affordable(); $('garageBadge').classList.toggle('hidden', !nAff); $('garageBadge').textContent = nAff ? `↑${nAff}` : ''; const goals = [];
  const up = progress.cheapest();
  if (up) {
    const f = Math.min(1, d.currency / up.p);
    goals.push(
      `<div class="mg${f >= 1 ? ' ready' : ''}"><span class="mg-up">${f >= 1 ? icon('up') : ''}${upHtml(up)}</span><b class="num">◆ ${formatInt(Math.min(d.currency, up.p))} / ${formatInt(up.p)}</b><i style="--f:${f.toFixed(3)}"></i></div>`
    );
  } else {
    const nextT = TIERS.find((t) => t.lv > DL.lv);  // nothing open is left to buy: the next driver level opens the next tier
    goals.push(nextT ? `<div class="mg"><span>${icon('lock')}${nextT.name} · ${icon('star')}${nextT.lv}</span><b class="num">Lv ${DL.lv}</b></div>` : `<div class="mg ready"><span>${icon('check')}改装全满</span></div>`);
  }
  // driver level: how far to the next one
  goals.push(`<div class="mg small xp"><span>${icon('star')}Lv ${DL.lv}${DL.need ? ` · ${formatInt(DL.cur)}/${formatInt(DL.need)}` : ' · MAX'}</span><i style="--f:${DL.need ? (DL.cur / DL.need).toFixed(3) : 1}"></i></div>`);
  if (d.notice && d.notice.kind === 'refund') {  // the v4 rework handed old parts back as ◆: say so once
    goals.unshift(`<div class="mg ready notice"><span>${icon('gift')}零件返还</span><b class="num">+◆ ${formatInt(d.notice.amount)}</b></div>`);
  }
  const dl = progress.dailyLeft(); goals.push(`<div class="mg small${dl ? '' : ' used'}"><span>${icon('calendar')}${dl ? `任务 ×2 · 剩 ${dl}` : '×2 明日刷新'}</span></div>`);
  if (d.nemesis) goals.push(`<div class="mg small grudge"><span>${icon('target')}${d.nemesis}</span><b>+60 ◆</b></div>`);
  const look = [...PAINTS, ...RIMS].find((it) => !progress.isUnlocked(it));
  if (look) {
    const pr = progress.unlockProgress(look), cur = pr ? (pr.unit === 'km' ? pr.cur.toFixed(1) : pr.cur) : '';
    goals.push(`<div class="mg small look"><span>${icon('palette')}${look.name}</span><b class="num">${look.unlock.text}${pr ? ` · ${cur}/${pr.need}` : ''}</b></div>`);
  }
  $('menuGoals').innerHTML = goals.join(''); const sel = $('startSel'); sel.innerHTML = '';
  for (const p of d.startPoints) {
    const o = document.createElement('option'); o.value = String(p.z); o.textContent = `${p.name} · ${(p.z / 1000).toFixed(1)} km`; sel.appendChild(o);
  }
  sel.value = String(d.startZ); const r = d.records; let html = '';
  if (r.runs > 0)
    html = `${icon('trophy')}<b class="num">${(r.bestDist / 1000).toFixed(2)} km</b> · ${icon('road')}<b class="num">${(r.totalDist / 1000).toFixed(1)} km</b> · ${icon('flag')}<b class="num">${r.runs}</b><br>${icon('star')}<b class="num">${formatInt(r.bestScore)}</b> · ${icon('chainlink')}<b class="num">${r.bestCombo}</b>` +
      (r.bestTrap || r.totalMissions ? ` · ${icon('gauge')}<b class="num">${r.bestTrap ? r.bestTrap + ' km/h' : '—'}</b> · ${icon('target')}<b class="num">${r.totalMissions}</b>` : '');
  else html = '沿海岸，一路向前';
  if (progress.loadError === 'corrupt') html += '<br><span style="color:#ffb4a6">存档损坏 · 已备份</span>';
  if (progress.loadError === 'storage') html += '<br><span style="color:#ffb4a6">无法存档</span>';
  $('menuStats').innerHTML = html; const run = d.run; $('btnContinue').classList.toggle('hidden', !run);
  if (run) $('continueInfo').innerHTML = `${icon('road')}${(run.dist / 1000).toFixed(2)} km · ${icon('dur')}${Math.round(run.durability)}`;
  $('btnStart').classList.toggle('primary', !run);
}
const scenic = $('scenic'); let chasePreview = false;
scenic.addEventListener('click', () => {
  chasePreview = !chasePreview;
  scenic.setAttribute('aria-pressed', String(chasePreview)); scenic.textContent = chasePreview ? '返回侧视' : '切换视角';
});
function enterMenu() {
  keepAwake(false);
  engine.show('menu'); only('menu', ...($('loading').classList.contains('show') ? ['loading'] : [])); hud.show(false); $('touch').classList.add('hidden');
  fillMenu(); game.applyCosmetics(); audio.setDriving(false); ($('btnContinue').classList.contains('hidden') ? $('btnStart') : $('btnContinue')).focus({ preventScroll: true });
}
$('startSel').addEventListener('change', async (e) => {
  const z = Number(e.target.value); progress.data.startZ = z; progress.save(); await prepareWorld(z, '前往起点…');
  showcase(z); enterMenu();
});

function closeSavedRun() {  // close an in-progress saved run (fold it into records) before starting fresh
  const run = progress.data.run; if (!run) return;
  const rec = progress.data.records; rec.bestDist = Math.max(rec.bestDist, run.dist || 0); rec.bestScore = Math.max(rec.bestScore, run.score || 0);
  rec.bestCombo = Math.max(rec.bestCombo, run.bestChain || 0); rec.bestCurrency = Math.max(rec.bestCurrency, run.earned || 0); rec.totalMissions += run.missionsDone || 0;
  rec.totalDist += run.dist || 0; rec.runs++; progress.addXp(runXp((run.dist || 0) / 1000, run.missionsDone || 0, run.raceWins || 0)); progress.data.run = null;
  progress.save();
}
// ---------------------------------------------------------------- phone steering (tilt / auto throttle)
const tiltWanted = () => isTouch && settings.steer === 'tilt';
function applyControls(gesture) {  // gesture: true when called from a tap, the only time iOS lets us ask for the motion sensor
  const want = tiltWanted(); document.body.classList.toggle('tilt', want); tilt.setSensitivity(settings.tiltSens ?? 0.5); input.autoGas = isTouch && !!settings.autoGas;
  if (!want) tilt.disable(); else if (gesture) tilt.enable();
}
let wakeLock = null;  // keep the phone screen on while driving: with tilt + auto throttle nobody touches it for minutes
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
  } catch (_) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => {
  // the browser drops the lock when the tab is hidden; take it back on return if still racing
  if (document.visibilityState === 'visible' && engine.mode === 'driving') keepAwake(true);
});
const recal = () => tilt.calibrate();  // turning the phone around changes which way is "level": start from the new grip
if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', recal); else window.addEventListener('orientationchange', recal);
const driveSteps = new DriveStepBudget();
function createDrive() {  // a second after the run starts: no sensor readings means no tilt (desktop browser, denied, insecure page) -> buttons
  driveSteps.reset();
  wreckHandled = false;
  this.time.delayedCall(1500, () => {
    if (engine.mode !== 'driving' || !tiltWanted() || tilt.ok) return;
    document.body.classList.remove('tilt'); hud.toast(tilt.supported ? '重力未授权 · 改按键' : '无重力 · 改按键', 'bad');
  });
}

function goFullscreen() {  // phones: the browser bars eat a fifth of a portrait screen; go full screen on the tap that starts a run
  if (!isTouch || settings.fullscreen === false || document.fullscreenElement) return;
  const el = document.documentElement, req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!req) return; // iPhone Safari: no element full screen, "Add to Home Screen" is the way
  try { const p = req.call(el, { navigationUI: 'hide' }); if (p && p.catch) p.catch(() => {}); } catch (_) {}
}
// race moments felt in the hand: [on, off, on…] in ms
const HAPTIC = { cnt: 12, go: 45, launch: [20, 30, 25], win: [40, 60, 40, 60, 120], eliminated: [120, 60, 200], ko: 30, multi: [25, 30, 25], lock: [15, 40, 15], bossdown: [40, 50, 80], gate: 20 };
let buzzAt = 0;  // short vibrations on phones that support them (Android; iPhone browsers ignore navigator.vibrate)
function buzz(pattern) {
  if (!isTouch || settings.haptics === false || !navigator.vibrate) return;
  const now = performance.now();
  if (typeof pattern === 'number' && now - buzzAt < 90) return;  // single taps are rate-limited; a pattern (stall, elimination, win) always gets through
  buzzAt = now;
  try { navigator.vibrate(pattern); } catch (_) {}
}
async function beginRun(resume) {
  clearNotice(); goFullscreen(); audio.start(); applyAudio();
  applyControls(true); let z;
  if (resume && progress.data.run) z = progress.data.run.z; else { closeSavedRun(); z = progress.data.startZ; }
  const firstDrive = progress.data.records.runs === 0 && z === 0;  // Start new drivers on the coast pictured on the title screen. Subsequent runs shuffle the route.
  const seed = resume && progress.data.run ? progress.data.run.seed ?? WORLD_SEED : firstDrive ? WORLD_SEED : (Math.random() * 0x7fffffff) | 1;
  if (world.net.seed !== seed) { world.net.reseed(seed); world.clear(); }
  await prepareWorld(z, resume ? '回到路上…' : '铺路中…');
  if (resume && progress.data.run) game.resume(progress.data.run); else game.newRun(z);
  game.persist(); camRig.snap();
  hud.reset(); revealDrive = true;
  engine.show('driving'); audio.setDriving(true); audio.setPaused(false);
  renderer.domElement.focus?.(); tilt.calibrate();
  if (isTouch) keepAwake(true);
}
$('btnStart').onclick = () => { if (progress.data.run) askConfirm('覆盖旧旅程？◆ 保留', () => beginRun(false)); else beginRun(false); };
$('btnContinue').onclick = () => beginRun(true);
// the rework notice stays on the menu until the player moves on
function clearNotice() { if (!progress.data.notice) return; progress.data.notice = null; progress.save(); }
$('btnGarage').onclick = () => { clearNotice(); enterGarage(); }; $('btnSettings').onclick = () => openSettings('menu');
// ---------------------------------------------------------------- pause
function pause() {
  if (engine.mode !== 'driving' || game.wrecked) return;
  engine.pauseRace();
}
function showPause() {
  pauseDirty = true; input.clear(); keepAwake(false);
  game.stopEffects(); audio.setPaused(true); voice.stop(); game.persist();
  showScreen('pause'); const slow = game.vehicle.speed < 2; $('pEnd').disabled = !slow; $('pEndNote').textContent = slow ? '◆ 已存入' : '先停车 · <7 km/h';
  const r = game.run, dura = Math.max(0, Math.round((r.durability / game.stats.durability) * 100));
  $('pSummary').innerHTML =
    `<span>${icon('road')}<b>${(r.dist / 1000).toFixed(2)}</b> km</span><span>◆ <b>${Math.round(r.earned)}</b></span><span>${icon('dur')}<b>${dura}%</b></span>`;
  const M = game.missions;
  $('pMissions').innerHTML = M.list
    .map((m) => `<span class="${m.done ? 'done' : ''}">${M.text(m)}<i>${m.done ? '✓' : `${m.prog % 1 ? m.prog.toFixed(1) : m.prog}/${m.goal}`}</i></span>`)
    .join('');
  // every skill this run has picked up (the driving HUD only shows the ones you press)
  const lv = game.skills.lv, own = Object.keys(lv).filter((k) => lv[k] > 0); $('pSkills').classList.toggle('hidden', !own.length);
  $('pSkills').innerHTML = own.length
    ? `<h4>${icon('skill')}技能 ${own.length}</h4><div>` +
      own .map((k) => { const c = game.skills.card(k); return `<span style="--c:${c.css}">${c.name}<i>${lv[k] >= c.max ? 'MAX' : 'Lv' + lv[k]}</i></span>`; }) .join('') +
      '</div>'
    : '';
  $('pResume').focus();
}
function resume() {
  if (engine.mode !== 'paused') return;
  goFullscreen(); only(); engine.resumeRace(); audio.setPaused(false);
  // the player may hold the phone differently after a break; settings may also have changed in the pause menu
  applyControls(true); tilt.calibrate(); if (isTouch) keepAwake(true);
}
$('btnPause').onclick = () => pause(); $('pResume').onclick = resume; $('pEnd').onclick = () => { if (game.vehicle.speed < 2) finishRun('end'); };
$('pRestart').onclick = () => askConfirm('重开？◆ 保留', () => { finishRun('silent'); beginRun(false); }); $('pSettings').onclick = () => openSettings('pause');
$('pMenu').onclick = () => {
  game.persist(); game.endRun(); audio.setPaused(false); hud.show(false);
  showcase(game.run.z);
  enterMenu();  // keep the saved run (with its damage) for "继续旅程"
};
// ---------------------------------------------------------------- settings
function applyAudio() {
  audio.setVolumes(settings.master, settings.music, settings.sfx, settings.muted);
  voice.set(!settings.muted && (settings.voice ?? 1) > 0.01, Math.min(1, (settings.voice ?? 1) * 1.3 * Math.min(1, settings.master * 1.4)));
}
function openSettings(from) {
  settingsReturn = from; $('sMaster').value = settings.master; $('sMusic').value = settings.music; $('sSfx').value = settings.sfx;
  $('sMute').checked = settings.muted; $('sVoice').value = settings.voice ?? 0.9; $('sQuality').value = settings.quality;
  $('sMinimap').checked = settings.minimap; $('sSteer').value = settings.steer || 'buttons'; $('sTilt').value = settings.tiltSens ?? 0.5;
  $('sAutoGas').checked = !!settings.autoGas; $('sFull').checked = settings.fullscreen !== false; $('sHaptic').checked = settings.haptics !== false; only('settings');
  if (from === 'menu') showScreen('menu');
  $('sBack').focus();
}
function closeSettings() { progress.save(); showScreen('settings', false); if (settingsReturn === 'pause') showScreen('pause'); else enterMenu(); }
function bindSetting(id, key, conv) { $(id).addEventListener('input', () => { settings[key] = conv($(id)); applyAudio(); progress.save(); }); }
bindSetting('sMaster', 'master', (e) => Number(e.value)); bindSetting('sVoice', 'voice', (e) => Number(e.value)); bindSetting('sMusic', 'music', (e) => Number(e.value));
bindSetting('sSfx', 'sfx', (e) => Number(e.value)); bindSetting('sMute', 'muted', (e) => e.checked); bindSetting('sMinimap', 'minimap', (e) => e.checked);
$('sQuality').addEventListener('change', (e) => { settings.quality = e.target.value; progress.save(); pendingQuality = resolveQuality(); });
$('sSteer').addEventListener('change', (e) => {
  settings.steer = e.target.value;
  if (settings.steer === 'tilt') settings.autoGas = true;  // tilt steering frees the left thumb but keeps the right one busy: turn auto throttle on with it
  $('sAutoGas').checked = !!settings.autoGas; progress.save(); applyControls(true);
});
$('sTilt').addEventListener('input', (e) => { settings.tiltSens = Number(e.target.value); progress.save(); applyControls(false); });
$('sAutoGas').addEventListener('change', (e) => { settings.autoGas = e.target.checked; progress.save(); applyControls(false); });
$('sFull').addEventListener('change', (e) => {
  settings.fullscreen = e.target.checked; progress.save(); if (!settings.fullscreen && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
});
$('sHaptic').addEventListener('change', (e) => { settings.haptics = e.target.checked; progress.save(); if (settings.haptics) buzz(30); });
$('sBack').onclick = closeSettings;
$('sReset').onclick = () => askConfirm('清空存档？不可撤销', () => { try { localStorage.removeItem('afterlight.save'); } catch (_) {} location.reload(); });
// ---------------------------------------------------------------- results
function finishRun(kind) {
  keepAwake(false); const r = game.run; const d = progress.data; const rec = d.records;
  const lockedBefore = [...PAINTS, ...RIMS].filter((it) => !progress.isUnlocked(it)).map((it) => it.id), prevBest = rec.bestDist, prevScore = rec.bestScore;
  rec.bestDist = Math.max(rec.bestDist, r.dist); rec.bestScore = Math.max(rec.bestScore, Math.round(r.score)); rec.bestCombo = Math.max(rec.bestCombo, r.bestChain);
  rec.bestCurrency = Math.max(rec.bestCurrency, r.earned); rec.totalMissions += r.missionsDone || 0; rec.totalDist += r.dist; rec.runs++;
  const xpGain = runXp(r.dist / 1000, r.missionsDone || 0, r.raceWins || 0), xp = { gain: xpGain, ...progress.addXp(xpGain) }; d.run = null; progress.save();
  game.endRun(); if (kind === 'silent') return;
  const unlocked = [...PAINTS, ...RIMS].filter((it) => lockedBefore.includes(it.id) && progress.isUnlocked(it)); lastResults = { kind, r, prevBest, prevScore, unlocked, xp };
  engine.show('results');
}
let lastHoverBtn = null;
function showResults() {
  const { kind, r, prevBest, prevScore, unlocked, xp } = lastResults; hud.show(false); $('touch').classList.add('hidden');
  only('results'); const out = kind === 'wreck'; $('rTitle').textContent = out ? (r.outPlace ? `第 ${r.outPlace} 名 · 出局` : '挑战失败') : '收车';
  $('results').classList.toggle('out', out); $('results').classList.toggle('won', !out || (r.raceWins || 0) > 0); const km = (r.dist / 1000).toFixed(1);
  voice.say('result', r.dist > prevBest && prevBest > 0 ? `新纪录！行驶 ${km} 公里` : out ? `比赛结束，行驶 ${km} 公里` : `旅程结束，行驶 ${km} 公里`, 3);

  const mm = Math.floor(r.time / 60), ss = String(Math.floor(r.time % 60)).padStart(2, '0');
  $('rCause').innerHTML = (kind === 'wreck' ? r.wreckCause || '出局' : `停车 · ${icon('dur')}${Math.round(r.durability)}`) + ` · ${icon('clock')}${mm}:${ss}`;
  const cells = [
    ['road|距离', `${(r.dist / 1000).toFixed(2)} km`, r.dist > prevBest ? '新纪录' : `最佳 ${(Math.max(prevBest, r.dist) / 1000).toFixed(2)} km`, true],
    ['gem|收入', `◆ ${formatInt(r.earned)}`, '已存入', true], ['star|分数', formatInt(r.score), r.score > prevScore ? '新纪录' : `最佳 ${formatInt(prevScore)}`],
    ['chainlink|连续', `${r.bestChain}`, `倍率 ×${r.bestMult.toFixed(1)}`], ['skimmer|擦身', `${r.nearMisses}`, `漂移 ×${r.drifts}`],
    ['trophy|比赛', `夺冠 ×${r.raceWins || 0}`, `淘汰 ×${r.raceOut || 0}`],
    ['skill|技能', `${Object.values(r.skills || {}).reduce((a, b) => a + b, 0)} 级`, Object.keys(r.skills || {}).length ? '本局构筑' : '捡道具'],
    ['target|任务', `×${r.missionsDone || 0}`, (r.missionsDone || 0) ? '逐个加难' : '看左上角'],
  ];
  $('rGrid').innerHTML = cells
    .map(([a, b, c, gold]) => `<div class="r-cell"><label>${icon(a.split('|')[0])}${a.split('|')[1]}</label><b class="num${gold ? ' gold' : ''}">${b}</b><small>${c}</small></div>`)
    .join('');
  const notes = [];
  if (r.dist > prevBest && prevBest > 0) notes.push(`<span class="new">${icon('trophy')}新纪录 +${((r.dist - prevBest) / 1000).toFixed(2)} km</span>`);
  else if (prevBest > r.dist) notes.push(`${icon('trophy')}差 ${((prevBest - r.dist) / 1000).toFixed(2)} km`);
  for (const u of unlocked) notes.push(`<span class="new">${icon('unlock')}${u.name}</span>`);
  if (r.prizes.length) notes.push(`${icon('gift')}BOSS 奖品 · ${r.prizes.map((id) => PRIZE[id]?.name).filter(Boolean).join('、')}`);
  const d = progress.data;  // next goal: cheapest upgrade
  // (the next upgrade gets its own progress bar under the income breakdown)
  const best = progress.cheapest(), nextLook = [...PAINTS, ...RIMS].find((it) => !progress.isUnlocked(it));
  if (nextLook) notes.push(`${icon('palette')}${nextLook.name} · ${nextLook.unlock.text}`);
  $('rNotes').innerHTML = notes.join('<br>'); renderIncome(this.tweens, r, best, xp);
  // something affordable: the garage button says so
  const nAff = progress.affordable(); $('rGarage').innerHTML = nAff ? `${icon('wrench')}改装<span class="badge">${nAff}</span>` : `${icon('wrench')}改装`;
  $('rGarage').classList.toggle('hot', nAff > 0); $('rAgain').focus();
}
$('rAgain').onclick = () => beginRun(false);
// where this run's money came from, the total counting up, and how far it moved the next upgrade
const INCOME_NAMES = { dist: '里程', drive: '技巧', race: '比赛', mission: '任务', ko: '击倒', smash: '破坏', boss: 'Boss', explore: '探索', pickup: '碎晶', skill: '技能' };
const INCOME_ICONS = { dist: 'road', drive: 'drift', race: 'trophy', mission: 'target', ko: 'rammer', smash: 'out', boss: 'missile', explore: 'pin', pickup: 'pickup', skill: 'skill' };
function renderIncome(tweens, r, up, xp) {
  const inc = Object.entries(r.income || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]), total = inc.reduce((a, [, v]) => a + v, 0) || 1; let html = '';
  if (inc.length)
    html += `<h4>收入</h4>` + inc.map(([k, v]) => `<div class="ri"><span>${icon(INCOME_ICONS[k] || 'gem')}${INCOME_NAMES[k] || k}</span><i style="--f:${(v / total).toFixed(3)}"></i><b class="num">◆ ${formatInt(v)}</b></div>`).join('');
  const d = progress.data;
  if (xp) {
    // driver level: this run's XP filling the bar, level-ups and the tiers they opened
    const L = progress.driver(), f1 = L.need ? L.cur / L.need : 1, f0 = xp.after > xp.before ? 0 : Math.max(0, (L.cur - xp.gain) / (L.need || 1));
    html =
      `<div class="rxp${xp.after > xp.before ? ' up' : ''}"><span>${icon('star')}<b>Lv ${L.lv}</b>${xp.after > xp.before ? ` <em>${icon('up')}+◆ ${formatInt(xp.paid)}</em>` : ''}</span><div class="bar"><s style="--f:${f0.toFixed(3)}"></s><i style="--f0:${f0.toFixed(3)};--f:${f1.toFixed(3)}"></i></div><b class="num">+${formatInt(xp.gain)} XP</b></div>` +
      xp.opened.map((i) => `<div class="rxp-open">${icon('unlock')}第 ${TIERS[i].name} 层</div>`).join('') +
      html;
  }
  if (up) {
    const before = Math.max(0, d.currency - r.earned - ((xp && xp.paid) || 0)), f0 = Math.min(1, before / up.p), f1 = Math.min(1, d.currency / up.p);
    html += `<div class="rup${f1 >= 1 ? ' ready' : ''}"><span class="mg-up">${upHtml(up)}</span><div class="bar"><s style="--f:${f0.toFixed(3)}"></s><i style="--f0:${f0.toFixed(3)};--f:${f1.toFixed(3)}"></i></div><b class="num">${f1 >= 1 ? icon('up') : `◆ ${formatInt(d.currency)} / ${formatInt(up.p)}`}</b></div>`;
  }
  $('rIncome').innerHTML = html;
  const cell = document.querySelectorAll('#rGrid .r-cell b.gold')[1];  // count the total up rather than slapping it on
  if (cell && r.earned > 0) {
    let lastTick = 0;
    tweens.addCounter({
      from: 0, to: r.earned, duration: Math.min(1400, 500 + r.earned * 0.8), ease: 'Cubic.easeOut',
      onUpdate(tween) {
        cell.textContent = '◆ ' + formatInt(Math.round(tween.getValue()));
        if (tween.elapsed - lastTick > 70 && tween.progress < 1) {
          lastTick = tween.elapsed; audio.blip('ui', 0.12);
        }
      },
    });
  }
}
document.addEventListener('pointerover', (e) => {  // menu feedback: a soft tick on hover, a firmer one on press (only once audio has been started by a click)
  const b = e.target.closest && e.target.closest('.btn, .tab, .opt'); if (!b || b === lastHoverBtn) return;
  lastHoverBtn = b; if (engine.mode !== 'driving') audio.blip('ui', 0.18);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('.btn, .tab, .opt');
  if (b && engine.mode !== 'driving') audio.blip(b.classList.contains('primary') ? 'combo' : 'ui', b.classList.contains('primary') ? 0.35 : 0.3);
}, true);
$('rGarage').onclick = () => enterGarage(); $('rMenu').onclick = returnToStart;
// ---------------------------------------------------------------- garage
function syncGarageCar() {
  const d = progress.data; gCar.setPaint(PAINTS.find((p) => p.id === d.paint).hex); const rim = RIMS.find((r) => r.id === d.rim); gCar.setRim(rim.hex, rim.dark);
}
async function enterGarage() {
  const firstVisit = !gScene.environment;
  if (firstVisit) {
    engine.show('loading'); only('loading'); setLoad(0.15, '准备车库…');
    const hdr = loadGarageHDR();
    if (!gCar) initGarage();
    await hdr;
    setLoad(0.8, '准备车库灯光…'); await nextFrame();
    try { buildGarageEnv(); } catch (e) {
      console.error(e); enterMenu();
      return;
    }
  }
  engine.show('garage'); hud.show(false); $('touch').classList.add('hidden'); only('garage', ...(firstVisit ? ['loading'] : []));
  syncGarageCar(); garageUI.render(); audio.blip('ui', 0.4); $('gBack').focus();
}
async function returnToStart() {
  const z = progress.data.startZ;
  if (!world.isReady(z, 300)) await prepareWorld(z);
  showcase(z); enterMenu();
}
$('gBack').onclick = returnToStart; $('gGo').onclick = () => { game.applyCosmetics(); beginRun(!!progress.data.run); };
// ---------------------------------------------------------------- touch
function bindTouch() {
  const held = new Set(), steerPtr = new Map();
  // iOS Safari ignores user-scalable=no for pinches; a stray two-finger squeeze must not zoom the race
  for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
  const apply = () => {
    input.touch.steer = (held.has('left') ? 1 : 0) - (held.has('right') ? 1 : 0); input.touch.throttle = held.has('throttle'); input.touch.brake = held.has('brake');
    input.touch.handbrake = held.has('handbrake'); input.touch.nitro = held.has('nitro');
  };
  let lastNitro = 0;
  document.querySelectorAll('#touch .tbtn').forEach((b) => {
    const t = b.dataset.t;
    const down = (e) => {
      e.preventDefault(); audio.start();
      if (t === 'rescue') { doRescue(); return; }
      if (t === 'calib') { tilt.calibrate(); hud.toast('已校准', 'info'); return; }
      if (t === 'fire' || t === 'jump') { input.pressed.add(t === 'fire' ? 'KeyQ' : 'KeyE'); return; }
      if (t === 'nitro') {
        const now = performance.now(); if (now - lastNitro < 320) input.doubleTapNitro = true;
        lastNitro = now; input.nitroTap = true; input.nitroDownT = now;
      }
      try { b.setPointerCapture?.(e.pointerId); } catch (_) {}
      held.add(t); if (t === 'left' || t === 'right') steerPtr.set(e.pointerId, t);
      b.classList.add('on'); apply();
    };
    const up = (e) => {
      if (t === 'nitro' && held.has('nitro')) input.nitroUp();
      // a thumb that slid from one steering button to the other releases the one it ended on
      const cur = (e && steerPtr.get(e.pointerId)) || t; if (e) steerPtr.delete(e.pointerId);
      held.delete(cur); document.querySelector(`#touch .tbtn[data-t="${cur}"]`)?.classList.remove('on'); b.classList.remove('on'); apply();
    };
    if (t === 'left' || t === 'right') {
      b.addEventListener('pointermove', (e) => {  // slide the thumb across to the other arrow without lifting it, like a real steering pad
        const from = steerPtr.get(e.pointerId); if (!from) return;
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.tbtn')?.dataset.t;
        if ((over === 'left' || over === 'right') && over !== from) {
          held.delete(from); document.querySelector(`#touch .tbtn[data-t="${from}"]`)?.classList.remove('on'); held.add(over);
          document.querySelector(`#touch .tbtn[data-t="${over}"]`)?.classList.add('on'); steerPtr.set(e.pointerId, over); apply();
        }
      });
    }
    b.addEventListener('pointerdown', down); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  });
  input.onClear = () => { held.clear(); document.querySelectorAll('#touch .tbtn').forEach((b) => b.classList.remove('on')); apply(); };
}
function doRescue() {
  if (engine.mode !== 'driving') return; if (game.wrecked) return;
  if (!game.rescue()) { if (game.rescueCool > 0) hud.toast(`冷却 ${game.rescueCool.toFixed(1)}s`, 'bad'); } else hud.toast('已脱困', 'info');
}
// ---------------------------------------------------------------- audio unlock & focus
const unlockAudio = () => { audio.start(); applyAudio(); }; addEventListener('pointerdown', unlockAudio); addEventListener('keydown', unlockAudio);
addEventListener('blur', () => { if (engine.mode === 'driving') pause(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (engine.mode === 'driving') pause(); audio.setPaused(true); } else if (engine.mode !== 'paused') audio.setPaused(false); else pauseDirty = true;
});
// ---------------------------------------------------------------- per-frame
const focus = new THREE.Vector3(), tmpV = new THREE.Vector3(); let exposure = 1; let time = 0;
function updateEnv(dt, z) {
  const w = biomeWeights(z, [0, 0, 0, 0]); world.atmoNight = w[0] * 0.45 + w[1] * 0.55 + w[2] * 0.35 + w[3] * 1; atmo.tunnelFactor = game.tunnelBlend || 0;
  // Keep the shadow frustum on the actual deck, including the top of a loop.
  focus.copy(game.stuntCamOn ? game.stuntCam.pos : game.pos);
  atmo.net = world.net; atmo.update(dt, z, camera, focus, time); fantasyTick(time);
  fantasySky.update(world.net, z, camera, time, atmo.sunColor); exposure = damp(exposure, atmo.exposure * (1 - 0.2 * atmo.tunnelFactor), 2, dt);
  renderer.toneMappingExposure = exposure;
}
const menuProj = {};
function menuCamera(dt) {
  camera.up.set(0, 1, 0);
  menuOrbit += dt * 0.07; const p = game.pos; const psi = game.vehicle.psi; const W = innerWidth;
  const H = innerHeight, portrait = W / H < 0.9;
  let shift = 0, R = portrait ? 9.5 : chasePreview ? 6.1 : 5.7;  // landscape: centre the car in the free space right of the menu column instead of cropping it at the edge
  if (!portrait && W > 530) {
    const panelRight = document.querySelector('#menu .menu-left')?.getBoundingClientRect().right || 0, freeW = Math.max(240, W - panelRight - 24);
    shift = (panelRight + 24 + W) / 2 - W / 2; R *= Math.max(1, (0.62 * W) / freeW);
  }
  // rear three-quarter from the hill side of the road, looking past the car across the coast road
  // into the afterglow and the sea; the swing is capped so the camera stays inside the right shoulder
  const swing = chasePreview ? 0.04 : Math.min(0.414 + Math.sin(menuOrbit) * 0.181, Math.asin(Math.min(1, 3.4 / R))); let cx = 0; let cz = 0; let best = -Infinity;
  for (const sd of [-1, 1]) {
    const ang = psi + Math.PI + sd * swing, x = p.x + Math.sin(ang) * R, z = p.z + Math.cos(ang) * R; game.route.project(x, z, menuProj);
    if (menuProj.lateral > best) { best = menuProj.lateral; cx = x; cz = z; }
  }
  let cy = p.y + (portrait ? 2.4 : 1.58-.19*Math.sin(menuOrbit)); const g = game.groundAt(cx, cz); if (g != null) cy = Math.max(cy, g + 0.8);
  camera.position.set(cx, cy, cz);
  // portrait: aim below the car so it sits in the upper third, above the menu
  tmpV.set(p.x, p.y + (portrait ? -1.97 : 0.55), p.z); camera.fov = portrait ? 58 : 46; camera.updateProjectionMatrix(); camera.lookAt(tmpV);
  if (shift !== 0) camera.setViewOffset(W, H, -shift, 0, W, H);
  else { camera.aspect=W/H; camera.clearViewOffset(); }
}
let gOrbit = 0;
function garageCamera(dt) {
  gOrbit += dt * 0.12; const a = 0.9 + gOrbit;
  let shiftY = 0, shift = 0, R = 9.6; const W = innerWidth; const H = innerHeight;  // frame the car in the space right of the upgrade panel, whatever the window width
  if (W > 760) {
    const panelRight = $('gBody').getBoundingClientRect().right || 0, freeW = Math.max(200, W - panelRight - 16); shift = (panelRight + 16 + W) / 2 - W / 2;
    // Leave space for the top-right specifications when the car turns.
    const panelBottom = $('gSummary').getBoundingClientRect().bottom;
    shiftY = -Math.min(.16 * H, Math.max(0, panelBottom - .35 * H));
    R = 9.6 * Math.max(1, (0.6 * W) / freeW);
  }
  // phones in portrait: the car sits in the strip between the header and the tabs
  if (W <= 760 && W / H < 0.9) {
    const top = $('garage').querySelector('.g-head').getBoundingClientRect().bottom, bottom = $('garage').querySelector('.g-tabs').getBoundingClientRect().top;
    if (bottom > top + 60) {
      shiftY = H / 2 - (top + bottom) / 2;
      const halfH = Math.tan(((gCam.fov / 2) * Math.PI) / 180); R = Math.max(R, 5.6 / (2 * halfH * gCam.aspect));  // fit the car's length across the narrow screen
    }
  }
  gCam.position.set(Math.sin(a) * R, 2.3 + (R - 9.6) * 0.12, Math.cos(a) * R); tmpV.set(0, 0.55, 0); gCam.lookAt(tmpV);
  if (shift !== 0 || shiftY !== 0) gCam.setViewOffset(W, H, -shift, shiftY, W, H); else gCam.clearViewOffset();
  gCar.root.rotation.y = 0;
}
function render(useGarage) {
  renderPass.scene = useGarage ? gScene : scene; renderPass.camera = useGarage ? gCam : camera;
  if (useGarage) renderer.toneMappingExposure = 1.0;
  if (gradePass) {
    const gu = gradePass.uniforms;
    if (engine.mode!=='driving') gu.streak.value.w=gu.impact.value.w=gu.ignition.value=0;
    gu.aspect.value = innerWidth / innerHeight; gu.vignette.value = useGarage ? 0.2 : 0.19;
    renderPass.output.uniforms.maxL.value = useGarage ? 2.2 : 4.0;
    renderer.getDrawingBufferSize(_dbs); gu.texel.value.set(1 / _dbs.x, 1 / _dbs.y); if (!useGarage) camera.getWorldDirection(_camF);
    gu.screenRatio.value=renderer.getPixelRatio()/devicePixelRatio;
    let on = 0;
    if (!useGarage && atmo.sunVis > 0.01) {
      _sunW.copy(atmo.glowDir);
      if (_camF.dot(_sunW) > 0.2) {
        _sunW.multiplyScalar(4000).add(camera.position).project(camera); const ex = Math.max(Math.abs(_sunW.x), Math.abs(_sunW.y));
        on = atmo.sunVis * (1 - THREE.MathUtils.smoothstep(ex, 0.85, 1.15)); gu.sunUv.value.set(_sunW.x * 0.5 + 0.5, _sunW.y * 0.5 + 0.5);
      }
      // bright daytime skies need far less veiling glare than the dusk palettes it was tuned on
      gu.sunCol.value.copy(atmo.sunColor || gu.sunCol.value).multiplyScalar(0.4);
    }
    gu.sunOn.value = on;
    carFx.value = useGarage ? 0 : 1; camFill.position.copy(camera.position).y += 1.2;  // car rim light takes the sky's colour on the road, a cool studio tone in the garage
    if (useGarage) carRim.value.setRGB(0.25, 0.3, 0.42); else carRim.value.copy(atmo.hemi.color).multiplyScalar(0.8).lerp(atmo.sunColor || atmo.hemi.color, 0.45);
    if (!useGarage) {
      leafLight.sunDir.value.copy(atmo.glowDir).transformDirection(camera.matrixWorldInverse);
      leafLight.sunCol.value.copy(atmo.sunColor || atmo.hemi.color).multiplyScalar(atmo.sunVis || 0); leafLight.fill.value.copy(atmo.hemi.color).multiplyScalar(0.3);
    }
  }
  // the player car mirrored in the road under it (off in the garage)
  if (game) {
    if (!useGarage) {
      for (const r of game.race.list) {
        const root = r.model.root;
        if (r.active && root.visible) r.detail.update(root.position.distanceToSquared(camera.position),world.compact);
      }
      scene.updateMatrixWorld();
    }
    const showCar = !useGarage && game.model.root.visible;
    updateHeadlights(game,!useGarage,gCar);
    lensGlints.geometry.instanceCount=4*headlights.count.value;
    updateArcLights(world.net,game.model.root.position.z,!useGarage);
    const air = renderPass.scattering;
    air.uplights = useGarage ? garageUplights : null;
    air.extraLights = useGarage ? null : game.distantLights;
    air.fins = arcLights.arcPower.value ? finPositions : null;
    air.finColours = arcLights.arcColours.value;
    paintProbe.update(renderer,world,game.model.root,showCar && qLevel==='high');
    placeGroundShadow(game.model, showCar && !game.trackBody?.frame.rampHeight);
    const reflect = showCar && game.model.contact.visible && !(isTouch && qLevel === 'low');
    carRefl.update(renderer, scene, camera, game.model.root, reflect ? 1 : 0);
  }
  composer.render();
  // Commit the UI with the new pixels, keeping the old view intact on warm starts.
  if (revealDrive && (engine.mode === 'driving' || engine.mode === 'paused')) {
    revealDrive = false;
    if (engine.mode === 'driving') only(); else only('pause');
    hud.show(true); $('touch').classList.toggle('hidden', !isTouch);
  } else if ($('loading').classList.contains('show')) showScreen('loading', false);
}

function beforeStep(dt) {
  if (engine.mode === 'loading') return;
  time += dt;
  if (pendingQuality || resizePending) {
    if (pendingQuality) { applyQuality(pendingQuality); pendingQuality = null; } else syncSize();
    pauseDirty = true;
  }
  audio.duck(voice.talking);
  if (input.hit('Escape')) {  // global keys
    if ($('confirm').classList.contains('show')) $('cNo').click();
    else if (engine.mode === 'driving') pause();
    else if (engine.mode === 'paused' && !$('settings').classList.contains('show')) resume();
    else if ($('settings').classList.contains('show')) closeSettings(); else if (engine.mode === 'garage') returnToStart();
  }
}

function updateDrive(frameSeconds) {
  const auto = settings.quality === 'auto';
  const dt = driveSteps.advance(frameSeconds, auto);
  if (input.hit('KeyR')) doRescue();
  input.tiltSteer = tilt.on && tilt.ok && document.body.classList.contains('tilt') ? tilt.update() : null;
  if (input.tiltSteer !== null) {  // tilt gauge: where the phone's lean puts the wheel (left lean = dot to the left)
    const tv = input.tiltSteer;
    if (tiltMeterEl) { tiltMeterEl.style.setProperty('--t', (-tv).toFixed(3)); tiltMeterEl.classList.toggle('full', Math.abs(tv) > 0.97); }
  }
  const ctl = input.controls(dt);
  // takedowns and shockwaves briefly slow the world down
  game.update(dt, ctl); const v = game.vehicle;
  const budget = auto ? streamBudget(frameSeconds) : 2;
  world.update(game.pos.z, budget, v.vz >= 0 ? 1 : -1);
  camRig.shake = Math.max(camRig.shake, game.camShake || 0); camRig.kick = game.fovKick || 0; game.camShake = 0;
  if (game.camPunch) { camRig.punch.x += game.camPunch.x; camRig.punch.z += game.camPunch.z; game.camPunch.x = game.camPunch.z = 0; }
  if (camera.view && camera.view.enabled) camera.clearViewOffset();
  const surge = window.__photo ? 0 : accelerationLevel(game,ctl.throttle);
  camRig.update(dt, { vehicle: v, pos: game.camPos || game.pos, psi: game.renderPsi, pitch: game.pitch, heave: 0 }, {
    passiveBoost: game.padT > 0 || game.overdriveT > 0 || (game.air.y > .5 && game.skills.lv.airdash > 0),
    boostPad: surge > 0 && game.padZoom,
    nitro: surge > 0 && game.nitroCue, burst: surge > 0 && game.burstT > 0, perfectN: game.perfectN,
    speed: v.speed, drifting: v.drifting, groundAt: (x, z) => game.groundAt(x, z), ceilingAt: (x, z) => game.ceilingAt(x, z),
    stunt: game.stuntCamOn ? game.stuntCam : null, blockers: CAM_BLOCKERS, wrecked: game.wrecked || game.crashSeq, air: game.air, steer: ctl.steer,
    cameraReset: game.cameraReset, lossTime: game.wrecked ? game.wreckT : null,
  });
  game.cameraReset = false;
  updateEnv(dt, game.pos.z); voice.update();
  audio.update(dt, {
    menu: false, active: !game.wrecked, rpm: v.rpm, load: game.wrecked ? 0 : Math.max(ctl.throttle, game.nitroCue ? 1 : 0),
    nitro: game.nitroCue || game.padT > 0, burst: game.burstT > 0 || game.overdriveT > 0,
    dead: game.wrecked, speed: v.speed, gear: v.gear, throttle: ctl.throttle, tunnel: game.inTunnel,
    slip: game.air.y > 0.3 ? 0 : v.drifting ? 0.45 : Math.max(Math.abs(v.slipR || 0), Math.abs(v.slipF || 0)), gravel: game.gravel && game.air.y <= 0,
    scrape: game.scraping > 0, air: game.air.y > 0.3 ? game.air.y : 0, coast: biomeWeights(game.pos.z, [0, 0, 0, 0])[0] > 0.5, biome: biomeAt(game.pos.z),
    boss: !!(game.boss && game.boss.fighting), excite: Math.min(1, game.run.chain / 8 + (game.nitroCue || game.burstT > 0 ? 0.5 : 0) + (v.drifting ? 0.3 : 0)),
  });
  hud.update(dt, game.hud, game, settings);
  if (game.wrecked && game.wreckT > 2.8 && !wreckHandled) { wreckHandled = true; finishRun('wreck'); }
  speedFx(dt,surge);
  render(false);
}

function updatePaused() {
  if (pauseDirty) { render(false); pauseDirty = false; }
}

function updateResults(dt) {
  game.ambient(dt); if (camera.view && camera.view.enabled) camera.clearViewOffset();
  camRig.update(dt, { vehicle: game.vehicle, pos: game.camPos || game.pos, pitch: game.pitch, heave: 0 }, {
    speed: game.vehicle.speed, groundAt: (x, z) => game.groundAt(x, z), ceilingAt: (x, z) => game.ceilingAt(x, z), wrecked: true, lossTime: game.wrecked ? game.wreckT : null,
    stunt: game.stuntCamOn ? game.stuntCam : null, blockers: CAM_BLOCKERS, air: game.air,
  });
  updateEnv(dt, game.pos.z); audio.update(dt, { menu: true, active: false, biome: biomeAt(game.pos.z) }); hud.update(dt, null, game, settings); render(false);
}

function updateMenu(dt) {
  game.model.root.visible = true; world.update(game.pos.z, 3, 1); game.ambient(dt); menuCamera(dt);
  updateEnv(dt, game.pos.z); render(false); $('menu').classList.add('live');
  audio.update(dt, { menu: true, active: false, biome: biomeAt(game.pos.z) });
}

function updateGarage(dt) {
  garageCamera(dt); audio.update(dt, { menu: true, active: false, biome: biomeAt(game.pos.z) }); render(true);
}

function speedFx(dt,surge) {
  const driving = engine.mode === 'driving' && !game.wrecked && !game.fall && !game.crashSeq && !window.__photo;
  const gu = gradePass.uniforms;
  let lvl = 0, col = [215, 230, 255];
  gu.ignition.value = driving && surge>.5 ? clamp(game.nitroIgniteT/.42,0,1) : 0;
  if (driving) {
    const pace=clamp((game.vehicle.speed-40)/36,0,1);
    lvl = Math.max(.48*pace + 1.26*surge + .46*gu.ignition.value, game.impactBlur*.5);
    if (surge > 0) col = game.nitroTint.rgb;
  } else gu.streak.value.w=0;
  updateSpeedLines(gu,dt,lvl,col);
  updateImpact(gradePass.uniforms.impact.value,game.flashFx,dt);
  game.flashFx=null;
}
// ---------------------------------------------------------------- boot
// In this scene all point lights have finite reach and only the sun casts
// shadows. Keep the stock path for shadowed points or other Three versions.
function boundLocalLights() {
  const chunks = THREE.ShaderChunk;
  // The headlight returns black outside its cone. Skip the full material
  // response there, including clearcoat, while preserving its lit pixels.
  const source = chunks.lights_fragment_begin.replace(
    /(getSpotLightInfo\([^]*?)(RE_Direct\([^;]+;)/,
    '$1if (directLight.visible) { $2 }',
  );
  const loop = /#pragma unroll_loop_start\s+for \( int i = 0; i < NUM_POINT_LIGHTS;[^]*?#pragma unroll_loop_end/;
  chunks.lights_fragment_begin = source.replace(loop, original => {
    const direct = original.match(/RE_Direct\([^;]+;/);
    if (!direct) return original;
    return `
    #if NUM_POINT_LIGHT_SHADOWS > 0
      ${original}
    #else
      for (int i=0; i < NUM_POINT_LIGHTS; ++i) {
        pointLight = pointLights[i];
        if (pointLight.color == vec3(0.0)) continue;
        vec3 offset = pointLight.position - geometryPosition;
        float radius = pointLight.distance;
        if (radius > 0.0 && dot(offset,offset) >= radius*radius) continue;
        getPointLightInfo(pointLight, geometryPosition, directLight);
        ${direct[0]}
      }
    #endif`;
  });
}

async function prepareGame() {
  boundLocalLights();
  hydrateIcons(); setLoad(0.05, '准备材质…');
  // Issue the full-screen programs during asset loading.
  // Their output colour spaces differ, so use the matching render targets.
  configureComposer(QUAL[resolveQuality()]);
  const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2).deleteAttribute('normal'),gradePass.material);
  renderer.compile(quad,camera);
  renderer.setRenderTarget(carRefl.rt);
  quad.material=renderPass.output.material;
  renderer.compile(quad,camera);
  const air = renderPass.scattering;
  for (const pass of [air.pass, air.extract, air.diffuse]) {
    quad.material = pass.material;
    renderer.compile(quad,camera);
  }
  renderer.setRenderTarget(null);
  quad.geometry.dispose();
  if (!settings.muted && settings.master > 0) audio.prepare();
  await bootAssets;
  applyAudio(); // Let the voice bank download during scene preparation, after the critical assets.
  setLoad(0.1, '准备路面…'); await nextFrame(); world = new World(scene); atmo = new Atmosphere(scene, renderer);
  fantasySky = new FantasySky(scene); applyQuality(resolveQuality()); setLoad(0.12, '生成海岸…'); await nextFrame();
  game = new Game(scene, world, progress, audio, {
    toast: (t, k, v) => hud && engine.mode === 'driving' && hud.toast(t, k, v), feel: (p) => engine.mode === 'driving' && buzz(p),
    say: (k, t, p) => {
      if (engine.mode !== 'driving') return;
      const said = voice.say(k, t, p), line = said || (Array.isArray(t) ? t[Math.floor(Math.random() * t.length)] : t), hap = HAPTIC[k.replace(/\d+$/, '')]; if (hap) buzz(hap);
      if (hud && (k.startsWith('cnt') || k === 'go')) hud.callout(line);
    },
  });
  game.cam = camera; hud = new Hud(world.net); hud.onPick = (i) => game && game.pickChoice(i); camRig = new CameraRig(camera);
  bindTouch(); applyControls(false);
  const z = progress.data.run ? progress.data.run.z : progress.data.startZ;
  await Promise.all([terrainReady, buildRoad(z, 360, f => setLoad(0.12 + 0.41 * f, '铺路中…'))]);
  showcase(z); setLoad(.53, '准备光照和反射…'); await nextFrame();
  menuCamera(0); updateEnv(0,z); watchWear(scene);  // Compile the same material variants used by the first frame, including wear and reflections.
  setLoad(.71, '编译着色器…'); await nextFrame();
  await prepareShaders(z);
  setLoad(1); enterMenu();
}
const engine = new RoadGame({
  input, beforeStep,
  boot() {
    prepareGame().catch((e) => {
      console.error(e);
      if (!$('nogl').classList.contains('show')) only('loading');
      $('loadText').textContent = '启动失败：' + (e?.message || e);
    });
  },
  scenes: {
    menu: { update: updateMenu },
    garage: { update: updateGarage },
    driving: { create: createDrive, update: updateDrive },
    paused: { create: showPause, update: updatePaused },
    results: { create: showResults, update: updateResults },
  },
});

window.__AL = {  // debug handle for automated testing in the browser
  engine, progress, gCar: () => gCar, get composer() { return composer; }, get state() { return engine.mode; }, get game() { return game; }, get world() { return world; }, input, renderer,
  headlights, voice, camRig: () => camRig, gScene,
  tick(n = 1, ms = 1000 / 60) { for (let i = 0; i < n; i++) engine.loop.step(engine.loop.lastTime + ms); },  // advance n frames of `ms` each (testing in background tabs where rAF is throttled)
  key(code, down) { window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code })); },
};

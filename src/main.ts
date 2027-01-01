import { createCaptain } from './sim/ai';
import { FLEET, createBattle, entry, outcome, type Battle, type Outcome } from './sim/battle';
import { TUNING, type AmmoId } from './sim/config';
import { masked, sideOf, solve } from './sim/gunnery';
import { bearing, clamp } from './sim/math';
import { loadedFrac, portsShut, pressure, type Ship } from './sim/ship';
import { ERAS, SPECS, broadsideWeight, type SpecId } from './sim/specs';
import type { WorldEvent } from './sim/world';
import { Sound } from './view/audio';
import { Hud } from './view/hud';
import { Scene } from './view/scene';

const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const sound = new Sound();
const scene = new Scene(document.querySelector('canvas')!, sound);
const hud = new Hud((a) => setAmmo(a));

let touch = false;
function setTouch(on: boolean) {
  touch = on;
  document.body.classList.toggle('touching', on);
}
setTouch(matchMedia('(pointer: coarse)').matches);

type Mode = 'menu' | 'battle' | 'over';
let mode: Mode = 'menu';
let battle: Battle;
let own: SpecId = 'monitor';
let foe: SpecId = 'threedecker';
let paused = false;
let ended = 0;
const keys = new Set<string>();
const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
/** Fingers on the sea (not on buttons), by pointer id. */
const fingers = new Map<number, { x: number; y: number }>();
/** Touch only: an aim point that travels with the enemy, as an offset from her. */
let follow: { x: number; z: number } | null = null;

const newSeed = () => (Math.random() * 2 ** 31) | 0;

function setMode(m: Mode) {
  mode = m;
  // The display stays up behind the verdict.
  document.body.dataset.mode = m === 'menu' ? 'menu' : 'battle';
  $('#verdict').hidden = m !== 'over';
  setPaused(false);
}

function setPaused(p: boolean) {
  paused = p;
  $('#paused').hidden = !p;
}

function showMenu() {
  const seed = newSeed();
  battle = createBattle(own, foe, seed, createCaptain({ seed }));
  // Skip the approach so there is something to look at.
  for (let i = 0; i < 60 * 25; i++) battle.world.step();
  battle.world.events = [];
  scene.load(battle.world, battle.player);
  setMode('menu');
}

function startBattle() {
  battle = createBattle(own, foe, newSeed());
  shutWarned = false;
  bounced = { me: 0, foe: 0, told: false };
  ended = 0;
  follow = touch ? { x: 0, z: 0 } : null;
  scene.load(battle.world, battle.player);
  hud.load(battle.player, battle.enemy);
  setMode('battle');
  sound.start();
  hud.say(`Sail in sight: the ${battle.enemy.name}, ${battle.enemy.spec.rate}.`);
}

function setAmmo(a: AmmoId) {
  if (mode === 'battle') battle.player.cmd.ammo = a;
}

function fire(rolling: boolean) {
  const { player } = battle;
  if (mode !== 'battle' || paused || player.status !== 'fighting') return;
  const side = sideOf(player, player.cmd.aim);
  const name = side > 0 ? 'Starboard' : 'Port';
  if (!solve(player, side, player.cmd.aim, player.ammo).bears) hud.say(masked(player, bearing(player.cmd.aim.x - player.x, player.cmd.aim.z - player.z)) ? 'Pilot house is in the way. Turn her.' : player.spec.turret ? 'Turret’s still swinging round.' : 'Guns won’t bear. Turn her.');
  else if (loadedFrac(player, side) === 0) hud.say(player.spec.turret ? 'Still loading.' : `${name} battery still loading.`);
  else player.cmd.fire = { side, rolling };
}

/** Two columns of the same ships: one to command, one to meet. */
function drawPicker() {
  for (const [list, chosen, team] of [
    ['#own', own, 0],
    ['#foes', foe, 1],
  ] as const) {
    for (const b of document.querySelectorAll<HTMLElement>(`${list} button`)) b.setAttribute('aria-pressed', String(b.dataset.id === chosen));
    const s = SPECS[chosen];
    const e = entry(chosen);
    $(`${list} .about`).innerHTML = `<b>${e.names[team]}</b> ${broadsideWeight(s)} lb broadside, ${s.crew} men. ${e.blurb}`;
  }
}
for (const list of ['#own', '#foes']) {
  const host = $(`${list} .ships`);
  for (const [era, label] of Object.entries(ERAS).reverse()) {
    const h = document.createElement('h3');
    h.textContent = label;
    host.append(h);
    for (const e of FLEET.filter((x) => SPECS[x.id].era === Number(era))) {
      const b = document.createElement('button');
      b.dataset.id = e.id;
      b.innerHTML = `${SPECS[e.id].rate}<small>${SPECS[e.id].year}</small>`;
      b.onclick = () => {
        if (list === '#own') own = e.id;
        else foe = e.id;
        drawPicker();
      };
      host.append(b);
    }
  }
}
$('#fight').onclick = startBattle;
$('#again').onclick = startBattle;
$('#back').onclick = showMenu;
$('#quit').onclick = showMenu;

addEventListener('keydown', (e) => {
  if (mode !== 'battle' || e.metaKey || e.ctrlKey || e.altKey) return;
  const first = !keys.has(e.code);
  keys.add(e.code);
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (!first) return;
  if (e.code === 'KeyP' || e.code === 'Escape') setPaused(!paused);
  if (e.code === 'KeyM') toggleSound();
  if (e.code === 'Minus') zoomBy(1.2);
  if (e.code === 'Equal') zoomBy(1 / 1.2);
  if (paused) return;
  const cmd = battle.player.cmd;
  if (e.code === 'KeyW' || e.code === 'ArrowUp') cmd.sail = Math.min(3, cmd.sail + 1);
  if (e.code === 'KeyS' || e.code === 'ArrowDown') cmd.sail = Math.max(0, cmd.sail - 1);
  if (e.code === 'Digit1') setAmmo('round');
  if (e.code === 'Digit2') setAmmo('chain');
  if (e.code === 'Digit3') setAmmo('grape');
  if (e.code === 'Space') fire(false);
  if (e.code === 'KeyF') fire(true);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => {
  keys.clear();
  if (mode === 'battle') setPaused(true);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'battle') setPaused(true);
});
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'touch') return dragSea(e);
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
const canvas = $('#sea');
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) aimByTouch(e);
    return;
  }
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  if (mode !== 'battle') return;
  updateAim();
  fire(e.button === 2 || e.shiftKey);
});
addEventListener('contextmenu', (e) => e.preventDefault());
const zoomBy = (k: number) => (scene.zoom = clamp(scene.zoom * k, 190, 950));
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomBy(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016));
}, { passive: false });

function updateAim() {
  const { enemy, player } = battle;
  player.cmd.aim = touch && follow ? { x: enemy.x + follow.x, z: enemy.z + follow.z } : scene.pick(mouse.x, mouse.y);
}

/** Steering takes a thumb, so an aim point laid near the enemy stays with her. You still judge the lead. */
function aimByTouch(e: PointerEvent) {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  if (mode !== 'battle') return;
  const { enemy } = battle;
  const p = scene.pick(mouse.x, mouse.y);
  const off = { x: p.x - enemy.x, z: p.z - enemy.z };
  follow = Math.hypot(off.x, off.z) < 70 ? off : null;
}

function dragSea(e: PointerEvent) {
  const f = fingers.get(e.pointerId);
  if (!f) return;
  const spread = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y) || 1;
  };
  const before = fingers.size === 2 ? spread() : 0;
  f.x = e.clientX;
  f.y = e.clientY;
  if (before) zoomBy(before / spread());
  else if (fingers.size === 1) aimByTouch(e);
}
for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, (e) => fingers.delete(e.pointerId));
// Stop Safari zooming the page itself.
addEventListener('gesturestart', (e) => e.preventDefault());

function onPress(sel: string, down: () => void, up?: () => void) {
  const b = $(sel);
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    b.classList.add('down');
    down();
  });
  // Touch pointers are captured by the button they start on, so these always arrive.
  for (const type of ['pointerup', 'pointercancel'])
    b.addEventListener(type, () => {
      b.classList.remove('down');
      up?.();
    });
}
const holdKey = (sel: string, code: string) => onPress(sel, () => keys.add(code), () => keys.delete(code));
holdKey('#port', 'KeyA');
holdKey('#starboard', 'KeyD');
holdKey('#fast', 'KeyT');
const trim = (by: number) => {
  if (!paused) battle.player.cmd.sail = clamp(battle.player.cmd.sail + by, 0, 3);
};
onPress('#more', () => trim(1));
onPress('#less', () => trim(-1));
onPress('#broadside', () => fire(false));
onPress('#rolling', () => fire(true));
$('#pause').onclick = () => setPaused(true);
$('#resume').onclick = () => setPaused(false);
$('#mute').onclick = toggleSound;

function toggleSound() {
  sound.toggle();
  $('#mute').textContent = sound.muted ? 'Sound on' : 'Sound off';
}
// A laptop with a touchscreen gets whichever controls were used last.
addEventListener('pointerdown', (e) => setTouch(e.pointerType === 'touch'), true);

/** Turns events into what a lieutenant would shout. */
function report(events: WorldEvent[]) {
  const { player, enemy } = battle;
  const mine = (s: Ship) => s === player;
  let raked = 0;
  let raking = 0;
  for (const e of events) {
    if (e.type === 'hit' && e.result.kind === 'rake') mine(e.ship) ? raked++ : raking++;
    if (e.type === 'hit' && e.result.kind === 'armour') mine(e.ship) ? bounced.me++ : bounced.foe++;
    if (e.type === 'mast') {
      const m = e.ship.spec.masts[e.index].name;
      if (mine(e.ship)) hud.say(`Our ${m} has gone by the board!`, 'bad');
      else hud.say(`Her ${m} is down!`, 'good');
    }
    if (e.type === 'rudder') mine(e.ship) ? hud.say('Our rudder’s shot away! Rigging tackles.', 'bad') : hud.say('Her rudder is gone!', 'good');
    if (e.type === 'wheel') mine(e.ship) ? hud.say('A paddle wheel’s smashed! She’s pulling to that side.', 'bad') : hud.say('One of her wheels is smashed!', 'good');
    if (e.type === 'ablaze') mine(e.ship) ? hud.say('We’re on fire! All hands to the pumps.', 'bad') : hud.say('She’s on fire!', 'good');
    if (e.type === 'explode') mine(e.ship) ? hud.say('The magazine!', 'bad') : hud.say('Her magazine’s gone up!', 'good');
    if (e.type === 'collide' && e.force > 2) hud.say('We’ve run aboard each other!', 'bad');
    if (e.type === 'struck') mine(e.ship) ? hud.say('Our colours are down.', 'bad') : hud.say('She’s struck!', 'good');
    if (e.type === 'sinking') mine(e.ship) ? hud.say('She’s going down under us!', 'bad') : hud.say(`The ${enemy.name} is sinking!`, 'good');
  }
  if (bounced.me > 2 && !bounced.told) {
    bounced.told = true;
    hud.say('Their shot’s bouncing off!', 'good');
  }
  if (bounced.foe > 2 && !bounced.told) {
    bounced.told = true;
    hud.say('Our shot’s bouncing off her!', 'bad');
  }
  if (!shutWarned && (portsShut(player, 1) || portsShut(player, -1))) {
    shutWarned = true;
    hud.say('Lower lee ports are under water. Take in sail to open them.', 'bad');
  }
  const t = battle.world.time;
  if (raked && t - lastRake.me > 12) {
    lastRake.me = t;
    hud.say('They’re raking us!', 'bad');
  }
  if (raking && t - lastRake.foe > 12) {
    lastRake.foe = t;
    hud.say('We’re raking her!', 'good');
  }
}
const lastRake = { me: -99, foe: -99 };
let shutWarned = false;
let bounced = { me: 0, foe: 0, told: false };

function finish(o: Outcome) {
  const { player, enemy, world } = battle;
  const mins = Math.max(1, Math.round(world.time / 60));
  const lost = player.spec.crew - player.crew;
  const bill = `${mins} ${mins === 1 ? 'minute' : 'minutes'} of action. We lost ${lost} hands, the ${enemy.name} ${enemy.spec.crew - enemy.crew}.`;
  const [title, text] =
    o === 'won'
      ? [enemy.blownUp ? 'She blows up' : enemy.status === 'struck' ? 'She strikes her colours' : 'The enemy founders', bill]
      : o === 'lost'
        ? [player.status === 'struck' ? 'You have struck' : `The ${player.name} is lost`, bill]
        : pressure(enemy) > pressure(player) + 0.1
          ? ['She has run for it', `The ${enemy.name} is out of reach, with the worse of it. ${bill}`]
          : ['Contact lost', bill];
  $('#verdict-title').textContent = title;
  $('#verdict-text').textContent = text;
  setMode('over');
  $('#again').focus({ preventScroll: true });
}

let last = performance.now();
let owed = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const { world, player, enemy } = battle;
  const pace = paused ? 0 : mode === 'battle' && keys.has('KeyT') ? 3 : 1;
  const simDt = dt * pace;

  if (mode === 'battle' && !paused) {
    const held = (...codes: string[]) => (codes.some((c) => keys.has(c)) ? 1 : 0);
    player.cmd.helm = held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft');
    updateAim();
  }
  for (owed += simDt; owed >= TUNING.dt; owed -= TUNING.dt) world.step();
  const events = world.events;
  world.events = [];
  scene.handle(events, world, mode === 'menu' ? -1 : player.id);

  if (mode !== 'menu') {
    report(events);
    hud.update(player, enemy, world.wind);
    const p = scene.project(enemy.x, enemy.z);
    hud.track(p, enemy.status !== 'sunk');
  }
  const fighting = mode === 'battle' && player.status === 'fighting' && !ended;
  const side = sideOf(player, player.cmd.aim);
  scene.showAim(fighting ? player : null, side, fighting ? solve(player, side, player.cmd.aim, player.ammo) : null, player.ammo, loadedFrac(player, side));
  scene.render(world, player, enemy.status === 'sunk' ? null : enemy, simDt, dt);

  // Let the end of the fight play out before putting a panel over it.
  const result = outcome(battle);
  if (result && mode !== 'over') {
    ended += simDt;
    if (ended > (result === 'parted' ? 0.5 : 6)) {
      ended = 0;
      if (mode === 'menu') showMenu();
      else finish(result);
    }
  }
}

drawPicker();
showMenu();
requestAnimationFrame(frame);
if (import.meta.env.DEV) Object.assign(window, { game: () => ({ battle, mode, scene }) });

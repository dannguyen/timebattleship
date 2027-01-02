import { aimHigh, createCaptain } from './sim/ai';
import { NAKED_EYE } from './sim/intel';
import { FLEET, MAX_ENEMIES, createBattle, entry, fleetOf, outcome, type Battle, type Outcome } from './sim/battle';
import { TUNING, type AmmoId } from './sim/config';
import { leadOn, masked, sideOf, solve, torpedoLead, tubesBear, tubesReady } from './sim/gunnery';
import { bearing, clamp, forward, wrap } from './sim/math';
import { loadedFrac, longArm, maxRange, portsShut, pressure, swamping, type Ship, type Side } from './sim/ship';
import { ERAS, SPECS, broadsideWeight, gunCount, type SpecId } from './sim/specs';
import type { WorldEvent } from './sim/world';
import { Sound } from './view/audio';
import { Hud } from './view/hud';
import { Scene, type View } from './view/scene';
import { Pilot, forecast, type Point } from './sim/pilot';

const canvas = document.querySelector<HTMLCanvasElement>('#sea')!;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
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
let own: SpecId = 'yamato';
/** Who you meet, in the order they were added. */
let foes: SpecId[] = fleetOf(touch ? 24 : 40);
let lastFoe: SpecId = 'victory';
/** The enemy you're dealing with: the panel, the camera and touch aiming all go by her. */
let target: Ship;
let paused = false;
/** Which camera the player wants. The menu always shows the overhead one. */
let view: View = 'map';
/** While the spyglass is up: the view to go back to when it comes down. */
let glass: View | null = null;
/** The browser won't let us hold the mouse, so looking round works without. */
let noLock = false;
let ended = 0;
const keys = new Set<string>();
const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
/** Fingers on the sea (not on buttons), by pointer id. */
const fingers = new Map<number, { x: number; y: number }>();
/** The standing order to the guns. Laid on a ship, they stay with her; laid on open sea, they keep that bearing and range. */
type Lay = { on: Ship; x: number; z: number } | { on: null; bearing: number; range: number };
let laid: Lay | null = null;
/** When the target in view was last still fighting. */
let lastAlive = 0;
/** The enemy most lately beaten, for going alongside. */
let fallen: Ship | null = null;
/** The player has seen enough of the last ship sinking, and has been told how to say so. */
let skipped = false;
let hinted = false;
let lastSwamp = -99;
let lastTrack = -99;
addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && hinted) skipped = true;
});
/** Touch only: where the finger is dragging the mark, before it lifts and gives the order. */
let proposed: { x: number; y: number } | null = null;

/** The course you've set, which the crew sail until you touch the helm. */
let pilot: Pilot | null = null;
/** The track they expect to make, looked at afresh every second or so. */
let plotted: ReturnType<typeof forecast> | null = null;
let plotAt = -99;
/** Right button held down on the sea: the mark, and the heading being dragged out from it. */
let plotting: { x: number; y: number; at: Point; add: boolean } | null = null;

const newSeed = () => (Math.random() * 2 ** 31) | 0;

function setMode(m: Mode) {
  mode = m;
  // The display stays up behind the verdict.
  document.body.dataset.mode = m === 'menu' ? 'menu' : 'battle';
  $('#verdict').hidden = m !== 'over';
  if (glass) view = glass;
  glass = null;
  setPaused(false);
  showView();
}

function setPaused(p: boolean) {
  paused = p;
  plotting = null;
  $('#paused').hidden = !p;
  holdMouse();
}

/** In the low views the mouse turns your head, so the browser has to give it up. */
function holdMouse() {
  const want = mode === 'battle' && !paused && view !== 'map';
  const held = document.pointerLockElement === canvas;
  if (want && !held && !noLock) {
    // Refused just after Esc; the next click asks again.
    const asked = canvas.requestPointerLock() as Promise<void> | undefined;
    asked?.catch((e: DOMException) => (noLock ||= e.name === 'NotSupportedError' || e.name === 'WrongDocumentError'));
  } else if (!want && held) document.exitPointerLock();
}

function showView() {
  const on = mode === 'menu' ? 'map' : view;
  document.body.dataset.view = on;
  for (const b of document.querySelectorAll<HTMLElement>('#views button')) b.setAttribute('aria-pressed', String(b.dataset.view === (glass ? 'glass' : on)));
  document.body.classList.toggle('glass', !!glass);
  scene.setView(on, battle.player, target);
}

const VIEWS: View[] = ['map', 'deck', 'close'];
function nextView() {
  const next = VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length];
  goTo(next === 'close' && !boardable() ? 'map' : next);
}
/** Nobody gets close to an enemy who can still fight. This is the one you could go alongside, if any. */
function boardable(): Ship | null {
  const open = (s: Ship | null) => !!s && (s.status === 'struck' || s.status === 'sinking');
  return open(target) ? target : open(fallen) ? fallen : (battle.enemies.find(open) ?? null);
}
function goTo(next: View) {
  if (next === 'close') {
    const to = boardable();
    if (!to) return hud.say('You can’t go alongside until she has struck or is sinking.');
    target = to;
  }
  if (glass) scene.raiseGlass(null);
  else if (next === view) return;
  glass = null;
  view = next;
  showView();
  holdMouse();
  hud.say({ map: 'Overhead.', deck: 'On deck. Look round with the mouse; Z for the spyglass, G to walk about.', close: `Alongside the ${target.name}.` }[view]);
}

/** A close look at the enemy, from your own deck. It fills the screen, so you see nothing else meanwhile. */
function toggleGlass() {
  if (glass) {
    scene.raiseGlass(null);
    view = glass;
    glass = null;
  } else {
    if (target.status === 'sunk' || battle.player.status === 'sunk') return hud.say('Nothing to look at.');
    glass = view;
    view = 'deck';
  }
  showView();
  if (glass) scene.raiseGlass(target);
  holdMouse();
}

/** Leaves the helm to walk the deck, or goes back to it. */
function toggleWalk() {
  const { player } = battle;
  if (view !== 'deck') return hud.say('Go on deck first. Press V.');
  if (!scene.walking && (player.status === 'sunk' || player.death?.split != null)) return;
  scene.setWalking(!scene.walking, player);
  hud.say(scene.walking ? 'Walking. W A S D to move, Shift to run. The arrows still sail her.' : 'Back at the helm.');
}

/** Panels that pop up when wanted. Your choice is kept for next time. */
const PANELS = ['ship', 'foe', 'wind'] as const;
type Panel = (typeof PANELS)[number];
const open = new Set<Panel>();
try {
  const kept = localStorage.getItem('panels');
  if (kept !== null) {
    open.clear();
    for (const p of PANELS) if (kept.split(' ').includes(p)) open.add(p);
  }
} catch {
  // No storage here; the defaults will do.
}
function showPanels() {
  for (const p of PANELS) document.body.classList.toggle(`show-${p}`, open.has(p));
  for (const b of document.querySelectorAll<HTMLElement>('#panels [data-panel]')) b.setAttribute('aria-pressed', String(open.has(b.dataset.panel as Panel)));
}
function togglePanel(p: Panel) {
  open.has(p) ? open.delete(p) : open.add(p);
  showPanels();
  try {
    localStorage.setItem('panels', [...open].join(' '));
  } catch {
    // As above.
  }
}
showPanels();

/** What the crosshair is on from deck level. Ships are judged by bearing, since a low eye can't judge range on the water. */
function sighted() {
  const eye = scene.sight;
  let best: { foe: Ship; x: number; z: number; off: number; d: number } | null = null;
  for (const foe of fightingEnemies()) {
    const [dx, dz] = [foe.x - eye.x, foe.z - eye.z];
    const d = Math.hypot(dx, dz);
    const b = bearing(dx, dz);
    const half = Math.atan((foe.spec.length * 0.5 * Math.abs(Math.sin(foe.heading - b)) + foe.spec.beam / 2) / d);
    const off = Math.abs(wrap(b - eye.yaw)) - half;
    const f = forward(eye.yaw);
    if (off < 0.13 * eye.slack && (!best || off < best.off)) best = { foe, x: eye.x + f.x * d, z: eye.z + f.z * d, off, d };
  }
  return best;
}

function showMenu() {
  const seed = newSeed();
  battle = createBattle(own, foes, seed, createCaptain({ seed }));
  target = battle.enemies[0];
  // Skip the approach so there is something to look at.
  for (let i = 0; i < 60 * 25; i++) battle.world.step();
  battle.world.events = [];
  scene.load(battle.world, battle.player);
  setMode('menu');
}

function startBattle() {
  battle = createBattle(own, foes, newSeed(), (w, s, dt) => pilot?.step(s, w.wind, w.ships, dt));
  pilot = plotting = plotted = null;
  $('#arrive').hidden = true;
  target = battle.enemies[0];
  shutWarned = false;
  dazed = false;
  volleyed = { ours: false, lost: 0, told: false };
  bounced = { me: 0, foe: 0, told: false };
  ended = lastAlive = 0;
  fallen = null;
  lastSwamp = lastTrack = -99;
  skipped = hinted = false;
  laid = null;
  proposed = null;
  battle.player.cmd.stow = true;
  setHold(false);
  scene.load(battle.world, battle.player);
  hud.load(battle.player, battle.enemies);
  setMode('battle');
  sound.start();
  const n = battle.enemies.length;
  hud.say(n > 1 ? `${n} sail in sight, the ${target.name} leading.` : `Sail in sight: the ${target.name}, ${target.spec.rate}.`);
  hud.say(touch ? 'Tap a ship to lay the guns on her.' : 'Click a ship to lay the guns on her, then Space to fire. Right-click the sea to send your ship there.');
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const named = (h: number) => COMPASS[((Math.round(h / (Math.PI / 4)) % 8) + 8) % 8];

/** The heading dragged out from the mark, once the drag is long enough to mean one. */
function dragged(): number | null {
  if (!plotting || Math.hypot(mouse.x - plotting.x, mouse.y - plotting.y) < 22) return null;
  const to = scene.pick(mouse.x, mouse.y);
  return bearing(to.x - plotting.at.x, to.z - plotting.at.z);
}

/** Starts an order to the helm from the overhead view. Letting go gives it. */
function beginCourse(x: number, y: number, add: boolean) {
  if (mode !== 'battle' || paused || battle.player.status !== 'fighting') return;
  if (view === 'map') plotting = { x, y, at: scene.pick(x, y), add: add && !!pilot?.marks.length };
  // From the deck there's no judging a spot on the sea, but you can point.
  else if (view === 'deck') setCourse([], scene.sight.yaw);
}

function setCourse(marks: Point[], heading: number | null, engage: Side | 0 = 0) {
  const { player } = battle;
  if (mode !== 'battle' || paused || player.status !== 'fighting') return;
  pilot = new Pilot(marks.slice(0, 12), heading);
  pilot.engage = engage;
  hoveTo = false;
  if (player.cmd.sail === 0) player.cmd.sail = 2;
  plotAt = -99;
  if (!engage) hud.say(!marks.length ? `Steering ${named(heading!)}.` : heading !== null ? `Making for the mark, then ${named(heading)}.` : marks.length > 1 ? `Making for ${marks.length} marks in turn.` : 'Making for the mark.');
}

function endCourse(x: number, y: number) {
  if (!plotting) return;
  [mouse.x, mouse.y] = [x, y];
  const { at, add } = plotting;
  const heading = dragged();
  plotting = null;
  setCourse(add && pilot ? [...pilot.marks, at] : [at], heading, add && pilot && heading === null ? pilot.engage : 0);
}

const sideName = (s: number) => (s > 0 ? 'starboard' : 'port');

/** Which side to show the enemy: on reaching the last mark, or from now on if there isn't one. */
function engage(side: Side) {
  const { player } = battle;
  if (mode !== 'battle' || paused || player.status !== 'fighting') return;
  if (!fightingEnemies().length) return hud.say('There’s nobody left to engage.');
  const marks = pilot?.marks ?? [];
  setCourse(marks, null, side);
  hud.say(marks.length ? `We’ll engage to ${sideName(side)} from the mark.` : `Engaging to ${sideName(side)}.`);
}
let hoveTo = false;

/** Keeps the chart and the crew's report up to date. */
function showCourse() {
  const { world, player } = battle;
  if (pilot && (mode !== 'battle' || player.status !== 'fighting')) pilot = null;
  if (pilot?.doing === 'arrived') {
    pilot = null;
    hud.say('We’re at the mark. Sail in and lying to.');
  }
  if (pilot?.engage) {
    // Whoever the guns are laid on, or failing that the ship you're looking at, until she's beaten.
    const up = (s?: Ship | null) => (s?.status === 'fighting' ? s : null);
    pilot.foe = up(laid?.on) ?? up(pilot.foe) ?? up(target) ?? nearestTo(player, fightingEnemies());
    if (pilot.settled && !hoveTo) {
      hoveTo = true;
      hud.say(pilot.pinched ? 'Hove to, but the wind won’t let her bear.' : `Hove to, ${sideName(pilot.engage)} side to her.`);
    }
  }
  $('#arrive').hidden = !pilot || (!pilot.marks.length && !pilot.engage);
  const plain = $('#arrive [data-side="0"]');
  const word = pilot?.marks.length ? 'Just stop' : 'Cancel';
  if (plain.textContent !== word) plain.textContent = word;
  for (const b of document.querySelectorAll<HTMLElement>('#arrive button')) b.setAttribute('aria-pressed', String(!!pilot && pilot.engage === Number(b.dataset.side) && (pilot.engage !== 0 || pilot.heading === null)));
  if (pilot && Math.abs(world.time - plotAt) > 1.5) {
    plotAt = world.time;
    plotted = pilot.marks.length ? forecast(player, pilot, world.wind) : null;
  }
  const shown = plotting
    ? { track: !plotting.add ? [player, plotting.at] : [], marks: [...(plotting.add ? pilot!.marks : []), plotting.at], heading: dragged() }
    : pilot && { track: plotted?.track ?? [], marks: pilot.marks, heading: pilot.engage && pilot.foe && pilot.marks.length ? pilot.facing(pilot.marks[pilot.marks.length - 1]) : pilot.heading, side: pilot.engage };
  scene.course.set(shown);
  hud.course = null;
  if (!pilot) {
    player.cmd.astern = false;
    return;
  }
  const s = plotted?.seconds;
  const eta = s == null ? '' : `, ${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const { doing } = pilot;
  hud.course =
    doing === 'tacking' ? 'Going about' : doing === 'wearing' ? 'Wearing round' : doing === 'stopping' ? 'Stopping at the mark'
    : pilot.engage && (doing === 'holding' || doing === 'lying') ? (pilot.pinched ? 'Wind won’t let her bear' : `${pilot.engage > 0 ? 'Starboard' : 'Port'} side to her`)
    : doing === 'holding' ? (pilot.pinched ? 'As near the wind as she’ll lie' : `Steering ${named(pilot.heading ?? player.heading)}`)
    : `${doing === 'beating' ? 'Beating up' : 'To the mark'}${eta}`;
}

function setAmmo(a: AmmoId) {
  if (mode === 'battle') battle.player.cmd.ammo = a;
}

function fire(rolling: boolean) {
  const { player } = battle;
  if (mode !== 'battle' || paused || player.status !== 'fighting') return;
  if (!laid) return hud.say(touch ? 'The guns aren’t laid. Tap a target first.' : 'The guns aren’t laid. Click a target first.');
  if (player.cmd.hold) return hud.say(touch ? 'Holding fire. Tap Hold again to open fire.' : 'Holding fire. Press H to open fire.');
  const side = sideOf(player, player.cmd.aim);
  const name = side > 0 ? 'Starboard' : 'Port';
  if (!solve(player, side, player.cmd.aim, player.ammo).bears) hud.say(masked(player, bearing(player.cmd.aim.x - player.x, player.cmd.aim.z - player.z)) ? (player.spec.form === 'steel' ? 'Our own upperworks are in the way. Turn her.' : 'Pilot house is in the way. Turn her.') : player.spec.turrets.length ? 'Turret’s still swinging round.' : 'Guns won’t bear. Turn her.');
  else if (loadedFrac(player, side) === 0) hud.say(player.spec.turrets.length ? 'Still loading.' : `${name} battery still loading.`);
  else player.cmd.fire = { side, rolling };
}

/** Torpedoes go at the ship you're looking at. The tubes work out the lead. */
function fireTorpedoes() {
  const { player } = battle;
  if (mode !== 'battle' || paused || player.status !== 'fighting' || !player.spec.torpedoes) return;
  if (player.cmd.hold) return hud.say('Holding fire. Press H to open fire.');
  if (!player.torpedoes) return hud.say('No torpedoes left.');
  if (!tubesReady(player)) return hud.say('Training the next mount.');
  if (target.status === 'sunk') return hud.say('No target. Press Q for the next ship.');
  const at = torpedoLead(player, target);
  if (!tubesBear(player, at)) return hud.say('Tubes won’t bear. Turn your side to her.');
  if (Math.hypot(at.x - player.x, at.z - player.z) > player.spec.torpedoes.range) return hud.say('Too far for torpedoes.');
  player.cmd.torpedo = at;
}
hud.fireTubes = fireTorpedoes;

/** Lookouts call out tracks running at us. */
function watchTracks() {
  const { world, player } = battle;
  if (world.time - lastTrack < 12) return;
  for (const t of world.torpedoes) {
    const [dx, dz] = [player.x - t.x, player.z - t.z];
    const d = forward(t.heading);
    const along = dx * d.x + dz * d.z;
    if (t.owner === player.id || along < 0 || along > 600 || Math.abs(dx * d.z - dz * d.x) > player.spec.length) continue;
    lastTrack = world.time;
    return hud.say(`Torpedo tracks to ${sideOf(player, t) > 0 ? 'starboard' : 'port'}! Turn towards them.`, 'bad');
  }
}

const plural = (n: number, one: string) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`;

/** Two columns of the same ships: pick one to command, and add as many as you like to meet. */
function drawPicker() {
  for (const b of document.querySelectorAll<HTMLElement>('#own .pick')) b.setAttribute('aria-pressed', String(b.dataset.id === own));
  for (const row of document.querySelectorAll<HTMLElement>('#foes .row')) {
    const id = row.dataset.id as SpecId;
    const n = foes.filter((f) => f === id).length;
    row.querySelector('.pick')!.setAttribute('aria-pressed', String(n > 0));
    row.querySelector('small')!.textContent = n ? `× ${n}` : String(SPECS[id].year);
    row.querySelector<HTMLElement>('.minus')!.hidden = !n;
  }
  const s = SPECS[own];
  $('#own .about').innerHTML = `<b>${entry(own).names[0]}</b> ${broadsideWeight(s)} lb broadside, ${s.crew} men. ${entry(own).blurb}`;
  const sum = (f: (id: SpecId) => number) => foes.reduce((n, id) => n + f(id), 0);
  const total = `<b>${plural(foes.length, 'ship')}</b> ${plural(sum((id) => gunCount(SPECS[id])), 'gun')}, ${sum((id) => SPECS[id].crew).toLocaleString('en')} men.`;
  $('#foes .about').innerHTML = foes.length ? `${total} ${entry(lastFoe).blurb}` : 'Tap a ship to add her.';
  const go = $<HTMLButtonElement>('#fight');
  go.disabled = !foes.length;
  $<HTMLButtonElement>('#clear').disabled = !foes.length;
  go.textContent = !foes.length ? 'Add an enemy to begin' : foes.length > 1 ? `Take on ${foes.length} ships` : 'Clear for action';
}
for (const list of ['#own', '#foes']) {
  const host = $(`${list} .ships`);
  for (const [era, label] of Object.entries(ERAS).reverse()) {
    const h = document.createElement('h3');
    h.textContent = label;
    host.append(h);
    for (const e of FLEET.filter((x) => SPECS[x.id].era === Number(era))) {
      const { rate, year } = SPECS[e.id];
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.id = e.id;
      const b = document.createElement('button');
      b.className = 'pick';
      b.dataset.id = e.id;
      b.innerHTML = `${rate}<small>${year}</small>`;
      b.onclick = () => {
        if (list === '#own') own = e.id;
        else if (foes.length < MAX_ENEMIES) {
          foes.push(e.id);
          lastFoe = e.id;
        }
        drawPicker();
      };
      row.append(b);
      if (list === '#foes') {
        const less = document.createElement('button');
        less.className = 'minus';
        less.textContent = '−';
        less.setAttribute('aria-label', `One fewer ${rate}`);
        less.onclick = () => {
          foes.splice(foes.lastIndexOf(e.id), 1);
          if (foes.length && !foes.includes(lastFoe)) lastFoe = foes[foes.length - 1];
          drawPicker();
        };
        row.append(less);
      }
      host.append(row);
    }
  }
}
for (const b of document.querySelectorAll<HTMLElement>('#presets button'))
  b.onclick = () => {
    foes = fleetOf(Number(b.dataset.n));
    lastFoe = foes[0] ?? lastFoe;
    drawPicker();
  };
$('#clear').onclick = () => {
  foes = [];
  drawPicker();
};
$('#fight').onclick = startBattle;
// Keep the keyboard on the ship, or Space would press this again instead of firing.
const press = (b: HTMLElement, act: () => void) =>
  (b.onclick = () => {
    b.blur();
    if (mode === 'battle' && !paused) act();
  });
for (const b of document.querySelectorAll<HTMLElement>('#views button')) press(b, () => (b.dataset.view === 'glass' ? toggleGlass() : goTo(b.dataset.view as View)));
for (const b of document.querySelectorAll<HTMLElement>('#panels [data-panel]')) press(b, () => togglePanel(b.dataset.panel as Panel));
for (const b of document.querySelectorAll<HTMLElement>('#arrive button'))
  press(b, () => {
    const side = Number(b.dataset.side) as Side | 0;
    if (side) engage(side);
    else if (pilot?.marks.length) setCourse(pilot.marks, null);
    else pilot = null;
  });
press($('#walk'), toggleWalk);
press($('#help'), () => {
  setPaused(true);
  $<HTMLDetailsElement>('#paused details').open = true;
});
$('#paused').append($('#controls').cloneNode(true));
$('#paused details').removeAttribute('id');
$('#again').onclick = startBattle;
$('#back').onclick = showMenu;
$('#quit').onclick = showMenu;

addEventListener('keydown', (e) => {
  if (mode !== 'battle' || e.metaKey || e.ctrlKey || e.altKey) return;
  const first = !keys.has(e.code);
  keys.add(e.code);
  // Tab keeps its usual job while the pause box is up.
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) || (e.code === 'Tab' && !paused)) e.preventDefault();
  if (!first) return;
  if (e.code === 'KeyP' || e.code === 'Escape') setPaused(!paused);
  if (e.code === 'KeyM') toggleSound();
  if (e.code === 'KeyV' && !paused) nextView();
  if (e.code === 'Minus') zoomBy(1.2);
  if (e.code === 'Equal') zoomBy(1 / 1.2);
  if (paused) return;
  const cmd = battle.player.cmd;
  if (e.code === 'KeyG') toggleWalk();
  const panel = ({ KeyC: 'ship', KeyX: 'foe', KeyB: 'wind' } as Record<string, Panel>)[e.code];
  if (panel) togglePanel(panel);
  if (e.code === 'Tab') document.body.classList.toggle('bare');
  // On foot, the letters are for your legs. The arrows always sail the ship.
  const helm = !scene.walking;
  if ((helm && e.code === 'KeyW') || e.code === 'ArrowUp') cmd.sail = Math.min(3, cmd.sail + 1);
  if ((helm && e.code === 'KeyS') || e.code === 'ArrowDown') cmd.sail = Math.max(0, cmd.sail - 1);
  const pick = /^Digit([1-9])$/.exec(e.code);
  const ammo = pick && battle.player.spec.ammo[+pick[1] - 1];
  if (ammo) setAmmo(ammo);
  // Hove to, the crew handle the sail. Touching it means you want to be off.
  if (pilot?.doing === 'lying' && ((helm && ['KeyW', 'KeyS'].includes(e.code)) || ['ArrowUp', 'ArrowDown'].includes(e.code))) {
    pilot = null;
    hud.say('You have the helm.');
  }
  if (e.code === 'KeyZ') toggleGlass();
  if (e.code === 'KeyQ') nextTarget();
  if (e.code === 'KeyE') layGuns(mouse.x, mouse.y);
  if (e.code === 'Comma') engage(-1);
  if (e.code === 'Period') engage(1);
  if (e.code === 'KeyN') {
    beginCourse(mouse.x, mouse.y, e.shiftKey);
    endCourse(mouse.x, mouse.y);
  }
  if (e.code === 'KeyH') toggleHold();
  if (e.code === 'Space') fire(false);
  if (e.code === 'KeyF') fire(true);
  if (e.code === 'KeyR') fireTorpedoes();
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
  if (mode === 'battle' && !paused && view !== 'map' && (document.pointerLockElement === canvas || noLock || e.buttons)) scene.turn(clamp(e.movementX, -200, 200), clamp(e.movementY, -200, 200));
});
document.addEventListener('pointerlockchange', () => {
  // Esc gives the mouse back without telling us, so take it as a pause.
  if (!document.pointerLockElement && mode === 'battle' && view !== 'map' && !paused) setPaused(true);
});
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // A second finger means a pinch, not an order.
    proposed = fingers.size === 1 ? { x: e.clientX, y: e.clientY } : null;
    return;
  }
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  // A Mac's other right click.
  if (e.button === 2 || (e.button === 0 && e.ctrlKey)) return beginCourse(e.clientX, e.clientY, e.shiftKey);
  if (e.button !== 0) return;
  if (mode === 'battle' && view !== 'map' && !noLock && !document.pointerLockElement) return holdMouse();
  layGuns(mouse.x, mouse.y);
});
addEventListener('pointerup', (e) => e.pointerType !== 'touch' && endCourse(e.clientX, e.clientY));
addEventListener('contextmenu', (e) => e.preventDefault());
const zoomBy = (k: number) => scene.zoomBy(k);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomBy(Math.exp(clamp(e.deltaY, -120, 120) * 0.0022));
}, { passive: false });

const fightingEnemies = () => battle.enemies.filter((e) => e.status === 'fighting');
const nearestTo = (p: { x: number; z: number }, ships: Ship[]) => {
  const d = (e: Ship) => Math.hypot(e.x - p.x, e.z - p.z);
  return ships.reduce<Ship | null>((a, b) => (!a || d(b) < d(a) ? b : a), null);
};

/** Turns the standing order into a point for the guns to aim at, as both ships move. */
function updateAim() {
  const { player } = battle;
  const left = fightingEnemies();
  // Stay to watch her go for a while before turning to the next.
  if (target.status === 'fighting') lastAlive = battle.world.time;
  if (target.status !== 'fighting' && left.length && battle.world.time - lastAlive > 8 && !(view === 'close' && target.status !== 'sunk')) target = nearestTo(longArm(player.spec) ? target : player, left)!;
  if (view === 'close' && target.status === 'fighting') goTo('map');
  if (laid?.on && laid.on.status !== 'fighting') {
    // She's beaten. Leave the guns pointing where they are until told otherwise.
    const { aim } = player.cmd;
    laid = { on: null, bearing: bearing(aim.x - player.x, aim.z - player.z), range: Math.hypot(aim.x - player.x, aim.z - player.z) };
    if (left.length) hud.say('She’s beaten. Guns await a new target.');
  }
  player.cmd.stow = !laid;
  if (!laid) {
    const f = forward(player.heading);
    player.cmd.aim = { x: player.x + f.x * 200, z: player.z + f.z * 200 };
  } else if (laid.on) {
    const at = trackOf(laid.on);
    player.cmd.aim = { x: at.x + laid.x, z: at.z + laid.z, y: aimHigh(laid.on, player.ammo) };
  } else {
    const f = forward(laid.bearing);
    player.cmd.aim = { x: player.x + f.x * laid.range, z: player.z + f.z * laid.range };
  }
}

/** A battleship's fire control works out the lead. Everyone else judges it by eye. */
const trackOf = (foe: Ship) => (longArm(battle.player.spec) ? leadOn(battle.player, foe, battle.player.ammo) : foe);

/** Gives the order: lay the guns on whatever is at this spot on the screen. */
function layGuns(x: number, y: number) {
  const { player } = battle;
  if (mode !== 'battle' || paused || player.status !== 'fighting') return;
  if (view !== 'map') {
    const seen = view === 'deck' ? sighted() : null;
    if (seen) {
      const { foe } = seen;
      target = foe;
      const auto = longArm(player.spec) && seen.off < 0.02;
      laid = { on: foe, x: auto ? 0 : seen.x - trackOf(foe).x, z: auto ? 0 : seen.z - trackOf(foe).z };
    } else if (view === 'deck') {
      const p = scene.pick(innerWidth / 2, innerHeight / 2);
      laid = { on: null, bearing: scene.sight.yaw, range: clamp(Math.hypot(p.x - player.x, p.z - player.z), 40, maxRange(player.ammo, player.spec)) };
    } else return hud.say('She’s beaten. Press Q for the next ship.');
    return updateAim();
  }
  const p = scene.pick(x, y);
  const gap = (a: { x: number; z: number }) => Math.hypot(a.x - p.x, a.z - p.z);
  const foe = nearestTo(p, fightingEnemies());
  const at = foe && trackOf(foe);
  if (foe && at && Math.min(gap(foe), gap(at)) < scene.reach) {
    target = foe;
    // Picking out the ship or her gold diamond is enough for fire control. Anywhere else is your own correction.
    const sure = longArm(player.spec) && Math.min(gap(foe), gap(at)) < 40 + foe.spec.length / 2;
    laid = { on: foe, x: sure ? 0 : p.x - at.x, z: sure ? 0 : p.z - at.z };
  } else laid = { on: null, bearing: bearing(p.x - player.x, p.z - player.z), range: gap(player) };
  updateAim();
}

function setHold(on: boolean) {
  battle.player.cmd.hold = on;
  $('#hold').setAttribute('aria-pressed', String(on));
}
function toggleHold() {
  if (mode !== 'battle' || paused || battle.player.status !== 'fighting') return;
  const on = !battle.player.cmd.hold;
  setHold(on);
  hud.say(on ? 'Hold your fire!' : 'Free to fire.');
}

/** What the guns have been told, and how far they've got with it. */
function showOrders() {
  const { player } = battle;
  const { aim, hold } = player.cmd;
  const up = mode === 'battle' && !!laid;
  scene.showLaid(up ? aim : null, up && proposed ? scene.pick(proposed.x, proposed.y) : null);
  if (mode !== 'battle') return;
  let state = 'Guns not laid';
  if (laid) {
    const side = sideOf(player, aim);
    const turrets = player.spec.turrets.length > 0;
    const on = laid.on ? `On ${laid.on.name}` : 'On a bearing';
    const blocked = masked(player, bearing(aim.x - player.x, aim.z - player.z));
    const all = player.spec.turrets.length;
    const bear = player.spec.turrets.filter((_, i) => solve(player, side, aim, player.ammo, i).bears).length;
    const ready = all > 1 && bear < all ? `${bear} of ${all} turrets bear` : 'ready';
    const doing = !solve(player, side, aim, player.ammo).bears ? (turrets && !blocked ? 'training' : 'won’t bear') : loadedFrac(player, side) > 0 ? ready : 'loading';
    state = `${on}: ${doing}`;
  }
  hud.orders(hold ? `Holding fire. ${state}` : state, !!hold);
}

/** Steps through the enemies still fighting, nearest first. */
function nextTarget() {
  if (mode !== 'battle') return;
  const { player } = battle;
  const d = (e: Ship) => Math.hypot(e.x - player.x, e.z - player.z);
  const left = fightingEnemies().sort((a, b) => d(a) - d(b));
  if (!left.length) return;
  target = left[(left.indexOf(target) + 1) % left.length];
  if (glass) scene.raiseGlass(target);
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
  else if (proposed) proposed = { x: e.clientX, y: e.clientY };
}
for (const type of ['pointerup', 'pointercancel'] as const)
  addEventListener(type, (e) => {
    if (!fingers.delete(e.pointerId)) return;
    // Lifting the finger gives the order.
    if (proposed && type === 'pointerup') layGuns(proposed.x, proposed.y);
    proposed = null;
  });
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
holdKey('#port', 'ArrowLeft');
holdKey('#starboard', 'ArrowRight');
holdKey('#fast', 'KeyT');
const trim = (by: number) => {
  if (!paused) battle.player.cmd.sail = clamp(battle.player.cmd.sail + by, 0, 3);
};
onPress('#more', () => trim(1));
onPress('#less', () => trim(-1));
onPress('#broadside', () => fire(false));
onPress('#rolling', () => fire(true));
$('#foe').addEventListener('pointerdown', () => touch && nextTarget());
onPress('#hold', toggleHold);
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
/** `watched`: the enemies you can see well enough to make out small damage. */
function report(events: WorldEvent[], watched: Set<Ship>) {
  const { player, enemies } = battle;
  // With more than one of them about, "she" isn't enough.
  const many = enemies.length > 1;
  const she = (s: Ship) => (many ? `The ${s.name}` : 'She');
  const her = (s: Ship) => (many ? `The ${s.name}’s` : 'Her');
  const mine = (s: Ship) => s === player;
  let raked = 0;
  let raking = 0;
  // In a great fleet, only the ship you're watching gets the small news.
  const minor = (s: Ship) => enemies.length <= 12 || mine(s) || s === target;
  // Falling masts, fires and explosions show for miles. The rest you have to be looking at.
  const missed = (s: Ship) => !mine(s) && !watched.has(s);
  for (const e of events) {
    if ((e.type === 'rudder' || e.type === 'wheel') && missed(e.ship)) continue;
    if ((e.type === 'struck' || e.type === 'sinking') && !mine(e.ship)) fallen = e.ship;
    if ((e.type === 'mast' || e.type === 'rudder' || e.type === 'wheel' || e.type === 'ablaze') && !minor(e.ship)) continue;
    // Our own people, so there's no secret about it.
    if (e.type === 'musketry' && mine(e.ship) && !volleyed.ours) {
      volleyed.ours = true;
      hud.say('Small arms, open fire!');
    }
    if (e.type === 'musketry' && mine(e.foe) && (volleyed.lost += e.casualties) >= 5 && !volleyed.told) {
      volleyed.told = true;
      hud.say('They’re picking men off our deck!', 'bad');
    }
    if (e.type === 'hit' && e.result.kind === 'rake') mine(e.ship) ? raked++ : raking++;
    if (e.type === 'hit' && e.result.kind === 'armour') {
      if (mine(e.ship)) bounced.me++;
      else if (!missed(e.ship)) bounced.foe++;
    }
    // When she blows up, the masts go without saying.
    if (e.type === 'hit' && e.result.mountLost && !missed(e.ship)) mine(e.ship) ? hud.say('One of our gun mounts is wrecked!', 'bad') : hud.say(`${she(e.ship)}${many ? ' has' : '’s'} lost a gun mount!`, 'good');
    if (e.type === 'mast' && !e.ship.blownUp) {
      const m = e.ship.spec.masts[e.index].name;
      if (mine(e.ship)) hud.say(`Our ${m} has gone by the board!`, 'bad');
      else hud.say(`${her(e.ship)} ${m} is down!`, 'good');
    }
    if (e.type === 'launch') {
      if (mine(e.ship)) hud.say(`Torpedoes away. ${e.ship.torpedoes ? `${e.ship.torpedoes} left` : 'That’s the last of them'}.`);
      else if (!missed(e.ship)) hud.say(`${she(e.ship)}${many ? ' has' : '’s'} fired torpedoes!`, 'bad');
    }
    if (e.type === 'torpedo') mine(e.ship) ? hud.say('We’ve been torpedoed!', 'bad') : hud.say(`Torpedo hit on the ${e.ship.name}!`, 'good');
    if (e.type === 'rudder') mine(e.ship) ? hud.say('Our rudder’s shot away! Rigging tackles.', 'bad') : hud.say(`${her(e.ship)} rudder is gone!`, 'good');
    if (e.type === 'wheel') mine(e.ship) ? hud.say('A paddle wheel’s smashed! She’s pulling to that side.', 'bad') : hud.say(many ? `The ${e.ship.name} has lost a wheel!` : 'One of her wheels is smashed!', 'good');
    if (e.type === 'ablaze') mine(e.ship) ? hud.say('We’re on fire! All hands to the pumps.', 'bad') : hud.say(`${she(e.ship)}${many ? ' is' : '’s'} on fire!`, 'good');
    if (e.type === 'explode') mine(e.ship) ? hud.say('The magazine!', 'bad') : hud.say(`${her(e.ship)} magazine has gone up!`, 'good');
    if (e.type === 'collide' && e.force > 2 && (mine(e.a) || mine(e.b))) hud.say('We’ve run aboard each other!', 'bad');
    if (e.type === 'struck') mine(e.ship) ? hud.say('Our colours are down.', 'bad') : hud.say(`${she(e.ship)}${many ? ' has' : '’s'} struck!`, 'good');
    if (e.type === 'sinking') mine(e.ship) ? hud.say('She’s going down under us!', 'bad') : hud.say(e.cause === 'fire' ? `The ${e.ship.name} is ablaze from end to end. They’re taking to the boats!` : `The ${e.ship.name} is going down!`, 'good');
  }
  if (bounced.me > 2 && !bounced.told) {
    bounced.told = true;
    hud.say('Their shot’s bouncing off!', 'good');
  }
  if (bounced.foe > 2 && !bounced.told) {
    bounced.told = true;
    hud.say('Our shot’s bouncing off her!', 'bad');
  }
  if (!dazed && player.director < 0.7) {
    dazed = true;
    hud.say('Rangefinders are smashed. Our shooting’s going wild.', 'bad');
  }
  if (!shutWarned && (portsShut(player, 1) || portsShut(player, -1))) {
    shutWarned = true;
    hud.say('Lower lee ports are under water. Take in sail to open them.', 'bad');
  }
  if (swamping(player) && player.status === 'fighting' && battle.world.time - lastSwamp > 10) {
    lastSwamp = battle.world.time;
    hud.say('She’s heeling too far! The sea’s coming in at the gunports. Take in sail!', 'bad');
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
let dazed = false;
/** Small arms: whether ours have opened fire, how many men theirs have cost us, and whether we've said so. */
let volleyed = { ours: false, lost: 0, told: false };
let bounced = { me: 0, foe: 0, told: false };

function finish(o: Outcome) {
  const { player, enemies, world } = battle;
  const enemy = enemies[0];
  const many = enemies.length > 1;
  const mins = Math.max(1, Math.round(world.time / 60));
  const lost = player.spec.crew - player.crew;
  const theirs = enemies.reduce((n, e) => n + e.spec.crew - e.crew, 0);
  const beaten = enemies.filter((e) => e.status !== 'fighting');
  const taken = beaten.filter((e) => e.status === 'struck').length;
  const tally = [taken && `${taken} struck`, beaten.length - taken && `${beaten.length - taken} sunk`, enemies.length - beaten.length && `${enemies.length - beaten.length} still fighting`].filter(Boolean).join(', ');
  const bill = `${mins} ${mins === 1 ? 'minute' : 'minutes'} of action. ${many ? `Of ${enemies.length} ships: ${tally}. ` : ''}We lost ${lost} hands, ${many ? 'they lost' : `the ${enemy.name}`} ${theirs.toLocaleString('en')}.`;
  const [title, text] =
    o === 'won'
      ? [many ? 'The squadron is beaten' : enemy.blownUp ? 'She blows up' : enemy.status === 'struck' ? 'She strikes her colours' : 'The enemy founders', bill]
      : o === 'lost'
        ? [player.status === 'struck' ? 'You have struck' : `The ${player.name} is lost`, bill]
        : many
          ? [beaten.length ? 'The rest have run for it' : 'Contact lost', bill]
          : pressure(enemy) > pressure(player) + 0.1
            ? ['She has run for it', `The ${enemy.name} is out of reach, with the worse of it. ${bill}`]
            : ['Contact lost', bill];
  $('#verdict-title').textContent = title;
  $('#verdict-text').textContent = text;
  $('#again').textContent = many ? 'Fight them again' : 'Fight her again';
  setMode('over');
  $('#again').focus({ preventScroll: true });
}

/** A battleship's fire control marks where her target will be when the shells come down. */
function showLead() {
  const { player } = battle;
  const far = mode === 'battle' && view !== 'close' && longArm(player.spec) && target.status !== 'sunk';
  scene.showLead(far && target.status === 'fighting' ? leadOn(player, target, player.ammo) : null);
}

let last = performance.now();
let owed = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const { world, player } = battle;
  const pace = paused ? 0 : mode === 'battle' && keys.has('KeyT') ? 3 : 1;
  const simDt = dt * pace;

  if (mode === 'battle' && !paused) {
    const held = (...codes: string[]) => (codes.some((c) => keys.has(c)) ? 1 : 0);
    const [x, y] = [held('KeyD') - held('KeyA'), held('KeyW') - held('KeyS')];
    player.cmd.helm = clamp(held('ArrowRight') - held('ArrowLeft') + (scene.walking ? 0 : x), -1, 1);
    if (scene.walking) scene.stride(player, y, x, !!held('ShiftLeft', 'ShiftRight'), dt);
    // Your hand on the wheel overrules any course you'd set.
    if (player.cmd.helm && pilot) {
      pilot = null;
      hud.say('You have the helm.');
    }
    updateAim();
  }
  for (owed += simDt; owed >= TUNING.dt; owed -= TUNING.dt) world.step();
  const events = world.events;
  world.events = [];
  scene.handle(events, world, mode === 'menu' ? -1 : player.id);

  if (mode !== 'menu') {
    // You know what you've seen: through the glass, or close to.
    const eyed = glass && mode === 'battle' ? sighted()?.foe : null;
    const watched = new Set(battle.enemies.filter((e) => e === eyed || (e.status !== 'sunk' && Math.hypot(e.x - player.x, e.z - player.z) < NAKED_EYE) || (view === 'close' && e === target)));
    report(events, watched);
    if (mode === 'battle') watchTracks();
    for (const e of watched) hud.observe(e, world.time);
    showCourse();
    hud.update(player, target, world.wind, world.time);
    $<HTMLButtonElement>('#views [data-view=close]').disabled = !boardable();
    hud.track(target, (e) => scene.project(e.x, e.z), player);
  }
  const seen = mode === 'battle' && view === 'deck' ? sighted() : null;
  $('#walk').setAttribute('aria-pressed', String(scene.walking));
  $('#sight span').textContent = seen ? `${seen.foe.name}, ${Math.round(seen.d / 10) * 10} m` : '';
  showLead();
  showOrders();
  const fighting = mode === 'battle' && player.status === 'fighting' && !ended && !!laid;
  const side = sideOf(player, player.cmd.aim);
  scene.showAim(fighting ? player : null, side, fighting ? solve(player, side, player.cmd.aim, player.ammo) : null, player.ammo, loadedFrac(player, side));
  scene.render(world, player, target.status === 'sunk' ? null : target, simDt, dt);

  // Let the end of the fight play out before putting a panel over it.
  const result = outcome(battle);
  if (result && mode !== 'over') {
    ended += simDt;
    // A dying ship gets her time on stage.
    const dying = [player, ...battle.enemies].some((s) => s.status === 'sinking');
    // With a mouse she can be watched to the end; Enter cuts it short.
    const watch = dying && result !== 'parted' && mode === 'battle' && !skipped;
    if (watch && ended > 5 && !hinted) {
      hinted = true;
      hud.say(matchMedia('(pointer: coarse)').matches ? 'It’s over. Watch her go.' : 'It’s over. Watch her go, or press Enter.', 'good');
    }
    if (ended > (result === 'parted' || skipped ? 0.5 : watch ? (matchMedia('(pointer: coarse)').matches ? 18 : 150) : 6)) {
      skipped = hinted = false;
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

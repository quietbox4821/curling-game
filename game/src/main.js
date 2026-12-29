// main.js — Button & Broom: match flow, input, camera and rendering.
// Physics lives in physics.js, the computer skip in ai.js, sound in
// audio.js. The canvas is a fixed 1280x800 logical stage, CSS-scaled to
// fit the window; menus and the control bar are DOM around it.

import {
  SHEET, makeStone, cloneStones, stepStones, settleShot, scoreEnd,
  anyMoving, speedOf, powerForDistance,
} from './physics.js';
import { chooseShot, DIFFICULTIES } from './ai.js';
import * as sfx from './audio.js';

const VW = 1280, VH = 800;
const STONES_PER_END = 4;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // screenshot staging: cover|aim|slide|score

const TEAM = [
  { name: 'You', color: '#e8483f', dark: '#a8231c', light: '#ff8a80' },
  { name: 'Computer', color: '#f2b705', dark: '#b57f02', light: '#ffe082' },
];

const G = {
  mode: 'menu', // menu | aim | aiThink | slide | settle | endScore | matchOver
  paused: false,
  difficulty: 'normal',
  endsTotal: 4,
  end: 1,
  extraEnd: false,
  scores: [], // [{you, ai}] per finished end
  hammer: 0,
  current: 0,
  thrown: { 0: 0, 1: 0 },
  stones: [],
  aim: { angle: 0, power: powerForDistance(SHEET.teeX), spin: 0 },
  aimView: 'sheet', // sheet | house
  sliding: null,
  sweepHeld: false,
  ffHeld: false,
  aiTimer: 0,
  pendingAiShot: null,
  aiPlan: null,
  aiSweepOn: false,
  aiSweepTimer: 0,
  settleTimer: 0,
  banner: null, // {title, sub, until}
  toast: null, // {text, until}
  particles: [],
  trail: [],
  countingIds: new Set(),
  shotSnapshot: null,
  cam: { x: 26, y: 0, scale: 72 },
  t: 0,
};
window.__game = G; // handy for headless checks

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, k) => a + (b - a) * k;

// ---------------------------------------------------------------- match flow
function totals() {
  return G.scores.reduce(
    (acc, s) => ({ you: acc.you + s.you, ai: acc.ai + s.ai }),
    { you: 0, ai: 0 },
  );
}

function banner(title, sub = '', secs = 2.6) {
  G.banner = { title, sub, start: G.t, until: G.t + secs };
}
function toast(text, secs = 2.4) {
  G.toast = { text, until: G.t + secs };
}

function newMatch() {
  G.scores = [];
  G.end = 1;
  G.extraEnd = false;
  G.hammer = 0; // you get the hammer first; it changes hands from there
  hideAllOverlays();
  startEnd();
}

function startEnd() {
  G.stones = [];
  G.thrown = { 0: 0, 1: 0 };
  G.countingIds = new Set();
  G.current = 1 - G.hammer;
  const label = G.extraEnd ? 'Extra end' : `End ${G.end} of ${G.endsTotal}`;
  banner(label, G.hammer === 0 ? 'You have the hammer 🔨' : 'Computer has the hammer 🔨');
  nextTurn();
}

function nextTurn() {
  if (G.thrown[0] >= STONES_PER_END && G.thrown[1] >= STONES_PER_END) {
    finishEnd();
    return;
  }
  if (G.current === 0) {
    G.mode = 'aim';
    G.aim.angle = 0;
    G.aim.power = powerForDistance(SHEET.teeX);
    syncControls();
  } else {
    G.mode = 'aiThink';
    G.aiTimer = 1.15;
    const t = totals();
    G.pendingAiShot = chooseShot(G.stones, 1, G.difficulty, {
      lastStone: G.thrown[0] + G.thrown[1] === STONES_PER_END * 2 - 1,
      hasHammer: G.hammer === 1,
      scoreDiff: t.ai - t.you,
    });
    syncControls();
  }
}

function doThrow(team, shot) {
  const s = makeStone(team, SHEET.hackX, 0);
  s.thrown = true;
  s.spin = shot.spin;
  s.vx = Math.cos(shot.angle) * shot.power;
  s.vy = Math.sin(shot.angle) * shot.power;
  G.stones.push(s);
  G.sliding = s;
  G.trail = [];
  G.shotSnapshot = new Set(G.stones.filter((o) => o.alive && o.team !== team).map((o) => o.id));
  G.mode = 'slide';
  G.aiSweepOn = false;
  sfx.unlockAudio();
  sfx.release();
  syncControls();
}

function onSlideEnd() {
  const events = [];
  const verdict = settleShot(G.stones, events);
  const team = G.current;
  const removedFoes = [...G.shotSnapshot].filter(
    (id) => !G.stones.find((s) => s.id === id)?.alive,
  ).length;
  const thrownStone = G.sliding;
  if (verdict === 'hogged') toast(team === 0 ? 'Hogged! It never crossed the hog line.' : 'Computer hogged it!');
  else if (removedFoes >= 2) toast(team === 0 ? 'Double takeout! 💥' : 'Computer clears two! 💥');
  else if (removedFoes === 1) toast(team === 0 ? 'Takeout! 💥' : 'Computer takes yours out.');
  else if (thrownStone.alive && Math.hypot(thrownStone.x - SHEET.teeX, thrownStone.y) < 0.45) {
    toast(team === 0 ? 'Right on the button! 🎯' : 'Computer sits on the button.');
  } else if (!thrownStone.alive) toast(team === 0 ? 'Out of play.' : "Computer's stone is out.");

  const score = scoreEnd(G.stones);
  G.countingIds = new Set(score.counting);
  G.sliding = null;
  G.sweepHeld = false;
  sfx.setRumble(0);
  sfx.setSweeping(false);
  G.thrown[team]++;
  G.current = 1 - team;
  G.mode = 'settle';
  G.settleTimer = 1.6;
  syncControls();
}

function finishEnd() {
  const score = scoreEnd(G.stones);
  G.countingIds = new Set(score.counting);
  const entry = { you: 0, ai: 0 };
  if (score.team === 0) entry.you = score.points;
  if (score.team === 1) entry.ai = score.points;
  G.scores.push(entry);
  // Hammer: to the team that did not score; a blank end keeps it.
  if (score.team !== null) G.hammer = 1 - score.team;

  const t = totals();
  banner(
    score.team === null ? 'Blank end' : score.team === 0 ? `You score ${score.points}!` : `Computer scores ${score.points}`,
    `You ${t.you} — ${t.ai} Computer`,
    3.2,
  );
  const lastEnd = !G.extraEnd && G.end >= G.endsTotal;
  const tied = t.you === t.ai;
  G.mode = 'endScore';
  sfx.scoreChime(score.team === 0, score.points);

  if ((lastEnd || G.extraEnd) && !tied) {
    showResult(t);
    return;
  }
  $('endTitle').textContent = G.extraEnd ? 'Extra end' : `End ${G.end} of ${G.endsTotal}`;
  $('endText').textContent =
    score.team === null
      ? `Blank end — nobody scores. ${G.hammer === 0 ? 'You keep' : 'Computer keeps'} the hammer.`
      : score.team === 0
        ? `You score ${score.points}! The hammer passes to the computer.`
        : `Computer scores ${score.points}. You get the hammer.`;
  if (tied && (lastEnd || G.extraEnd)) {
    $('endText').textContent += ' The match is tied — an extra end decides it!';
  }
  $('endScore').textContent = `You ${t.you} — ${t.ai} Computer`;
  $('endContinue').textContent = lastEnd && tied ? 'Play the extra end' : 'Next end';
  $('endPanel').classList.remove('hidden');
  syncControls();
}

function showResult(t) {
  G.mode = 'matchOver';
  const win = t.you > t.ai;
  $('resultTitle').textContent = win ? '🏆 You win!' : 'Computer wins';
  $('resultText').textContent = win
    ? `Final score ${t.you}–${t.ai}. The skip salutes you.`
    : `Final score ${t.you}–${t.ai}. Shake hands and run it back?`;
  const rows = G.scores
    .map((s, i) => `<tr><td>${i + 1 > G.endsTotal ? 'Extra' : i + 1}</td><td>${s.you}</td><td>${s.ai}</td></tr>`)
    .join('');
  $('resultTable').innerHTML =
    `<table><tr><th>End</th><th>You</th><th>Computer</th></tr>${rows}` +
    `<tr><th>Total</th><th>${t.you}</th><th>${t.ai}</th></tr></table>`;
  $('resultPanel').classList.remove('hidden');
  sfx.fanfare(win);
  syncControls();
}

// ------------------------------------------------------------------- overlays
function hideAllOverlays() {
  for (const id of ['menu', 'help', 'pause', 'endPanel', 'resultPanel']) {
    $(id).classList.add('hidden');
  }
}
function showMenu() {
  hideAllOverlays();
  $('menu').classList.remove('hidden');
  G.mode = 'menu';
  G.paused = false;
  stageMenuStones();
  syncControls();
}

// ------------------------------------------------------------------- controls
function syncControls() {
  const aiming = G.mode === 'aim' && !G.paused;
  $('power').disabled = !aiming;
  $('power').value = G.aim.power;
  $('spinLeft').disabled = !aiming;
  $('spinRight').disabled = !aiming;
  $('throwBtn').classList.toggle('hidden', G.mode === 'slide' && G.current === 0);
  $('throwBtn').disabled = !aiming;
  $('throwBtn').textContent =
    G.mode === 'aiThink' ? 'Computer is thinking…' :
    G.mode === 'slide' ? 'Stone sliding…' :
    G.mode === 'settle' ? '…' : 'Throw stone';
  const sweepVisible = G.mode === 'slide' && G.current === 0;
  $('sweepBtn').classList.toggle('hidden', !sweepVisible);
  updateSpinNeedle();
}

function updateSpinNeedle() {
  const pct = 50 + G.aim.spin * 46;
  $('spinNeedle').style.left = `calc(${pct}% - 3px)`;
}

function setPower(p) {
  G.aim.power = clamp(p, 6.4, 12.5);
  $('power').value = G.aim.power;
}
function setSpin(s) {
  G.aim.spin = clamp(Math.round(s * 4) / 4, -1, 1);
  updateSpinNeedle();
}

function playerThrow() {
  if (G.mode !== 'aim' || G.paused) return;
  doThrow(0, { ...G.aim });
}

// ---------------------------------------------------------------------- input
function canvasPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * VW,
    y: ((e.clientY - rect.top) / rect.height) * VH,
  };
}
function screenToWorld(p, view = mainView()) {
  return {
    x: view.cx + (p.x - view.ox) / view.scale,
    y: view.cy + (p.y - view.oy) / view.scale,
  };
}
function aimAt(p) {
  const w = screenToWorld(p);
  if (w.x < 3) return; // too close to the hack to read an angle from
  G.aim.angle = clamp(Math.atan2(w.y, w.x), -0.16, 0.16);
}

let pointerDown = false;
canvas.addEventListener('pointermove', (e) => {
  if (G.mode === 'aim' && !G.paused && (e.pointerType === 'mouse' || pointerDown)) {
    aimAt(canvasPoint(e));
  }
});
canvas.addEventListener('pointerdown', (e) => {
  sfx.unlockAudio();
  pointerDown = true;
  canvas.setPointerCapture(e.pointerId);
  if (G.paused) return;
  if (G.mode === 'aim') aimAt(canvasPoint(e));
  if (G.mode === 'slide' && G.current === 0) G.sweepHeld = true;
});
const endPointer = () => {
  pointerDown = false;
  G.sweepHeld = false;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', (e) => {
  if (G.mode !== 'aim' || G.paused) return;
  e.preventDefault();
  setPower(G.aim.power - Math.sign(e.deltaY) * 0.06);
}, { passive: false });

const keys = {};
addEventListener('keydown', (e) => {
  if (e.repeat) { keys[e.key.toLowerCase()] = true; return; }
  keys[e.key.toLowerCase()] = true;
  const k = e.key.toLowerCase();
  if (k === ' ') {
    e.preventDefault();
    sfx.unlockAudio();
    if (G.mode === 'aim') playerThrow();
    else if (G.mode === 'slide' && G.current === 0) G.sweepHeld = true;
  } else if (k === 'q' && G.mode === 'aim') setSpin(G.aim.spin - 0.25);
  else if (k === 'e' && G.mode === 'aim') setSpin(G.aim.spin + 0.25);
  else if (k === 'arrowleft' && G.mode === 'aim') { e.preventDefault(); G.aim.angle = clamp(G.aim.angle - 0.0012, -0.16, 0.16); }
  else if (k === 'arrowright' && G.mode === 'aim') { e.preventDefault(); G.aim.angle = clamp(G.aim.angle + 0.0012, -0.16, 0.16); }
  else if (k === 'arrowup' && G.mode === 'aim') { e.preventDefault(); setPower(G.aim.power + 0.05); }
  else if (k === 'arrowdown' && G.mode === 'aim') { e.preventDefault(); setPower(G.aim.power - 0.05); }
  else if (k === 'v') toggleView();
  else if (k === 'm') toggleMute();
  else if (k === 'h') toggleHelp();
  else if (k === 'p' || k === 'escape') togglePause();
  else if (k === 'f') G.ffHeld = true;
});
addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = false;
  if (k === ' ') G.sweepHeld = false;
  if (k === 'f') G.ffHeld = false;
});

function toggleView() {
  G.aimView = G.aimView === 'sheet' ? 'house' : 'sheet';
  sfx.click();
}
function toggleMute() {
  sfx.setMuted(!sfx.isMuted());
  $('muteBtn').textContent = sfx.isMuted() ? '🔇' : '🔊';
}
function toggleHelp() {
  const help = $('help');
  const opening = help.classList.contains('hidden');
  help.classList.toggle('hidden', !opening);
  if (opening && G.mode !== 'menu') G.paused = true;
  else if (!opening && $('pause').classList.contains('hidden')) G.paused = false;
}
function togglePause() {
  if (G.mode === 'menu' || G.mode === 'matchOver' || G.mode === 'endScore') return;
  G.paused = !G.paused;
  $('pause').classList.toggle('hidden', !G.paused);
  syncControls();
}

// DOM wiring
function wireSeg(id, attr, apply) {
  $(id).addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    for (const b of $(id).querySelectorAll('button')) b.classList.toggle('active', b === btn);
    apply(btn.dataset[attr]);
    sfx.unlockAudio();
    sfx.click();
  });
}
wireSeg('difficultySeg', 'diff', (v) => { G.difficulty = v; });
wireSeg('endsSeg', 'ends', (v) => { G.endsTotal = Number(v); });
$('startBtn').addEventListener('click', () => { sfx.unlockAudio(); sfx.click(); newMatch(); });
$('howBtn').addEventListener('click', () => { sfx.unlockAudio(); toggleHelp(); });
$('helpBtn').addEventListener('click', () => { sfx.unlockAudio(); toggleHelp(); });
$('helpClose').addEventListener('click', toggleHelp);
$('pauseBtn').addEventListener('click', togglePause);
$('resumeBtn').addEventListener('click', togglePause);
$('restartBtn').addEventListener('click', () => { G.paused = false; newMatch(); });
$('quitBtn').addEventListener('click', showMenu);
$('resultMenuBtn').addEventListener('click', showMenu);
$('rematchBtn').addEventListener('click', () => { sfx.click(); newMatch(); });
function continueAfterEnd() {
  $('endPanel').classList.add('hidden');
  const t = totals();
  if (G.end >= G.endsTotal && t.you === t.ai) G.extraEnd = true; // tied: extra end(s)
  else G.end++;
  sfx.click();
  startEnd();
}
$('endContinue').addEventListener('click', continueAfterEnd);
$('throwBtn').addEventListener('click', () => { sfx.unlockAudio(); playerThrow(); });
$('spinLeft').addEventListener('click', () => setSpin(G.aim.spin - 0.25));
$('spinRight').addEventListener('click', () => setSpin(G.aim.spin + 0.25));
$('power').addEventListener('input', (e) => setPower(Number(e.target.value)));
$('viewBtn').addEventListener('click', toggleView);
$('muteBtn').addEventListener('click', () => { sfx.unlockAudio(); toggleMute(); });
const sweepBtn = $('sweepBtn');
sweepBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); G.sweepHeld = true; });
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) {
  sweepBtn.addEventListener(ev, () => { G.sweepHeld = false; });
}

// Power slider markers: hog, guard, draw, takeout, heavy.
{
  const marks = [
    [6.9, 'hog'], [7.3, 'guard'], [7.75, 'draw'], [9.3, 'takeout'], [11.2, 'heavy'],
  ];
  $('powerMarks').innerHTML = marks
    .map(([v, label]) => `<span style="left:${((v - 6.4) / 6.1) * 100}%">${label}</span>`)
    .join('');
}

// --------------------------------------------------------------------- camera
function mainView() {
  return { cx: G.cam.x, cy: G.cam.y, scale: G.cam.scale, ox: VW / 2, oy: VH / 2 + 26, w: VW, h: VH };
}
function cameraTarget() {
  switch (G.mode) {
    case 'menu':
      return { x: 27.4 + Math.sin(G.t * 0.13) * 2.0, y: 0, scale: 76 };
    case 'aim':
    case 'aiThink':
      return G.aimView === 'house'
        ? { x: 28.4, y: 0, scale: 104 }
        : { x: 16.1, y: 0, scale: 38 };
    case 'slide': {
      const s = G.sliding;
      if (!s) return { x: 28.6, y: 0, scale: 110 };
      const zoom = s.x > 24 ? 118 : 92;
      return { x: clamp(s.x + 2.2, 7, 28.7), y: clamp(s.y * 0.55, -1.1, 1.1), scale: zoom };
    }
    default: // settle, endScore, matchOver
      return { x: 28.7, y: 0, scale: 116 };
  }
}
function updateCamera(dt) {
  const target = cameraTarget();
  const k = SHOT ? 1 : 1 - Math.exp(-dt * 3.4);
  G.cam.x = lerp(G.cam.x, target.x, k);
  G.cam.y = lerp(G.cam.y, target.y, k);
  G.cam.scale = lerp(G.cam.scale, target.scale, k);
}

// -------------------------------------------------------------------- preview
/**
 * Dotted trajectory for the current aim: simulate on a clone, sample the
 * path, stop at the first collision (marked with a ring). On Hard the
 * preview stops at the hog line — you read the rest yourself.
 */
function aimPreview() {
  const sim = cloneStones(G.stones);
  const s = makeStone(0, SHEET.hackX, 0);
  s.thrown = true;
  s.spin = G.aim.spin;
  s.vx = Math.cos(G.aim.angle) * G.aim.power;
  s.vy = Math.sin(G.aim.angle) * G.aim.power;
  sim.push(s);
  const points = [{ x: s.x, y: s.y }];
  const events = [];
  let impact = null;
  const dt = 1 / 90;
  let guard = 0;
  while (anyMoving(sim) && guard++ < 1800) {
    stepStones(sim, dt, { events });
    const hit = events.find((e) => e.type === 'hit');
    if (hit) {
      const target = sim.find((o) => o.id === hit.b);
      impact = { x: target.x, y: target.y };
      points.push({ x: s.x, y: s.y });
      break;
    }
    const last = points[points.length - 1];
    if (Math.hypot(s.x - last.x, s.y - last.y) > 0.55) points.push({ x: s.x, y: s.y });
    if (!s.alive) break;
  }
  let shown = points;
  if (G.difficulty === 'hard') shown = points.filter((p) => p.x <= SHEET.hogX + 0.3);
  return { points: shown, impact, stop: impact ? null : { x: s.x, y: s.y }, alive: s.alive };
}

// ------------------------------------------------------------------ particles
function spray(x, y, n, spread, speed, life = 0.55) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = (0.3 + Math.random() * 0.7) * speed;
    G.particles.push({
      x, y,
      vx: Math.cos(a) * v * spread, vy: Math.sin(a) * v,
      life: life * (0.5 + Math.random() * 0.8), maxLife: life,
      r: 0.02 + Math.random() * 0.035,
    });
  }
}
function updateParticles(dt) {
  for (const p of G.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 1 - dt * 2.4;
    p.vy *= 1 - dt * 2.4;
    p.life -= dt;
  }
  G.particles = G.particles.filter((p) => p.life > 0);
}

// --------------------------------------------------------------------- update
function update(dt) {
  G.t += dt;
  updateParticles(dt);
  updateCamera(dt);
  if (G.paused || SHOT) return;

  if (G.mode === 'aiThink') {
    G.aiTimer -= dt;
    if (G.aiTimer <= 0 && G.pendingAiShot) {
      const shot = G.pendingAiShot;
      G.pendingAiShot = null;
      // Remember where the AI meant the stone to stop, so it can decide
      // whether to sweep. (Re-simulated clean, without its delivery error
      // it would be exact; with error it is just a good intention.)
      G.aiPlan = { kind: shot.kind };
      doThrow(1, shot);
      const sim = cloneStones(G.stones.filter((s) => !s.thrown));
      const ghost = makeStone(1, SHEET.hackX, 0);
      ghost.spin = shot.spin;
      ghost.vx = Math.cos(shot.angle) * shot.power;
      ghost.vy = Math.sin(shot.angle) * shot.power;
      sim.push(ghost);
      let guard = 0;
      while (anyMoving(sim) && guard++ < 3600) stepStones(sim, 1 / 120);
      G.aiPlan.stopX = ghost.x;
    }
    return;
  }

  if (G.mode === 'slide') {
    const simDt = dt * (G.ffHeld ? 3 : 1);
    // Sweeping: the player holds; the AI sweeps when its stone looks light.
    let sweeping = false;
    if (G.current === 0) sweeping = G.sweepHeld;
    else if (G.sliding && G.aiPlan) {
      G.aiSweepTimer -= dt;
      if (G.aiSweepTimer <= 0) {
        G.aiSweepTimer = 0.3;
        const s = G.sliding;
        const projected = s.x + (speedOf(s) ** 2) / 2; // v^2 / 2F, F = 1
        const light = projected < (G.aiPlan.stopX ?? SHEET.teeX) - 0.45 && s.x > 8;
        G.aiSweepOn = light && Math.random() < DIFFICULTIES[G.difficulty].sweepSkill + 0.25;
      }
      sweeping = G.aiSweepOn;
    }
    G.sweepingNow = sweeping && G.sliding && speedOf(G.sliding) > 0.4;

    const events = [];
    const steps = Math.max(1, Math.ceil(simDt / (1 / 240)));
    const h = simDt / steps;
    for (let i = 0; i < steps; i++) {
      stepStones(G.stones, h, { sweepId: G.sweepingNow ? G.sliding.id : null, events });
    }
    for (const e of events) {
      if (e.type === 'hit') {
        const b = G.stones.find((s) => s.id === e.b);
        if (b) spray(b.x, b.y, Math.min(26, 6 + e.impact * 6), 1, 1.6, 0.4);
        sfx.clack(e.impact);
      }
    }
    if (G.sliding) {
      const s = G.sliding;
      if (G.sweepingNow) spray(s.x + 0.3, s.y, 2, 0.7, 1.1, 0.45);
      const last = G.trail[G.trail.length - 1];
      if (!last || Math.hypot(s.x - last.x, s.y - last.y) > 0.12) {
        G.trail.push({ x: s.x, y: s.y, swept: !!G.sweepingNow });
        if (G.trail.length > 320) G.trail.shift();
      }
      sfx.setRumble(Math.max(...G.stones.map(speedOf), 0));
      sfx.setSweeping(!!G.sweepingNow);
      sweepBtn.classList.toggle('sweeping', !!G.sweepingNow && G.current === 0);
    }
    if (!anyMoving(G.stones)) onSlideEnd();
    return;
  }

  if (G.mode === 'settle') {
    G.settleTimer -= dt;
    if (G.settleTimer <= 0) nextTurn();
  }
}

// ------------------------------------------------------------------ rendering
function hash2(x, y) {
  let h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
}

let bgCanvas = null;
function drawBackground() {
  if (!bgCanvas) {
    bgCanvas = document.createElement('canvas');
    bgCanvas.width = VW;
    bgCanvas.height = VH;
    const b = bgCanvas.getContext('2d');
    const grad = b.createLinearGradient(0, 0, 0, VH);
    grad.addColorStop(0, '#132c49');
    grad.addColorStop(0.5, '#0d2138');
    grad.addColorStop(1, '#0a1a2e');
    b.fillStyle = grad;
    b.fillRect(0, 0, VW, VH);
    // Crowd speckle in the stands, top and bottom.
    for (let i = 0; i < 2600; i++) {
      const x = Math.random() * VW;
      const top = Math.random() < 0.5;
      const y = top ? Math.random() * 150 : VH - Math.random() * 150;
      const fade = top ? 1 - y / 170 : 1 - (VH - y) / 170;
      b.fillStyle = `rgba(${140 + Math.random() * 90},${170 + Math.random() * 60},${210 + Math.random() * 45},${0.16 * fade})`;
      b.beginPath();
      b.arc(x, y, 1.6 + Math.random() * 2.2, 0, Math.PI * 2);
      b.fill();
    }
    // Arena light glow over the sheet.
    const glow = b.createRadialGradient(VW / 2, VH / 2, 80, VW / 2, VH / 2, 760);
    glow.addColorStop(0, 'rgba(190,225,255,0.20)');
    glow.addColorStop(1, 'rgba(190,225,255,0)');
    b.fillStyle = glow;
    b.fillRect(0, 0, VW, VH);
  }
  ctx.drawImage(bgCanvas, 0, 0);
}

const BOARD_TEXT = ['BUTTON & BROOM', 'CURLING', 'SWEEP!', 'ON THE BUTTON', 'HURRY HARD!', 'EST. ON ICE'];
const BOARD_COLORS = ['#173d63', '#7a1f1a', '#14524a', '#173d63', '#5b3a8c', '#14524a'];

function drawWorld(view, preview) {
  const { scale } = view;
  ctx.save();
  ctx.beginPath();
  ctx.rect(view.clipX, view.clipY, view.w, view.h);
  ctx.clip();
  ctx.setTransform(scale, 0, 0, scale, view.ox - view.cx * scale, view.oy - view.cy * scale);

  const x0 = view.cx - view.w / 2 / scale - 1;
  const x1 = view.cx + view.w / 2 / scale + 1;

  // Advertising boards along both sides.
  for (const side of [-1, 1]) {
    const yTop = side < 0 ? -SHEET.halfWidth - 1.05 : SHEET.halfWidth + 0.22;
    for (let i = Math.floor((x0 + 2) / 6); i * 6 - 2 < x1; i++) {
      const bx = i * 6 - 2;
      ctx.fillStyle = BOARD_COLORS[((i % 6) + 6) % 6];
      ctx.fillRect(bx, yTop, 6, 0.83);
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.font = '700 0.4px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(BOARD_TEXT[((i % 6) + 6) % 6], bx + 3, yTop + 0.43);
    }
  }

  // Ice.
  const iceGrad = ctx.createLinearGradient(0, -SHEET.halfWidth - 0.2, 0, SHEET.halfWidth + 0.2);
  iceGrad.addColorStop(0, '#cfe4f4');
  iceGrad.addColorStop(0.5, '#eef7fd');
  iceGrad.addColorStop(1, '#c9e0f2');
  ctx.fillStyle = iceGrad;
  ctx.fillRect(-2.2, -SHEET.halfWidth - 0.22, 36.2, (SHEET.halfWidth + 0.22) * 2);
  // Pebbled texture.
  ctx.fillStyle = 'rgba(120,160,200,0.35)';
  const step = 0.3;
  for (let gx = Math.floor(x0 / step); gx * step < x1; gx++) {
    for (let gy = -9; gy <= 9; gy++) {
      const px = gx * step + hash2(gx, gy) * 0.18;
      const py = gy * step + hash2(gy, gx * 3) * 0.18;
      if (Math.abs(py) > SHEET.halfWidth + 0.15) continue;
      ctx.beginPath();
      ctx.arc(px, py, 0.022, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // House rings: blue, white, red, white button.
  const rings = [
    [SHEET.houseR, '#2f6fb4'], [1.22, '#f4f9fd'], [0.61, '#d63a31'], [0.16, '#f4f9fd'],
  ];
  for (const [r, color] of rings) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(SHEET.teeX, 0, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(30,60,95,0.35)';
  ctx.lineWidth = 0.02;
  for (const [r] of rings) {
    ctx.beginPath();
    ctx.arc(SHEET.teeX, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Lines.
  ctx.strokeStyle = 'rgba(40,80,125,0.55)';
  ctx.lineWidth = 0.03;
  line(SHEET.hackX - 0.6, 0, SHEET.backX + 0.6, 0); // centre line
  line(SHEET.teeX, -SHEET.halfWidth, SHEET.teeX, SHEET.halfWidth); // tee line
  line(SHEET.backX, -SHEET.halfWidth, SHEET.backX, SHEET.halfWidth); // back line
  ctx.strokeStyle = 'rgba(40,80,125,0.8)';
  line(-2.2, -SHEET.halfWidth, 34, -SHEET.halfWidth);
  line(-2.2, SHEET.halfWidth, 34, SHEET.halfWidth);
  // Hog line: the thick red band.
  ctx.fillStyle = 'rgba(214,58,49,0.85)';
  ctx.fillRect(SHEET.hogX - 0.07, -SHEET.halfWidth, 0.14, SHEET.halfWidth * 2);
  // Hack footholds.
  ctx.fillStyle = '#33506e';
  for (const hy of [-0.2, 0.2]) ctx.fillRect(-0.55, hy - 0.07, 0.5, 0.14);

  // Swept sheen trail behind the sliding stone.
  if (G.trail.length > 1) {
    ctx.lineCap = 'round';
    for (let i = 1; i < G.trail.length; i++) {
      const a = G.trail[i - 1], b = G.trail[i];
      ctx.strokeStyle = b.swept ? 'rgba(255,255,255,0.34)' : 'rgba(160,195,230,0.22)';
      ctx.lineWidth = b.swept ? 0.3 : 0.17;
      line(a.x, a.y, b.x, b.y);
    }
  }

  // Trajectory preview.
  if (preview && G.mode === 'aim') drawPreview(view, preview);

  // Stones: shadows, then bodies.
  const alive = G.stones.filter((s) => s.alive);
  for (const s of alive) {
    ctx.fillStyle = 'rgba(25,50,85,0.32)';
    ctx.beginPath();
    ctx.ellipse(s.x + 0.06, s.y + 0.09, SHEET.stoneR * 1.04, SHEET.stoneR * 0.94, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const shotStone = closestInHouse();
  for (const s of alive) drawStone(s, shotStone);

  // The stone about to be thrown sits at the hack during aim / AI think.
  if (G.mode === 'aim' || G.mode === 'aiThink') {
    const team = G.mode === 'aim' ? 0 : 1;
    const ghost = { id: -1, team, x: SHEET.hackX, y: 0, rot: G.mode === 'aim' ? G.aim.spin * 0.7 : 0.4 };
    ctx.fillStyle = 'rgba(25,50,85,0.32)';
    ctx.beginPath();
    ctx.ellipse(0.06, 0.09, SHEET.stoneR * 1.04, SHEET.stoneR * 0.94, 0, 0, Math.PI * 2);
    ctx.fill();
    drawStone(ghost, null);
    if (G.mode === 'aiThink') {
      ctx.fillStyle = 'rgba(20,45,75,0.85)';
      ctx.font = '700 0.34px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      const dots = '.'.repeat(1 + Math.floor(G.t * 2.4) % 3);
      ctx.fillText(`thinking${dots}`, 0.4, -0.62);
    }
  }

  // Broom while sweeping.
  if (G.sweepingNow && G.sliding) drawBroom(G.sliding);

  // Ice spray particles.
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  for (const p of G.particles) {
    ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1) * 0.9;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

function line(x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function closestInHouse() {
  let best = null, bd = Infinity;
  for (const s of G.stones) {
    if (!s.alive) continue;
    const d = Math.hypot(s.x - SHEET.teeX, s.y);
    if (d - SHEET.stoneR <= SHEET.houseR && d < bd) { bd = d; best = s; }
  }
  return best;
}

function drawPreview(view, preview) {
  const r = 4.4 / view.scale;
  const n = preview.points.length;
  preview.points.forEach((p, i) => {
    const fade = 0.45 + 0.55 * (i / Math.max(1, n - 1));
    ctx.fillStyle = `rgba(23,74,128,${0.92 * fade})`;
    ctx.strokeStyle = `rgba(255,255,255,${0.95 * fade})`;
    ctx.lineWidth = 1.6 / view.scale;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
  if (preview.impact) {
    ctx.strokeStyle = '#f5a623';
    ctx.lineWidth = 3 / view.scale;
    ctx.beginPath();
    ctx.arc(preview.impact.x, preview.impact.y, SHEET.stoneR + 0.1, 0, Math.PI * 2);
    ctx.stroke();
  } else if (preview.stop && preview.alive) {
    const hogged = preview.stop.x - SHEET.stoneR < SHEET.hogX;
    const inHouse = Math.hypot(preview.stop.x - SHEET.teeX, preview.stop.y) - SHEET.stoneR <= SHEET.houseR;
    ctx.strokeStyle = hogged ? '#e67e22' : inHouse ? '#27ae60' : 'rgba(40,80,125,0.8)';
    ctx.lineWidth = 2.6 / view.scale;
    ctx.setLineDash([0.12, 0.09]);
    ctx.beginPath();
    ctx.arc(preview.stop.x, preview.stop.y, SHEET.stoneR + 0.05, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

function drawStone(s, shotStone) {
  const r = SHEET.stoneR;
  const team = TEAM[s.team];
  ctx.save();
  ctx.translate(s.x, s.y);
  // Granite body.
  const grad = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.15, 0, 0, r);
  grad.addColorStop(0, '#f7fafc');
  grad.addColorStop(0.55, '#c3cedb');
  grad.addColorStop(1, '#8494a8');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  // Speckle, seeded per stone so it does not swim.
  ctx.fillStyle = 'rgba(70,90,115,0.5)';
  for (let i = 0; i < 16; i++) {
    const a = hash2(s.id * 7 + i, i * 3) * Math.PI * 2;
    const d = Math.sqrt(hash2(i, s.id * 5 + i)) * r * 0.85;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * d, Math.sin(a) * d, 0.016, 0, Math.PI * 2);
    ctx.fill();
  }
  // Team ring + top dish.
  ctx.strokeStyle = team.color;
  ctx.lineWidth = 0.038;
  ctx.beginPath();
  ctx.arc(0, 0, r - 0.02, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#dde6ef';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,90,115,0.45)';
  ctx.lineWidth = 0.016;
  ctx.stroke();
  // Handle: post + grip, rotated by the stone's spin.
  ctx.rotate(s.rot || 0);
  ctx.fillStyle = team.dark;
  roundRect(-0.15, -0.055, 0.3, 0.11, 0.05);
  ctx.fill();
  ctx.fillStyle = team.color;
  roundRect(-0.15, -0.055, 0.3, 0.075, 0.04);
  ctx.fill();
  ctx.fillStyle = team.light;
  roundRect(-0.13, -0.05, 0.26, 0.028, 0.014);
  ctx.fill();
  ctx.restore();

  // Counting stones glow gold when an end is being scored.
  if (G.countingIds.has(s.id) && (G.mode === 'endScore' || G.mode === 'settle' || G.mode === 'matchOver')) {
    const pulse = 0.5 + 0.5 * Math.sin(G.t * 5);
    ctx.strokeStyle = `rgba(245,190,40,${0.55 + 0.4 * pulse})`;
    ctx.lineWidth = 0.045;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r + 0.1 + pulse * 0.03, 0, Math.PI * 2);
    ctx.stroke();
  } else if (shotStone && s.id === shotStone.id && G.mode !== 'slide' && G.mode !== 'menu') {
    // Shot stone marker: a small gold star above it.
    ctx.fillStyle = '#f5be28';
    ctx.font = '0.3px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('★', s.x, s.y - r - 0.12);
  }
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBroom(s) {
  const sp = speedOf(s) || 1;
  const ux = s.vx / sp, uy = s.vy / sp;
  const wiggle = Math.sin(G.t * 26) * 0.14;
  const bx = s.x + ux * 0.46 - uy * wiggle;
  const by = s.y + uy * 0.46 + ux * wiggle;
  ctx.save();
  ctx.translate(bx, by);
  ctx.rotate(Math.atan2(uy, ux));
  // Handle first (under the head), angled back toward the sweeper.
  ctx.strokeStyle = '#a67c44';
  ctx.lineWidth = 0.05;
  ctx.lineCap = 'round';
  line(-0.02, 0, -0.95, -0.62);
  ctx.strokeStyle = 'rgba(120,85,45,0.9)';
  ctx.lineWidth = 0.022;
  line(-0.02, 0.015, -0.95, -0.605);
  // Brush head across the path: dark pad, green bristle stripes.
  ctx.fillStyle = '#14532d';
  roundRect(-0.09, -0.3, 0.18, 0.6, 0.06);
  ctx.fill();
  ctx.fillStyle = '#22c55e';
  for (let i = 0; i < 5; i++) {
    roundRect(0.015, -0.26 + i * 0.115, 0.06, 0.07, 0.02);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  roundRect(-0.085, -0.3, 0.035, 0.6, 0.015);
  ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------------ HUD
function pill(x, y, w, h, fill) {
  ctx.fillStyle = fill;
  roundRect(x, y, w, h, h / 2);
  ctx.fill();
}

function drawHUD(preview) {
  if (G.mode === 'menu') return;
  const t = totals();
  // Scoreboard bar.
  ctx.fillStyle = 'rgba(8,22,40,0.86)';
  roundRect(14, 12, VW - 28, 60, 14);
  ctx.fill();
  ctx.strokeStyle = 'rgba(140,190,240,0.4)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#8fb6d9';
  ctx.font = '600 13px "Segoe UI", sans-serif';
  ctx.fillText(G.extraEnd ? 'EXTRA END' : `END ${Math.min(G.end, G.endsTotal)} / ${G.endsTotal}`, 34, 32);
  ctx.fillStyle = '#eaf2fa';
  ctx.font = '600 15px "Segoe UI", sans-serif';
  ctx.fillText(G.hammer === 0 ? '🔨 your hammer' : '🔨 computer hammer', 34, 56);

  // Centre score.
  ctx.textAlign = 'center';
  ctx.font = '800 34px "Segoe UI", sans-serif';
  ctx.fillStyle = TEAM[0].light;
  ctx.fillText(`YOU ${t.you}`, VW / 2 - 128, 44);
  ctx.fillStyle = '#8fb6d9';
  ctx.font = '700 24px "Segoe UI", sans-serif';
  ctx.fillText('—', VW / 2, 44);
  ctx.fillStyle = TEAM[1].light;
  ctx.font = '800 34px "Segoe UI", sans-serif';
  ctx.fillText(`${t.ai} COMPUTER`, VW / 2 + 158, 44);

  // Per-end mini scores + stones left, right side.
  ctx.textAlign = 'right';
  ctx.font = '600 14px "Segoe UI", sans-serif';
  ctx.fillStyle = '#c6dcf2';
  const endLine = G.scores.map((s) => `${s.you}:${s.ai}`).join('  ');
  ctx.fillText(endLine || 'first end', VW - 34, 32);
  // Stones-left pips.
  let px = VW - 34;
  for (let team = 1; team >= 0; team--) {
    const left = STONES_PER_END - G.thrown[team];
    for (let i = 0; i < STONES_PER_END; i++) {
      ctx.fillStyle = i < left ? TEAM[team].color : 'rgba(255,255,255,0.18)';
      ctx.beginPath();
      ctx.arc(px - i * 20, 56, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    px -= STONES_PER_END * 20 + 16;
  }

  // Turn pill.
  const turnText =
    G.mode === 'aim' ? 'Your stone — aim, set weight & curl, throw' :
    G.mode === 'aiThink' ? 'Computer is reading the ice…' :
    G.mode === 'slide' ? (G.current === 0 ? 'Hold to sweep! 🧹' : "Computer's stone…") :
    null;
  if (turnText) {
    ctx.font = '700 17px "Segoe UI", sans-serif';
    const w = ctx.measureText(turnText).width + 44;
    pill(VW / 2 - w / 2, 84, w, 34, 'rgba(8,22,40,0.78)');
    ctx.fillStyle = '#eaf2fa';
    ctx.textAlign = 'center';
    ctx.fillText(turnText, VW / 2, 102);
  }

  // Aim feedback chip, bottom left.
  if (G.mode === 'aim' && preview) {
    let msg;
    if (preview.impact) msg = 'Preview: hits a stone 💥';
    else if (!preview.alive) msg = 'Preview: out of play';
    else if (preview.stop.x - SHEET.stoneR < SHEET.hogX) msg = 'Preview: hogged — too light!';
    else if (Math.hypot(preview.stop.x - SHEET.teeX, preview.stop.y) - SHEET.stoneR <= SHEET.houseR) {
      msg = 'Preview: stops in the house';
    } else if (preview.stop.x < SHEET.teeX - SHEET.houseR) msg = 'Preview: stops short (guard?)';
    else msg = 'Preview: through the house';
    if (G.difficulty === 'hard') msg += ' · short preview on Hard';
    ctx.font = '600 15px "Segoe UI", sans-serif';
    const w = ctx.measureText(msg).width + 36;
    pill(18, VH - 52, w, 34, 'rgba(8,22,40,0.78)');
    ctx.fillStyle = '#c6dcf2';
    ctx.textAlign = 'left';
    ctx.fillText(msg, 36, VH - 34);
  }
}

function drawBannerToast() {
  if (G.banner && G.t < G.banner.until) {
    const remain = G.banner.until - G.t;
    const alpha = clamp(Math.min(remain / 0.5, (G.t - (G.banner.start ?? 0)) / 0.3), 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '800 52px Georgia, serif';
    const bw = Math.max(ctx.measureText(G.banner.title).width, 340) + 90;
    pill(VW / 2 - bw / 2, 140, bw, G.banner.sub ? 108 : 76, 'rgba(8,22,40,0.72)');
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(0,20,40,0.8)';
    ctx.shadowBlur = 18;
    ctx.fillText(G.banner.title, VW / 2, 196);
    if (G.banner.sub) {
      ctx.font = '600 21px "Segoe UI", sans-serif';
      ctx.fillStyle = '#c6dcf2';
      ctx.fillText(G.banner.sub, VW / 2, 232);
    }
    ctx.restore();
  }
  if (G.toast && G.t < G.toast.until) {
    const alpha = clamp((G.toast.until - G.t) / 0.4, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = '700 20px "Segoe UI", sans-serif';
    const w = ctx.measureText(G.toast.text).width + 48;
    pill(VW / 2 - w / 2, VH - 104, w, 42, 'rgba(8,22,40,0.88)');
    ctx.fillStyle = '#ffe082';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(G.toast.text, VW / 2, VH - 82);
    ctx.restore();
  }
}

function draw() {
  drawBackground();
  const preview = G.mode === 'aim' ? aimPreview() : null;
  const view = { ...mainView(), clipX: 0, clipY: 0 };
  drawWorld(view, preview);

  // House picture-in-picture while aiming from the sheet view.
  if ((G.mode === 'aim' || G.mode === 'aiThink') && G.aimView === 'sheet') {
    const w = 268, h = 268, x = VW - w - 18, y = 132;
    ctx.save();
    ctx.fillStyle = 'rgba(8,22,40,0.9)';
    roundRect(x - 5, y - 5, w + 10, h + 10, 14);
    ctx.fill();
    ctx.strokeStyle = 'rgba(140,190,240,0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
    drawWorld(
      { cx: SHEET.teeX - 0.4, cy: 0, scale: 58, ox: x + w / 2, oy: y + h / 2, w, h, clipX: x, clipY: y },
      preview,
    );
    ctx.fillStyle = '#8fb6d9';
    ctx.font = '700 12px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('HOUSE', x + 10, y + 20);
  }

  drawHUD(preview);
  if (G.mode === 'menu') drawMenuTitle();
  drawBannerToast();
}

/** The menu title lives on the canvas, above the DOM panel. */
function drawMenuTitle() {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowColor = 'rgba(0,20,40,0.85)';
  ctx.shadowBlur = 22;
  ctx.font = '800 76px Georgia, serif';
  const title = 'Button & Broom';
  const w = ctx.measureText(title).width;
  ctx.fillStyle = '#ffffff';
  ctx.fillText('Button ', VW / 2 - w / 2 + ctx.measureText('Button ').width / 2, 104);
  ctx.fillStyle = '#ffd23f';
  const ampX = VW / 2 - w / 2 + ctx.measureText('Button ').width + ctx.measureText('&').width / 2;
  ctx.fillText('&', ampX, 104);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(' Broom', ampX + ctx.measureText('&').width / 2 + ctx.measureText(' Broom').width / 2, 104);
  ctx.shadowBlur = 12;
  ctx.font = '600 21px "Segoe UI", sans-serif';
  ctx.fillStyle = '#c6dcf2';
  ctx.fillText('A curling match against the computer skip', VW / 2, 140);
  ctx.restore();
}

// ---------------------------------------------------------- staging & boot
function place(team, x, y, rot = 0) {
  const s = makeStone(team, x, y);
  s.rot = rot;
  G.stones.push(s);
  return s;
}
function stageMenuStones() {
  G.stones = [];
  place(0, 29.75, 0.3, 0.6);
  place(1, 30.55, -0.75, -0.4);
  place(0, 26.5, 0.35, 1.2);
  place(1, 29.1, 1.05, 0.2);
  place(0, 31.05, 0.95, -0.9);
  place(1, 28.6, -1.15, 0.8);
  G.countingIds = new Set();
}

function stageShot(name) {
  hideAllOverlays();
  if (name === 'cover') {
    showMenu();
    G.t = 3;
  } else if (name === 'aim') {
    G.end = 2;
    G.scores = [{ you: 1, ai: 0 }];
    G.hammer = 1;
    G.thrown = { 0: 2, 1: 2 };
    G.current = 0;
    G.stones = [];
    place(1, 30.15, -0.35, 0.5); // computer shot stone
    place(0, 29.5, 0.8, -0.7);
    place(1, 26.7, -0.1, 1.1); // centre guard
    place(0, 30.95, 0.95, 0.1);
    G.aim = { angle: 0.026, power: 7.75, spin: -0.75 }; // draw bending around the guard
    G.mode = 'aim';
    G.banner = null;
    syncControls();
  } else if (name === 'slide') {
    G.end = 3;
    G.scores = [{ you: 2, ai: 1 }, { you: 0, ai: 1 }];
    G.hammer = 0;
    G.thrown = { 0: 2, 1: 3 };
    G.current = 0;
    G.stones = [];
    place(1, 30.1, -0.3, 0.4);
    place(0, 29.45, 0.85, -0.6);
    place(1, 26.8, 0.55, 0.9);
    const s = place(0, 20.6, 0.62, -0.8);
    s.thrown = true;
    s.spin = -0.5;
    s.vx = 5.4;
    s.vy = -0.14;
    G.sliding = s;
    G.sweepingNow = true;
    G.trail = [];
    for (let i = 0; i < 60; i++) {
      G.trail.push({ x: 20.6 - i * 0.14, y: 0.62 + i * 0.005, swept: i < 28 });
    }
    G.trail.reverse();
    spray(21.1, 0.55, 40, 0.8, 1.2, 1.4);
    G.mode = 'slide';
    G.banner = null;
    syncControls();
  } else if (name === 'score') {
    G.end = 2;
    G.scores = [{ you: 1, ai: 1 }, { you: 2, ai: 0 }];
    G.hammer = 1;
    G.thrown = { 0: 4, 1: 4 };
    G.stones = [];
    const a = place(0, 29.85, 0.22, 0.6);
    const b = place(0, 30.5, -0.6, -0.5);
    place(1, 31.2, 0.8, 0.3);
    place(1, 26.8, 0.45, 1.0);
    place(0, 28.85, -1.15, -1.1);
    G.countingIds = new Set([a.id, b.id]);
    G.banner = { title: 'You score 2!', sub: 'You 3 — 1 Computer', start: -1, until: 1e9 };
    G.mode = 'endScore';
    $('endTitle').textContent = 'End 2 of 4';
    $('endText').textContent = 'You score 2! The hammer passes to the computer.';
    $('endScore').textContent = 'You 3 — 1 Computer';
    $('endContinue').textContent = 'Next end';
    $('endPanel').classList.remove('hidden');
    syncControls();
  }
  updateCamera(1);
}

// Small handle for headless checks and curious consoles.
window.__curling = { state: G, newMatch, playerThrow, continueAfterEnd, showMenu };

if (SHOT) stageShot(SHOT);
else showMenu();
syncControls();

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (SHOT === 'slide' && G.sliding) spray(G.sliding.x + 0.35, G.sliding.y, 2, 0.7, 1.0, 0.8);
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

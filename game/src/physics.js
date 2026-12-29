// physics.js — curling sheet geometry, stone physics and end scoring.
// Pure module: no DOM, no rendering. The game, the AI shot search and the
// headless sanity tests all run this exact code, so what the trajectory
// preview shows is what the stone does.
//
// World coordinates, in metres-ish units: x runs down the sheet from the
// hack (x = 0) toward the house, y runs across the sheet (0 = centre line,
// positive toward the bottom of the screen). The sheet is a little shorter
// than a real one (30 m hack-to-tee instead of ~35 m) so a draw shot takes
// about eight seconds instead of twenty-five; the house, hog line and stone
// keep their real proportions relative to each other.

export const SHEET = {
  hackX: 0,
  hogX: 23.6, // far hog line: a thrown stone must fully cross it
  teeX: 30, // centre of the house (the button)
  backX: 31.83, // back line, tangent to the back of the house
  houseR: 1.83, // 12-foot ring radius
  halfWidth: 2.375, // side lines at y = +/- halfWidth
  stoneR: 0.22, // a touch fat vs. real granite, reads better on screen
};

export const FRICTION = 1.0; // ice deceleration, units/s^2
export const SWEEP_FRICTION = 0.87; // sweeping multiplies friction by this
export const SWEEP_CURL = 0.5; // ... and halves the curl: swept stones run straighter
export const RESTITUTION = 0.92; // stone-on-stone bounciness
const CURL_K = 0.26; // lateral accel = spin * CURL_K / (0.35 + speed); a full-spin draw bends ~0.85
const STOP_SPEED = 0.02;

let nextId = 1;

export function makeStone(team, x, y) {
  return {
    id: nextId++,
    team, // 0 = player (red), 1 = AI (yellow)
    x, y,
    vx: 0, vy: 0,
    spin: 0, // -1..1; positive = clockwise from above = curls toward +y
    rot: 0, // visual handle rotation, radians
    alive: true, // false once out of play
    touched: false, // has this thrown stone hit another stone yet?
    thrown: false, // is this the stone currently being delivered?
  };
}

export function cloneStones(stones) {
  return stones.map((s) => ({ ...s }));
}

export function speedOf(s) {
  return Math.hypot(s.vx, s.vy);
}

export function anyMoving(stones) {
  return stones.some((s) => s.alive && speedOf(s) > STOP_SPEED);
}

/**
 * Advance every stone by dt seconds.
 * opts.sweepId: id of the stone being swept right now (or null).
 * opts.events: optional array; collision / out-of-play events are pushed as
 *   {type:'hit', a, b, impact} and {type:'out', stone, reason}.
 * Returns nothing; stones are mutated in place.
 */
export function stepStones(stones, dt, opts = {}) {
  const sweepId = opts.sweepId ?? null;
  const events = opts.events ?? null;

  for (const s of stones) {
    if (!s.alive) continue;
    const sp = speedOf(s);
    if (sp <= STOP_SPEED) {
      s.vx = 0; s.vy = 0;
      continue;
    }
    const swept = s.id === sweepId;
    const fric = FRICTION * (swept ? SWEEP_FRICTION : 1);
    // Curl: lateral acceleration perpendicular to travel. It grows as the
    // stone slows (the denominator), which is why real stones bend most at
    // the end of their run. Sweeping straightens the path.
    const curl = (s.spin * CURL_K * (swept ? SWEEP_CURL : 1)) / (0.35 + sp);
    const px = -s.vy / sp, py = s.vx / sp; // left-hand perpendicular... 
    // (px,py) points to the right of travel in screen coords (y down):
    // travelling +x gives (0, +1), i.e. toward the bottom of the screen,
    // which is where a clockwise-spinning stone curls. Good.
    s.vx += px * curl * dt;
    s.vy += py * curl * dt;
    // Ice friction opposes travel.
    const sp2 = speedOf(s);
    const drop = Math.min(sp2, fric * dt);
    s.vx -= (s.vx / sp2) * drop;
    s.vy -= (s.vy / sp2) * drop;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.rot += s.spin * dt * 1.6;
  }

  // Stone-stone collisions: equal masses, impulse along the line of centres.
  const r2 = (SHEET.stoneR * 2) ** 2;
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (!b.alive) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= r2 || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      // Separate the overlap so stones never interpenetrate.
      const push = (SHEET.stoneR * 2 - d) / 2;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const rel = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (rel <= 0) continue; // already moving apart
      const impulse = ((1 + RESTITUTION) / 2) * rel;
      a.vx -= impulse * nx; a.vy -= impulse * ny;
      b.vx += impulse * nx; b.vy += impulse * ny;
      // A glancing hit hands a little spin to the struck stone.
      const tangent = (a.vx - b.vx) * -ny + (a.vy - b.vy) * nx;
      b.spin = clamp(b.spin + tangent * 0.06, -1, 1);
      a.touched = true;
      b.touched = true;
      if (events) events.push({ type: 'hit', a: a.id, b: b.id, impact: rel });
    }
  }

  // Out of play: side lines and the back line remove a stone the moment it
  // is fully across. The hog line is judged when the shot comes to rest
  // (see settleShot), because a stone may still be travelling.
  for (const s of stones) {
    if (!s.alive) continue;
    if (Math.abs(s.y) - SHEET.stoneR > SHEET.halfWidth) {
      s.alive = false; s.vx = 0; s.vy = 0;
      if (events) events.push({ type: 'out', stone: s.id, reason: 'side' });
    } else if (s.x - SHEET.stoneR > SHEET.backX) {
      s.alive = false; s.vx = 0; s.vy = 0;
      if (events) events.push({ type: 'out', stone: s.id, reason: 'back' });
    }
  }
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Judge the delivered stone once everything has stopped: if it never fully
 * crossed the hog line and never touched another stone, it is hogged and
 * removed. Returns 'hogged' | 'ok' | null (no thrown stone).
 */
export function settleShot(stones, events = null) {
  const s = stones.find((st) => st.thrown);
  if (!s) return null;
  s.thrown = false;
  if (s.alive && !s.touched && s.x - SHEET.stoneR < SHEET.hogX) {
    s.alive = false;
    if (events) events.push({ type: 'out', stone: s.id, reason: 'hog' });
    return 'hogged';
  }
  return 'ok';
}

/**
 * Simulate a whole shot on a clone of `stones`: add a fresh stone for
 * `team` at the hack, launch it with {angle, power, spin} (angle in radians
 * from the +x axis, power = release speed), and step until everything
 * rests. opts.sweep: 'never' | 'always' | function(stone, t) -> bool.
 * Returns { stones, events, path } where path samples the thrown stone.
 */
export function simulateShot(stones, team, shot, opts = {}) {
  const sim = cloneStones(stones);
  const s = makeStone(team, SHEET.hackX, 0);
  s.thrown = true;
  s.spin = shot.spin;
  s.vx = Math.cos(shot.angle) * shot.power;
  s.vy = Math.sin(shot.angle) * shot.power;
  sim.push(s);
  const events = [];
  const path = [{ x: s.x, y: s.y }];
  const dt = 1 / 120;
  let t = 0;
  while (anyMoving(sim) && t < 30) {
    let sweepId = null;
    if (opts.sweep === 'always') sweepId = s.id;
    else if (typeof opts.sweep === 'function' && opts.sweep(s, t)) sweepId = s.id;
    stepStones(sim, dt, { sweepId, events });
    t += dt;
    if (path.length === 0 || Math.hypot(s.x - path[path.length - 1].x, s.y - path[path.length - 1].y) > 0.35) {
      path.push({ x: s.x, y: s.y });
    }
  }
  settleShot(sim, events);
  return { stones: sim, events, path, thrown: s };
}

/** Release speed that stops a stone after travelling `dist` (no curl/sweep). */
export function powerForDistance(dist) {
  return Math.sqrt(2 * FRICTION * Math.max(0, dist));
}

/**
 * How far sideways a stone with this spin and release speed bends over its
 * whole run (no collisions, no sweeping). Used to aim off for the curl.
 */
export function curlBend(spin, power) {
  if (spin === 0) return 0;
  const sim = [makeStone(0, 0, 0)];
  const s = sim[0];
  s.spin = spin;
  s.vx = power;
  const dt = 1 / 120;
  let guard = 0;
  while (anyMoving(sim) && guard++ < 3600) stepStones(sim, dt);
  return s.y;
}

/**
 * Score a finished end. Only stones touching the house can count; the team
 * with the closest stone scores one for each of its stones that is closer
 * than the opponent's best. Returns { team: 0|1|null, points, counting: [ids],
 * ranked: [{id, team, dist}] } — team null means a blank end.
 */
export function scoreEnd(stones) {
  const ranked = stones
    .filter((s) => s.alive)
    .map((s) => ({ id: s.id, team: s.team, dist: Math.hypot(s.x - SHEET.teeX, s.y) }))
    .filter((r) => r.dist - SHEET.stoneR <= SHEET.houseR)
    .sort((a, b) => a.dist - b.dist);
  if (ranked.length === 0) return { team: null, points: 0, counting: [], ranked };
  const winner = ranked[0].team;
  const counting = [];
  for (const r of ranked) {
    if (r.team !== winner) break;
    counting.push(r.id);
  }
  return { team: winner, points: counting.length, counting, ranked };
}

/** Stones of `team` still in play, closest to the button first. */
export function stonesByCloseness(stones, team) {
  return stones
    .filter((s) => s.alive && (team === undefined || s.team === team))
    .sort((a, b) => Math.hypot(a.x - SHEET.teeX, a.y) - Math.hypot(b.x - SHEET.teeX, b.y));
}

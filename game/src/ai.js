// ai.js — the computer skip. It does not use scripted shot tables: it
// generates candidate shots (draws, guards, takeouts, freezes), plays each
// one out on a clone of the sheet with the real physics, scores the
// resulting position, and throws the best. Difficulty is execution error:
// a club curler and a world champion see the same shot, they just don't
// deliver it with the same hands.

import { SHEET, simulateShot, scoreEnd, powerForDistance, curlBend } from './physics.js';

export const DIFFICULTIES = {
  easy: { label: 'Easy', angleErr: 0.011, powerErr: 0.045, spinErr: 0.25, topK: 6, sweepSkill: 0.35 },
  normal: { label: 'Normal', angleErr: 0.0055, powerErr: 0.022, spinErr: 0.12, topK: 3, sweepSkill: 0.65 },
  hard: { label: 'Hard', angleErr: 0.0022, powerErr: 0.009, spinErr: 0.05, topK: 1, sweepSkill: 0.9 },
};

/**
 * Value of a position for `team`, roughly in points. Counting stones are
 * worth most; a stone buried behind a guard is worth more than an exposed
 * one; guards only matter if they protect something.
 */
export function evaluate(stones, team) {
  const foe = 1 - team;
  const score = scoreEnd(stones);
  let v = 0;
  if (score.team === team) v += score.points * 2.2;
  else if (score.team === foe) v -= score.points * 2.2;

  const dist = (s) => Math.hypot(s.x - SHEET.teeX, s.y);
  for (const s of stones) {
    if (!s.alive) continue;
    const d = dist(s);
    const mine = s.team === team;
    const sign = mine ? 1 : -1;
    if (d - SHEET.stoneR <= SHEET.houseR) {
      // In the house: closer is better, and being shot stone is a bonus
      // the score term above already partly counts.
      v += sign * (1.1 - d / (SHEET.houseR + SHEET.stoneR)) * 0.9;
      if (isGuarded(stones, s)) v += sign * 0.45;
    } else if (s.x > SHEET.hogX && s.x < SHEET.teeX - SHEET.houseR && Math.abs(s.y) < 1.35) {
      // A guard: useful only if it sits in front of a friendly house stone,
      // or (for the team without hammer) as a future scoring threat.
      const protects = stones.some(
        (o) => o.alive && o.team === s.team && o.id !== s.id &&
          dist(o) - SHEET.stoneR <= SHEET.houseR && Math.abs(o.y - s.y) < 0.55,
      );
      v += sign * (protects ? 0.35 : 0.08);
    }
  }
  return v;
}

/** Is there a friendly stone roughly on the line from the hack to `s`? */
function isGuarded(stones, s) {
  return stones.some((o) => {
    if (!o.alive || o.id === s.id || o.team !== s.team) return false;
    if (o.x >= s.x - 0.3 || o.x < SHEET.hogX) return false;
    // Lateral offset of o from the hack->s line at o's x.
    const t = o.x / s.x;
    return Math.abs(o.y - s.y * t) < 0.42;
  });
}

/**
 * Build a shot that stops near (tx, ty) with the given spin: aim off by the
 * expected curl bend, release at draw weight for the distance.
 */
function drawShot(tx, ty, spin, extraPower = 0) {
  const dist = Math.hypot(tx, ty);
  const power = powerForDistance(dist) + extraPower;
  const bend = curlBend(spin, power);
  const aimY = ty - bend;
  return { angle: Math.atan2(aimY, tx), power, spin };
}

/** Candidate shots for `team` given the stones in play and match context. */
export function candidateShots(stones, team, ctx) {
  const foe = 1 - team;
  const shots = [];
  const add = (shot, kind) => shots.push({ ...shot, kind });
  const spins = [0.7, -0.7, 0.35, -0.35];

  // Draws to spots around the button, biased to the side away from trouble.
  const drawTargets = [
    [SHEET.teeX, 0], [SHEET.teeX - 0.55, 0], [SHEET.teeX + 0.55, 0],
    [SHEET.teeX - 0.3, 0.65], [SHEET.teeX - 0.3, -0.65],
    [SHEET.teeX + 0.3, 0.85], [SHEET.teeX + 0.3, -0.85],
    [SHEET.teeX - 1.05, 0.35], [SHEET.teeX - 1.05, -0.35],
    [SHEET.teeX, 1.25], [SHEET.teeX, -1.25],
  ];
  for (const [tx, ty] of drawTargets) {
    for (const spin of spins) add(drawShot(tx, ty, spin), 'draw');
  }

  // Guards: centre and corner, a few depths.
  for (const gx of [SHEET.teeX - 3.4, SHEET.teeX - 2.6, SHEET.teeX - 4.4]) {
    for (const gy of [0, 0.85, -0.85]) {
      for (const spin of [0.5, -0.5]) add(drawShot(gx, gy, spin), 'guard');
    }
  }

  const foeStones = stones.filter((s) => s.alive && s.team === foe);
  const myStones = stones.filter((s) => s.alive && s.team === team);

  // Takeouts and hit-and-rolls on every opposing stone that matters, plus
  // raises on friendly stones sitting in front of the house.
  for (const target of foeStones) {
    if (target.x < SHEET.hogX) continue;
    for (const weight of [1.9, 2.7, 3.8]) {
      // Arrive at the target still carrying `weight` speed.
      const power = Math.sqrt(powerForDistance(target.x) ** 2 + weight * weight);
      for (const off of [0, 0.16, -0.16]) {
        const spin = off === 0 ? 0.3 : Math.sign(off) * 0.3;
        const bend = curlBend(spin, power) * (target.x / SHEET.teeX);
        add({ angle: Math.atan2(target.y + off - bend, target.x), power, spin }, 'takeout');
      }
    }
    // Freeze: draw right up against the front of their stone.
    if (Math.hypot(target.x - SHEET.teeX, target.y) < SHEET.houseR + 0.6) {
      for (const spin of spins) add(drawShot(target.x - 0.48, target.y, spin), 'freeze');
    }
  }
  for (const target of myStones) {
    if (target.x < SHEET.hogX || target.x > SHEET.teeX - 0.4) continue;
    const power = Math.sqrt(powerForDistance(target.x) ** 2 + 1.6 * 1.6);
    add({ angle: Math.atan2(target.y, target.x), power, spin: 0.2 }, 'raise');
  }

  // With the last stone of the end and already counting, a blank can be
  // worth more than a risky draw: offer a deliberate through-the-house shot
  // and let the evaluation (plus hammer context) decide.
  if (ctx.lastStone && ctx.hasHammer) {
    add({ angle: 0.02, power: powerForDistance(SHEET.backX + 2.5), spin: 0.4 }, 'blank');
  }
  return shots;
}

/**
 * Choose and "deliver" a shot. ctx: { lastStone, hasHammer, scoreDiff }
 * (scoreDiff = AI total minus player total). Returns
 * { angle, power, spin, kind, value } with difficulty error applied.
 */
export function chooseShot(stones, team, difficulty, ctx, rng = Math.random) {
  const diff = DIFFICULTIES[difficulty] ?? DIFFICULTIES.normal;
  const scored = candidateShots(stones, team, ctx).map((shot) => {
    const result = simulateShot(stones, team, shot);
    let value = evaluate(result.stones, team);
    // Context tweaks the raw position value cannot see.
    const endScore = scoreEnd(result.stones);
    if (ctx.lastStone) {
      // This is the final stone: the position value IS the end result.
      if (endScore.team === team) value += endScore.points * 1.4;
      else if (endScore.team === 1 - team) value -= endScore.points * 1.4;
      else if (ctx.hasHammer) value += 0.55; // blank keeps the hammer
    }
    if (shot.kind === 'blank') value -= 0.25; // prefer playing a real shot
    return { shot, value };
  });
  scored.sort((a, b) => b.value - a.value);
  const pool = scored.slice(0, Math.max(1, diff.topK));
  const pick = pool[Math.floor(rng() * pool.length)] ?? scored[0];

  const gauss = () => (rng() + rng() + rng() - 1.5) / 1.5; // ~N(0, 0.4)
  return {
    angle: pick.shot.angle + gauss() * diff.angleErr * 2.2,
    power: pick.shot.power * (1 + gauss() * diff.powerErr * 2.2),
    spin: Math.max(-1, Math.min(1, pick.shot.spin + gauss() * diff.spinErr)),
    kind: pick.shot.kind,
    value: pick.value,
  };
}

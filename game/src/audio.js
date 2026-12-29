// audio.js — all sound is synthesized with WebAudio; no audio files.
// Stone rumble is looped filtered noise whose gain follows stone speed,
// collisions are short granite clacks, sweeping is band-passed noise.

let ctx = null;
let master = null;
let rumbleGain = null;
let sweepGain = null;
let muted = false;

function ensure() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.9;
  master.connect(ctx.destination);

  // Shared noise buffer, 2 seconds of white noise.
  const len = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

  const mkLoop = (type, freq, q) => {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start();
    return gain;
  };
  rumbleGain = mkLoop('lowpass', 220, 0.6); // granite on pebbled ice
  sweepGain = mkLoop('bandpass', 2400, 0.8); // broom on ice
  return true;
}

/** Call from a user gesture so the browser lets audio start. */
export function unlockAudio() {
  if (ensure() && ctx.state === 'suspended') ctx.resume();
}

export function setMuted(m) {
  muted = m;
  if (master) master.gain.value = m ? 0 : 0.9;
}
export function isMuted() {
  return muted;
}

/** speed: fastest stone speed right now (0 = silence). */
export function setRumble(speed) {
  if (!ctx || !rumbleGain) return;
  const target = Math.min(0.5, speed * 0.055);
  rumbleGain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
}

export function setSweeping(on) {
  if (!ctx || !sweepGain) return;
  sweepGain.gain.setTargetAtTime(on ? 0.16 : 0, ctx.currentTime, 0.05);
}

function blip(freq, dur, type, gain, when = 0, slideTo = null) {
  if (!ensure()) return;
  const t = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** Granite-on-granite clack; impact is the closing speed. */
export function clack(impact) {
  if (!ensure()) return;
  const v = Math.min(1, impact / 4);
  blip(1900 + Math.random() * 500, 0.07, 'triangle', 0.25 * v);
  blip(720, 0.1, 'sine', 0.3 * v);
}

export function click() {
  blip(880, 0.05, 'sine', 0.08);
}

export function release() {
  blip(320, 0.18, 'sine', 0.1, 0, 180);
}

/** Short rising chime when points are scored; `good` picks the direction. */
export function scoreChime(good, points) {
  const base = good ? [523, 659, 784, 1047] : [392, 370, 349, 311];
  for (let i = 0; i < Math.min(4, 1 + points); i++) {
    blip(base[i], 0.28, 'sine', 0.12, i * 0.11);
  }
}

export function fanfare(win) {
  const notes = win ? [523, 659, 784, 1047, 784, 1047] : [440, 415, 392, 370];
  notes.forEach((f, i) => blip(f, 0.34, 'triangle', 0.14, i * 0.15));
}

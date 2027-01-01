/** Synthesised UI sounds (Web Audio) — no audio files to load. Mute is remembered. */
let ctx: AudioContext | null = null;
let muted = localStorage.getItem('sgammer:muted') === '1';

export const isMuted = () => muted;
export function setMuted(v: boolean) { muted = v; localStorage.setItem('sgammer:muted', v ? '1' : '0'); }

function tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.06, slideTo?: number, delay = 0) {
  if (muted) return;
  try {
    ctx ??= new AudioContext();
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur);
  } catch { /* audio unavailable */ }
}

export const sfx = {
  buy: () => { tone(660, 0.08, 'triangle'); tone(990, 0.1, 'triangle', 0.05, undefined, 0.06); },
  sell: () => { tone(520, 0.08, 'triangle'); tone(390, 0.12, 'triangle', 0.05, undefined, 0.06); },
  error: () => tone(160, 0.25, 'sawtooth', 0.04),
  tick: () => tone(1200, 0.03, 'square', 0.015),
  alert: () => { for (let i = 0; i < 3; i++) tone(880, 0.15, 'square', 0.05, 440, i * 0.2); },
  elimination: () => tone(300, 0.6, 'sawtooth', 0.05, 60),
  news: () => tone(740, 0.12, 'sine', 0.04),
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.25, 'triangle', 0.06, undefined, i * 0.12)),
  start: () => [392, 523, 784].forEach((f, i) => tone(f, 0.18, 'triangle', 0.06, undefined, i * 0.1)),
};

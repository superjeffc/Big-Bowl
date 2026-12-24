#!/usr/bin/env node
/**
 * Generates compact 16-bit mono PCM WAV SFX clips in assets/sfx/ for native (iOS / Android)
 * playback via expo-audio, matching the Web Audio API tones synthesized in utils/sound.ts.
 *
 * Run: node scripts/generate-sfx.mjs
 */

import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.resolve(__dirname, '../assets/sfx');

const SAMPLE_RATE = 16000;
const TWO_PI = Math.PI * 2;

function waveSample(type, phase) {
  const norm = ((phase / TWO_PI) % 1 + 1) % 1;
  switch (type) {
    case 'sine':
      return Math.sin(phase);
    case 'triangle':
      return 1 - 4 * Math.abs(norm - 0.5);
    case 'sawtooth':
      return 2 * norm - 1;
    case 'square':
      return norm < 0.5 ? 1 : -1;
    default:
      return Math.sin(phase);
  }
}

/**
 * Renders a list of synth voices into a Float32Array buffer, with optional 1-pole lowpass filter.
 */
function renderClip(durationSec, voices, options = {}) {
  const numSamples = Math.max(1, Math.ceil(durationSec * SAMPLE_RATE));
  const buffer = new Float32Array(numSamples);

  for (const voice of voices) {
    const startIdx = Math.max(0, Math.floor((voice.start ?? 0) * SAMPLE_RATE));
    const durSec = voice.duration;
    const endIdx = Math.min(numSamples, Math.ceil(((voice.start ?? 0) + durSec) * SAMPLE_RATE));
    const attackSec = voice.attack ?? 0.004;
    const releaseSec = voice.release ?? durSec * 0.7;
    const sustainEnd = Math.max(attackSec, durSec - releaseSec);
    const freqStart = voice.freq;
    const freqEnd = voice.freqEnd ?? voice.freq;
    const type = voice.type ?? 'sine';
    const gain = voice.gain ?? 0.25;
    const decayExp = voice.expDecay ?? 3.6;

    let phase = 0;
    for (let i = startIdx; i < endIdx; i++) {
      const localT = (i - startIdx) / SAMPLE_RATE;
      const frac = Math.min(1, localT / Math.max(0.0001, durSec));

      // Exponential frequency interpolation for natural pitch sweeps
      const freq =
        freqStart === freqEnd
          ? freqStart
          : freqStart * Math.pow(freqEnd / freqStart, frac);
      phase += (TWO_PI * freq) / SAMPLE_RATE;

      let env = 1;
      if (localT < attackSec) {
        env = localT / Math.max(0.0001, attackSec);
      } else if (voice.holdSustain) {
        if (localT > sustainEnd) {
          const relFrac = (localT - sustainEnd) / Math.max(0.0001, releaseSec);
          env = Math.max(0, 1 - relFrac);
          env = env * env;
        }
      } else {
        const decayFrac = (localT - attackSec) / Math.max(0.0001, durSec - attackSec);
        env = Math.exp(-decayExp * decayFrac);
        // Smooth fade-out over final 6ms to guarantee zero clicks
        const tail = durSec - localT;
        if (tail < 0.006) {
          env *= Math.max(0, tail / 0.006);
        }
      }

      buffer[i] += waveSample(type, phase) * gain * env;
    }
  }

  // Optional 1-pole lowpass filter (used to keep the game-show buzzer warm, never shrill)
  if (options.lowpassHz) {
    const rc = 1 / (TWO_PI * options.lowpassHz);
    const dt = 1 / SAMPLE_RATE;
    const alpha = dt / (rc + dt);
    let prev = 0;
    for (let i = 0; i < numSamples; i++) {
      prev = prev + alpha * (buffer[i] - prev);
      buffer[i] = prev;
    }
  }

  // Soft-clip limiter to prevent digital clipping while preserving punch
  for (let i = 0; i < numSamples; i++) {
    const x = buffer[i];
    buffer[i] = Math.tanh(x * 1.15) * 0.92;
  }

  return buffer;
}

function encodeWav16BitMono(samples) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);

  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample

  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = Math.round(clamped * 32767);
    buf.writeInt16LE(int16, 44 + i * 2);
  }

  return buf;
}

const CLIPS = {
  // Bright short 2-note start chime (C5 -> G5)
  'turn-start.wav': () =>
    renderClip(0.18, [
      { type: 'triangle', freq: 523.25, start: 0.0, duration: 0.095, gain: 0.28, expDecay: 4.0 },
      { type: 'sine', freq: 783.99, start: 0.06, duration: 0.12, gain: 0.34, expDecay: 3.6 },
      { type: 'triangle', freq: 1567.98, start: 0.06, duration: 0.07, gain: 0.08, expDecay: 5.0 },
    ]),

  // Crisp upward pop/ding for rapid multi-word streaks
  'correct.wav': () =>
    renderClip(0.11, [
      {
        type: 'sine',
        freq: 660,
        freqEnd: 990,
        start: 0.0,
        duration: 0.105,
        attack: 0.003,
        gain: 0.34,
        expDecay: 4.2,
      },
      {
        type: 'sine',
        freq: 1320,
        start: 0.018,
        duration: 0.085,
        attack: 0.003,
        gain: 0.14,
        expDecay: 4.8,
      },
    ]),

  // Soft low-pitched thud/whoosh for pass/end-turn
  'pass.wav': () =>
    renderClip(0.13, [
      {
        type: 'sine',
        freq: 290,
        freqEnd: 115,
        start: 0.0,
        duration: 0.125,
        attack: 0.005,
        gain: 0.36,
        expDecay: 3.4,
      },
      {
        type: 'triangle',
        freq: 150,
        freqEnd: 82,
        start: 0.0,
        duration: 0.095,
        attack: 0.004,
        gain: 0.16,
        expDecay: 4.0,
      },
    ]),

  // Subtle double-ping at 10 seconds remaining
  'warning-10s.wav': () =>
    renderClip(0.23, [
      { type: 'sine', freq: 740, start: 0.0, duration: 0.085, attack: 0.003, gain: 0.24, expDecay: 4.5 },
      { type: 'sine', freq: 987.77, start: 0.105, duration: 0.12, attack: 0.003, gain: 0.28, expDecay: 4.2 },
    ]),

  // Gentle wooden/marimba tick for 5 & 4 seconds
  'tick.wav': () =>
    renderClip(0.055, [
      {
        type: 'sine',
        freq: 620,
        freqEnd: 500,
        start: 0.0,
        duration: 0.05,
        attack: 0.002,
        gain: 0.22,
        expDecay: 5.5,
      },
    ]),

  // Slightly brighter tick for 3, 2, 1 seconds (never harsh)
  'tick-urgent.wav': () =>
    renderClip(0.06, [
      {
        type: 'sine',
        freq: 840,
        freqEnd: 720,
        start: 0.0,
        duration: 0.055,
        attack: 0.002,
        gain: 0.26,
        expDecay: 5.2,
      },
      {
        type: 'sine',
        freq: 1680,
        start: 0.0,
        duration: 0.032,
        attack: 0.002,
        gain: 0.07,
        expDecay: 6.5,
      },
    ]),

  // Unmistakable warm game-show buzzer at 0 seconds
  'times-up.wav': () =>
    renderClip(
      0.48,
      [
        {
          type: 'sawtooth',
          freq: 155,
          start: 0.0,
          duration: 0.47,
          attack: 0.008,
          release: 0.11,
          holdSustain: true,
          gain: 0.28,
        },
        {
          type: 'sawtooth',
          freq: 163,
          start: 0.0,
          duration: 0.47,
          attack: 0.008,
          release: 0.11,
          holdSustain: true,
          gain: 0.24,
        },
        {
          type: 'square',
          freq: 233,
          start: 0.0,
          duration: 0.44,
          attack: 0.008,
          release: 0.12,
          holdSustain: true,
          gain: 0.12,
        },
      ],
      { lowpassHz: 920 }
    ),

  // Upbeat 3-note bowl-cleared fanfare (C5 -> E5 -> G5)
  'round-over.wav': () =>
    renderClip(0.38, [
      { type: 'triangle', freq: 523.25, start: 0.0, duration: 0.12, gain: 0.25, expDecay: 3.6 },
      { type: 'sine', freq: 523.25, start: 0.0, duration: 0.12, gain: 0.15, expDecay: 3.6 },
      { type: 'triangle', freq: 659.25, start: 0.09, duration: 0.13, gain: 0.27, expDecay: 3.5 },
      { type: 'sine', freq: 659.25, start: 0.09, duration: 0.13, gain: 0.16, expDecay: 3.5 },
      { type: 'triangle', freq: 783.99, start: 0.18, duration: 0.20, gain: 0.30, expDecay: 3.0 },
      { type: 'sine', freq: 1046.5, start: 0.18, duration: 0.19, gain: 0.14, expDecay: 3.4 },
    ]),

  // Celebratory victory arpeggio (C5 -> E5 -> G5 -> C6 chord)
  'game-over.wav': () =>
    renderClip(0.60, [
      { type: 'triangle', freq: 523.25, start: 0.0, duration: 0.12, gain: 0.24, expDecay: 3.6 },
      { type: 'triangle', freq: 659.25, start: 0.085, duration: 0.12, gain: 0.26, expDecay: 3.5 },
      { type: 'triangle', freq: 783.99, start: 0.17, duration: 0.13, gain: 0.28, expDecay: 3.4 },
      { type: 'sine', freq: 1046.5, start: 0.255, duration: 0.34, gain: 0.32, expDecay: 2.6 },
      { type: 'triangle', freq: 659.25, start: 0.255, duration: 0.32, gain: 0.14, expDecay: 2.8 },
      { type: 'triangle', freq: 783.99, start: 0.255, duration: 0.32, gain: 0.15, expDecay: 2.8 },
    ]),

  // Light confirmation chime when a batch of words is submitted (D5 -> A5)
  'words-added.wav': () =>
    renderClip(0.19, [
      { type: 'sine', freq: 587.33, start: 0.0, duration: 0.09, attack: 0.003, gain: 0.24, expDecay: 4.2 },
      { type: 'sine', freq: 880.0, start: 0.072, duration: 0.115, attack: 0.003, gain: 0.28, expDecay: 3.8 },
    ]),

  // Tiny crisp confirmation tap when toggling sound on
  'ui-tap.wav': () =>
    renderClip(0.045, [
      {
        type: 'sine',
        freq: 700,
        freqEnd: 880,
        start: 0.0,
        duration: 0.042,
        attack: 0.002,
        gain: 0.22,
        expDecay: 5.5,
      },
    ]),
};

fs.mkdirSync(OUT_DIR, { recursive: true });

let totalBytes = 0;
for (const [filename, synthesize] of Object.entries(CLIPS)) {
  const samples = synthesize();
  const wav = encodeWav16BitMono(samples);
  const outPath = path.join(OUT_DIR, filename);
  fs.writeFileSync(outPath, wav);
  totalBytes += wav.length;
  console.log(`Generated ${filename.padEnd(18)} ${String(wav.length).padStart(6)} bytes`);
}

console.log(`Total SFX assets: ${(totalBytes / 1024).toFixed(1)} KB (${totalBytes} bytes)`);
if (totalBytes >= 100 * 1024) {
  console.error('ERROR: Total SFX size exceeded 100 KB budget!');
  process.exit(1);
}

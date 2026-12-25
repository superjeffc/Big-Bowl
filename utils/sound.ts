import { loadAudioPrefs, saveAudioPrefs, subscribeAudioPrefs } from '@/utils/storage';
import { AudioPlayer, AudioSource, createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Platform } from 'react-native';

export type SoundName =
  | 'turnStart'
  | 'correct'
  | 'pass'
  | 'warning10s'
  | 'tick'
  | 'timesUp'
  | 'roundOver'
  | 'gameOver'
  | 'wordsAdded'
  | 'uiTap';

export type SoundChannel = 'host' | 'spectator';

export interface PlaySoundOptions {
  channel?: SoundChannel;
  /** Slightly brighter tone for final 3..1 countdown ticks */
  urgent?: boolean;
  /** Bypass mute gate (e.g., confirmation tap immediately upon enabling sound) */
  force?: boolean;
}

type NativeAssetKey = SoundName | 'tickUrgent';

interface AudioPrefsCache {
  sfxEnabled: boolean;
  spectatorSfxEnabled: boolean;
}

let prefsCache: AudioPrefsCache | null = null;

function ensurePrefs(): AudioPrefsCache {
  if (prefsCache === null) {
    const loaded = loadAudioPrefs();
    prefsCache = {
      sfxEnabled: loaded.sfxEnabled,
      spectatorSfxEnabled: loaded.spectatorSfxEnabled,
    };
    subscribeAudioPrefs((next) => {
      const prev = prefsCache;
      prefsCache = {
        sfxEnabled: next.sfxEnabled,
        spectatorSfxEnabled: next.spectatorSfxEnabled,
      };
      if (prev?.sfxEnabled && !next.sfxEnabled) {
        stopAllSounds('host');
      }
      if (prev?.spectatorSfxEnabled && !next.spectatorSfxEnabled) {
        stopAllSounds('spectator');
      }
    });
  }
  return prefsCache;
}

export function isSfxEnabled(): boolean {
  return ensurePrefs().sfxEnabled;
}

export function setSfxEnabled(enabled: boolean): void {
  const cache = ensurePrefs();
  cache.sfxEnabled = enabled;
  if (!enabled) {
    stopAllSounds('host');
  }
  saveAudioPrefs({ sfxEnabled: enabled });
}

export function isSpectatorSfxEnabled(): boolean {
  return ensurePrefs().spectatorSfxEnabled;
}

export function setSpectatorSfxEnabled(enabled: boolean): void {
  const cache = ensurePrefs();
  cache.spectatorSfxEnabled = enabled;
  if (!enabled) {
    stopAllSounds('spectator');
  }
  saveAudioPrefs({ spectatorSfxEnabled: enabled });
}

function isChannelAllowed(channel: SoundChannel, force?: boolean): boolean {
  if (force) return true;
  const prefs = ensurePrefs();
  return channel === 'spectator' ? prefs.spectatorSfxEnabled : prefs.sfxEnabled;
}

// ============================================================================
// WEB AUDIO API ENGINE (Zero-dependency, zero-latency synthesis)
// ============================================================================

interface ActiveWebVoice {
  channel: SoundChannel;
  stopNow: () => void;
}

type WindowWithWebkitAudio = Window & {
  webkitAudioContext?: typeof AudioContext;
};

let webAudioCtx: AudioContext | null = null;
let webMasterOut: AudioNode | null = null;
let webUnlocked = false;
const activeWebVoices = new Set<ActiveWebVoice>();
const MAX_CONCURRENT_WEB_VOICES = 28;

function getWebAudioContext(): AudioContext | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  if (webAudioCtx) return webAudioCtx;

  try {
    const win = window as WindowWithWebkitAudio;
    const AudioCtxCtor = window.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtxCtor) return null;

    const ctx = new AudioCtxCtor();
    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.9;

    // Gentle compressor keeps rapid multi-word "Correct!" streaks crisp without clipping
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.08;
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);
      webMasterOut = compressor;
    } else {
      masterGain.connect(ctx.destination);
      webMasterOut = masterGain;
    }

    webAudioCtx = ctx;
    return ctx;
  } catch {
    return null;
  }
}

function unlockWebAudioSync(): void {
  const ctx = getWebAudioContext();
  if (!ctx) return;

  try {
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      void ctx.resume().catch(() => {});
    }

    // Play a 1-sample silent buffer synchronously inside the user gesture to unlock iOS Safari
    if (!webUnlocked || state !== 'running') {
      const silentBuffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(ctx.destination);
      source.start(0);
      webUnlocked = true;
    }
  } catch {
    // Gracefully ignore browser autoplay errors
  }
}

interface WebVoiceSpec {
  type: OscillatorType;
  freq: number;
  freqEnd?: number;
  startOffset?: number;
  duration: number;
  attack?: number;
  gain: number;
  holdSustain?: boolean;
  release?: number;
  lowpassHz?: number;
}

function scheduleWebVoices(
  voices: WebVoiceSpec[],
  channel: SoundChannel,
  force?: boolean
): void {
  const ctx = getWebAudioContext();
  if (!ctx || !webMasterOut) return;

  const scheduleNow = () => {
    if (!webAudioCtx || !webMasterOut) return;
    if (!isChannelAllowed(channel, force)) return;

    try {
      // Cap polyphony so rapid taps never stall Web Audio
      while (activeWebVoices.size >= MAX_CONCURRENT_WEB_VOICES) {
        const oldest = activeWebVoices.values().next().value as ActiveWebVoice | undefined;
        if (!oldest) break;
        oldest.stopNow();
      }

      const baseTime = webAudioCtx.currentTime + 0.002;

      for (const v of voices) {
        const osc = webAudioCtx.createOscillator();
        const env = webAudioCtx.createGain();
        const startTime = baseTime + (v.startOffset ?? 0);
        const dur = Math.max(0.015, v.duration);
        const attack = Math.min(v.attack ?? 0.004, dur * 0.4);
        const endTime = startTime + dur;

        osc.type = v.type;
        osc.frequency.setValueAtTime(v.freq, startTime);
        if (v.freqEnd && v.freqEnd !== v.freq) {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, v.freqEnd), endTime);
        }

        env.gain.setValueAtTime(0.0001, startTime);
        env.gain.linearRampToValueAtTime(v.gain, startTime + attack);

        if (v.holdSustain) {
          const release = Math.min(v.release ?? 0.1, dur - attack);
          const releaseStart = Math.max(startTime + attack, endTime - release);
          env.gain.setValueAtTime(v.gain, releaseStart);
          env.gain.exponentialRampToValueAtTime(0.0001, endTime);
        } else {
          env.gain.exponentialRampToValueAtTime(0.0001, endTime);
        }

        let lastNode: AudioNode = osc;
        let filter: BiquadFilterNode | null = null;
        if (v.lowpassHz) {
          filter = webAudioCtx.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(v.lowpassHz, startTime);
          filter.Q.setValueAtTime(0.8, startTime);
          lastNode.connect(filter);
          lastNode = filter;
        }

        lastNode.connect(env);
        env.connect(webMasterOut);

        let cleaned = false;
        const cleanup = () => {
          if (cleaned) return;
          cleaned = true;
          activeWebVoices.delete(voiceHandle);
          try {
            osc.disconnect();
          } catch {
            // Ignore
          }
          try {
            filter?.disconnect();
          } catch {
            // Ignore
          }
          try {
            env.disconnect();
          } catch {
            // Ignore
          }
        };

        const activeCtx = webAudioCtx;
        const voiceHandle: ActiveWebVoice = {
          channel,
          stopNow: () => {
            if (cleaned) return;
            try {
              const now = activeCtx.currentTime;
              env.gain.cancelScheduledValues(now);
              env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
              env.gain.linearRampToValueAtTime(0.0001, now + 0.008);
              osc.stop(now + 0.01);
            } catch {
              cleanup();
            }
          },
        };

        activeWebVoices.add(voiceHandle);
        osc.onended = cleanup;

        osc.start(startTime);
        osc.stop(endTime + 0.012);
      }
    } catch {
      // Never let audio failure interrupt gameplay
    }
  };

  try {
    if (ctx.state === 'running') {
      scheduleNow();
      return;
    }

    const requestedAt = Date.now();
    void ctx
      .resume()
      .then(() => {
        // Drop stale cues if resume resolved only after a much later user gesture
        if (Date.now() - requestedAt > 250) return;
        if (ctx.state === 'running') {
          scheduleNow();
        }
      })
      .catch(() => {});
  } catch {
    // Never let audio failure interrupt gameplay
  }
}

function playWebSound(
  name: SoundName,
  channel: SoundChannel,
  urgent?: boolean,
  force?: boolean
): void {
  switch (name) {
    case 'turnStart':
      scheduleWebVoices(
        [
          { type: 'triangle', freq: 523.25, startOffset: 0.0, duration: 0.095, gain: 0.24 },
          { type: 'sine', freq: 783.99, startOffset: 0.06, duration: 0.12, gain: 0.30 },
          { type: 'triangle', freq: 1567.98, startOffset: 0.06, duration: 0.07, gain: 0.07 },
        ],
        channel,
        force
      );
      break;

    case 'correct':
      scheduleWebVoices(
        [
          {
            type: 'sine',
            freq: 660,
            freqEnd: 990,
            startOffset: 0.0,
            duration: 0.105,
            attack: 0.003,
            gain: 0.30,
          },
          {
            type: 'sine',
            freq: 1320,
            startOffset: 0.018,
            duration: 0.085,
            attack: 0.003,
            gain: 0.12,
          },
        ],
        channel,
        force
      );
      break;

    case 'pass':
      scheduleWebVoices(
        [
          {
            type: 'sine',
            freq: 290,
            freqEnd: 115,
            startOffset: 0.0,
            duration: 0.125,
            attack: 0.005,
            gain: 0.32,
          },
          {
            type: 'triangle',
            freq: 150,
            freqEnd: 82,
            startOffset: 0.0,
            duration: 0.095,
            attack: 0.004,
            gain: 0.14,
          },
        ],
        channel,
        force
      );
      break;

    case 'warning10s':
      scheduleWebVoices(
        [
          { type: 'sine', freq: 740, startOffset: 0.0, duration: 0.085, attack: 0.003, gain: 0.22 },
          { type: 'sine', freq: 987.77, startOffset: 0.105, duration: 0.12, attack: 0.003, gain: 0.26 },
        ],
        channel,
        force
      );
      break;

    case 'tick':
      if (urgent) {
        scheduleWebVoices(
          [
            {
              type: 'sine',
              freq: 840,
              freqEnd: 720,
              startOffset: 0.0,
              duration: 0.055,
              attack: 0.002,
              gain: 0.24,
            },
            {
              type: 'sine',
              freq: 1680,
              startOffset: 0.0,
              duration: 0.032,
              attack: 0.002,
              gain: 0.06,
            },
          ],
          channel,
          force
        );
      } else {
        scheduleWebVoices(
          [
            {
              type: 'sine',
              freq: 620,
              freqEnd: 500,
              startOffset: 0.0,
              duration: 0.05,
              attack: 0.002,
              gain: 0.20,
            },
          ],
          channel,
          force
        );
      }
      break;

    case 'timesUp':
      scheduleWebVoices(
        [
          {
            type: 'sawtooth',
            freq: 155,
            startOffset: 0.0,
            duration: 0.47,
            attack: 0.008,
            holdSustain: true,
            release: 0.11,
            gain: 0.25,
            lowpassHz: 920,
          },
          {
            type: 'sawtooth',
            freq: 163,
            startOffset: 0.0,
            duration: 0.47,
            attack: 0.008,
            holdSustain: true,
            release: 0.11,
            gain: 0.22,
            lowpassHz: 920,
          },
          {
            type: 'square',
            freq: 233,
            startOffset: 0.0,
            duration: 0.44,
            attack: 0.008,
            holdSustain: true,
            release: 0.12,
            gain: 0.10,
            lowpassHz: 920,
          },
        ],
        channel,
        force
      );
      break;

    case 'roundOver':
      scheduleWebVoices(
        [
          { type: 'triangle', freq: 523.25, startOffset: 0.0, duration: 0.12, gain: 0.22 },
          { type: 'sine', freq: 523.25, startOffset: 0.0, duration: 0.12, gain: 0.13 },
          { type: 'triangle', freq: 659.25, startOffset: 0.09, duration: 0.13, gain: 0.24 },
          { type: 'sine', freq: 659.25, startOffset: 0.09, duration: 0.13, gain: 0.14 },
          { type: 'triangle', freq: 783.99, startOffset: 0.18, duration: 0.20, gain: 0.28 },
          { type: 'sine', freq: 1046.5, startOffset: 0.18, duration: 0.19, gain: 0.12 },
        ],
        channel,
        force
      );
      break;

    case 'gameOver':
      scheduleWebVoices(
        [
          { type: 'triangle', freq: 523.25, startOffset: 0.0, duration: 0.12, gain: 0.22 },
          { type: 'triangle', freq: 659.25, startOffset: 0.085, duration: 0.12, gain: 0.24 },
          { type: 'triangle', freq: 783.99, startOffset: 0.17, duration: 0.13, gain: 0.26 },
          { type: 'sine', freq: 1046.5, startOffset: 0.255, duration: 0.34, gain: 0.30 },
          { type: 'triangle', freq: 659.25, startOffset: 0.255, duration: 0.32, gain: 0.13 },
          { type: 'triangle', freq: 783.99, startOffset: 0.255, duration: 0.32, gain: 0.14 },
        ],
        channel,
        force
      );
      break;

    case 'wordsAdded':
      scheduleWebVoices(
        [
          { type: 'sine', freq: 587.33, startOffset: 0.0, duration: 0.09, attack: 0.003, gain: 0.22 },
          { type: 'sine', freq: 880.0, startOffset: 0.072, duration: 0.115, attack: 0.003, gain: 0.26 },
        ],
        channel,
        force
      );
      break;

    case 'uiTap':
      scheduleWebVoices(
        [
          {
            type: 'sine',
            freq: 700,
            freqEnd: 880,
            startOffset: 0.0,
            duration: 0.042,
            attack: 0.002,
            gain: 0.20,
          },
        ],
        channel,
        force
      );
      break;
  }
}

// ============================================================================
// NATIVE AUDIO ENGINE (expo-audio with pre-generated local WAV clips)
// ============================================================================

interface NativePlayerEntry {
  player: AudioPlayer;
  hasPlayed: boolean;
  lastChannel: SoundChannel;
}

interface NativePool {
  entries: NativePlayerEntry[];
  cursor: number;
}

const NATIVE_SFX_ASSETS: Record<NativeAssetKey, AudioSource> = {
  turnStart: require('../assets/sfx/turn-start.wav') as AudioSource,
  correct: require('../assets/sfx/correct.wav') as AudioSource,
  pass: require('../assets/sfx/pass.wav') as AudioSource,
  warning10s: require('../assets/sfx/warning-10s.wav') as AudioSource,
  tick: require('../assets/sfx/tick.wav') as AudioSource,
  tickUrgent: require('../assets/sfx/tick-urgent.wav') as AudioSource,
  timesUp: require('../assets/sfx/times-up.wav') as AudioSource,
  roundOver: require('../assets/sfx/round-over.wav') as AudioSource,
  gameOver: require('../assets/sfx/game-over.wav') as AudioSource,
  wordsAdded: require('../assets/sfx/words-added.wav') as AudioSource,
  uiTap: require('../assets/sfx/ui-tap.wav') as AudioSource,
};

// Pool 2 players for rapid-fire cues so quick taps never clip or drop on iOS/Android
const POOL_SIZES: Partial<Record<NativeAssetKey, number>> = {
  correct: 2,
  tick: 2,
  tickUrgent: 2,
};

const nativePools = new Map<NativeAssetKey, NativePool>();
let nativeAudioModeConfigured = false;
let nativeInitFailed = false;

function ensureNativeAudioMode(): void {
  if (Platform.OS === 'web' || nativeAudioModeConfigured || nativeInitFailed) return;
  nativeAudioModeConfigured = true;

  try {
    void setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'mixWithOthers',
      allowsRecording: false,
      shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false,
    }).catch(() => {
      // Allow retry if initial audio session setup failed transiently
      nativeAudioModeConfigured = false;
    });
  } catch {
    nativeInitFailed = true;
  }
}

function getOrCreateNativePool(key: NativeAssetKey): NativePool | null {
  if (Platform.OS === 'web' || nativeInitFailed) return null;
  const existing = nativePools.get(key);
  if (existing) return existing;

  ensureNativeAudioMode();
  const count = POOL_SIZES[key] ?? 1;
  const source = NATIVE_SFX_ASSETS[key];
  const entries: NativePlayerEntry[] = [];

  try {
    for (let i = 0; i < count; i++) {
      const player = createAudioPlayer(source, { keepAudioSessionActive: true });
      entries.push({ player, hasPlayed: false, lastChannel: 'host' });
    }
    const pool: NativePool = { entries, cursor: 0 };
    nativePools.set(key, pool);
    return pool;
  } catch {
    nativeInitFailed = true;
    return null;
  }
}

function preloadNativeAudio(): void {
  if (Platform.OS === 'web' || nativeInitFailed) return;
  ensureNativeAudioMode();
  const keys = Object.keys(NATIVE_SFX_ASSETS) as NativeAssetKey[];
  for (const key of keys) {
    if (nativeInitFailed) break;
    getOrCreateNativePool(key);
  }
}

function playNativeSound(
  name: SoundName,
  channel: SoundChannel,
  urgent?: boolean,
  force?: boolean
): void {
  const key: NativeAssetKey = name === 'tick' && urgent ? 'tickUrgent' : name;
  const pool = getOrCreateNativePool(key);
  if (!pool || pool.entries.length === 0) return;

  const entry = pool.entries[pool.cursor % pool.entries.length];
  pool.cursor = (pool.cursor + 1) % pool.entries.length;
  entry.lastChannel = channel;

  try {
    if (entry.hasPlayed) {
      void entry.player
        .seekTo(0)
        .then(() => {
          if (!isChannelAllowed(channel, force)) return;
          try {
            entry.player.play();
          } catch {
            // Gracefully ignore playback failure
          }
        })
        .catch(() => {
          if (!isChannelAllowed(channel, force)) return;
          try {
            entry.player.play();
          } catch {
            // Gracefully ignore playback failure
          }
        });
    } else {
      entry.hasPlayed = true;
      entry.player.play();
    }
  } catch {
    // Gracefully no-op on native audio errors
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Exposes the shared Web AudioContext so speech/announcer playback reuses the exact
 * same unlocked context as SFX (avoiding dual-context suspension quirks on iOS Safari).
 */
export function getSharedWebAudioContext(): AudioContext | null {
  return getWebAudioContext();
}

/**
 * Call synchronously inside user-gesture handlers (e.g., tapping Begin, New Game,
 * or Sound Toggle) to unlock Web Audio on iOS Safari / mobile Chrome and warm up
 * native expo-audio players so subsequent timer ticks and buzzers play instantly.
 */
export function unlockAudio(): void {
  ensurePrefs();
  if (Platform.OS === 'web') {
    unlockWebAudioSync();
  } else {
    preloadNativeAudio();
  }
}

/**
 * Plays a short, non-speech semantic SFX cue respecting the active channel preference.
 */
export function playSound(name: SoundName, options: PlaySoundOptions = {}): void {
  const channel: SoundChannel = options.channel ?? 'host';
  if (!isChannelAllowed(channel, options.force)) return;

  if (Platform.OS === 'web') {
    playWebSound(name, channel, options.urgent, options.force);
  } else {
    playNativeSound(name, channel, options.urgent, options.force);
  }
}

/**
 * Convenience helper for final 5..1 countdown ticks (slightly brighter on 3, 2, 1).
 */
export function playCountdownTick(
  secondsLeft: number,
  options: Omit<PlaySoundOptions, 'urgent'> = {}
): void {
  playSound('tick', { ...options, urgent: secondsLeft <= 3 });
}

/**
 * Unlocks audio synchronously and plays a tiny confirmation tap when enabling SFX.
 */
export function playToggleConfirm(channel: SoundChannel = 'host'): void {
  unlockAudio();
  playSound('uiTap', { channel, force: true });
}

/**
 * Immediately silences any currently playing audio on the specified channel (or all channels).
 */
export function stopAllSounds(channel?: SoundChannel): void {
  if (Platform.OS === 'web') {
    for (const voice of Array.from(activeWebVoices)) {
      if (!channel || voice.channel === channel) {
        voice.stopNow();
      }
    }
    return;
  }

  for (const pool of nativePools.values()) {
    for (const entry of pool.entries) {
      if (!channel || entry.lastChannel === channel) {
        try {
          entry.player.pause();
          void entry.player.seekTo(0).catch(() => {});
        } catch {
          // Ignore stop errors
        }
      }
    }
  }
}

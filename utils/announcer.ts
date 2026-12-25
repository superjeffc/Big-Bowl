import manifest from '@/utils/announcer-manifest.json';
import { getSharedWebAudioContext, unlockAudio } from '@/utils/sound';
import { saveAudioPrefs } from '@/utils/storage';
import { Platform } from 'react-native';

export type AnnouncerClipId =
  | 'round-1-team-1'
  | 'round-2-team-1'
  | 'round-2-team-2'
  | 'round-3-team-1'
  | 'round-3-team-2'
  | 'times-up-to-team-1-a'
  | 'times-up-to-team-1-b'
  | 'times-up-to-team-2-a'
  | 'times-up-to-team-2-b'
  | 'turn-team-1-a'
  | 'turn-team-1-b'
  | 'turn-team-1-c'
  | 'turn-team-2-a'
  | 'turn-team-2-b'
  | 'turn-team-2-c'
  | 'round-1-complete'
  | 'round-2-complete'
  | 'round-3-complete'
  | 'game-over-team-1'
  | 'game-over-team-2'
  | 'game-over-tie';

interface ActiveWebVoice {
  stopImmediately: () => void;
}

interface ActiveHtmlAudio {
  audio: HTMLAudioElement;
  cancelled: boolean;
}

const ANNOUNCER_ASSET_VERSION = manifest.version ?? 1;

const TIMES_UP_CLIPS: Record<1 | 2, readonly AnnouncerClipId[]> = {
  1: ['times-up-to-team-1-a', 'times-up-to-team-1-b'],
  2: ['times-up-to-team-2-a', 'times-up-to-team-2-b'],
};

const TEAM_TURN_CLIPS: Record<1 | 2, readonly AnnouncerClipId[]> = {
  1: ['turn-team-1-a', 'turn-team-1-b', 'turn-team-1-c'],
  2: ['turn-team-2-a', 'turn-team-2-b', 'turn-team-2-c'],
};

const ROUND_COMPLETE_CLIPS: readonly AnnouncerClipId[] = [
  'round-1-complete',
  'round-2-complete',
  'round-3-complete',
];

const lastPickedIndex = new Map<string, number>();
const bufferCache = new Map<AnnouncerClipId, AudioBuffer>();
const inFlightDecodes = new Map<AnnouncerClipId, Promise<AudioBuffer | null>>();

const activeWebVoices = new Set<ActiveWebVoice>();
const activeHtmlAudios = new Set<ActiveHtmlAudio>();

let pendingDelayTimer: ReturnType<typeof setTimeout> | null = null;
let playbackSeq = 0;
let announcerBlocked = false;

function isWebAudioEnvironment(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined';
}

function getClipUrl(clipId: AnnouncerClipId): string {
  return `/audio/announcer/${clipId}.mp3?v=${ANNOUNCER_ASSET_VERSION}`;
}

function getAudioContext(): AudioContext | null {
  if (!isWebAudioEnvironment()) return null;
  return getSharedWebAudioContext();
}

function killHtmlAudioEntry(entry: ActiveHtmlAudio): void {
  entry.cancelled = true;
  activeHtmlAudios.delete(entry);
  try {
    entry.audio.onended = null;
    entry.audio.onplaying = null;
    entry.audio.oncanplay = null;
    entry.audio.muted = true;
    entry.audio.volume = 0;
    entry.audio.pause();
    entry.audio.currentTime = 0;
    entry.audio.removeAttribute('src');
    entry.audio.load();
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Unlocks Web Audio on iOS Safari / mobile Chrome during a user gesture (tap),
 * sharing the same AudioContext as SFX so timer-driven transitions play reliably.
 */
export function unlockAnnouncerAudio(): void {
  if (!isWebAudioEnvironment()) return;
  unlockAudio();
}

/**
 * Immediately cuts off every playing, buffering, or queued announcer clip.
 */
export function stopAnnouncer(): void {
  playbackSeq += 1;

  if (pendingDelayTimer !== null) {
    clearTimeout(pendingDelayTimer);
    pendingDelayTimer = null;
  }

  for (const voice of Array.from(activeWebVoices)) {
    voice.stopImmediately();
  }
  activeWebVoices.clear();

  for (const entry of Array.from(activeHtmlAudios)) {
    killHtmlAudioEntry(entry);
  }
  activeHtmlAudios.clear();
}

/**
 * Hard gate used while in GAMEPLAY / HOME / LOBBY / PAUSED so no pending async decode
 * or AudioContext resume can ever bleed announcer audio into gameplay or another step.
 */
export function setAnnouncerBlocked(blocked: boolean): void {
  announcerBlocked = blocked;
  if (blocked) {
    stopAnnouncer();
  }
}

export function setAnnouncerEnabled(enabled: boolean): void {
  if (!enabled) {
    stopAnnouncer();
  }
  saveAudioPrefs({ announcerEnabled: enabled });
}

export function setSpectatorAnnouncerEnabled(enabled: boolean): void {
  if (!enabled) {
    stopAnnouncer();
  }
  saveAudioPrefs({ spectatorAnnouncerEnabled: enabled });
}

async function fetchAndDecodeClip(clipId: AnnouncerClipId): Promise<AudioBuffer | null> {
  const cached = bufferCache.get(clipId);
  if (cached) return cached;

  const existing = inFlightDecodes.get(clipId);
  if (existing) return existing;

  const ctx = getAudioContext();
  if (!ctx) return null;

  const promise = (async (): Promise<AudioBuffer | null> => {
    try {
      const res = await fetch(getClipUrl(clipId), { cache: 'force-cache' });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html')) return null;
      const raw = await res.arrayBuffer();
      if (raw.byteLength < 128) return null;
      const decoded = await ctx.decodeAudioData(raw.slice(0));
      bufferCache.set(clipId, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      inFlightDecodes.delete(clipId);
    }
  })();

  inFlightDecodes.set(clipId, promise);
  return promise;
}

/**
 * Silently warms decoded clips in memory so time-sensitive transitions (like Time's Up)
 * play immediately without waiting for network fetch/decode. Never emits audio.
 */
export function preloadAnnouncerClips(clipIds: readonly AnnouncerClipId[]): void {
  if (!isWebAudioEnvironment()) return;
  for (const clipId of clipIds) {
    if (!bufferCache.has(clipId) && !inFlightDecodes.has(clipId)) {
      void fetchAndDecodeClip(clipId);
    }
  }
}

function playHtmlAudioFallback(clipId: AnnouncerClipId, seq: number): void {
  if (!isWebAudioEnvironment() || typeof Audio === 'undefined') return;
  if (announcerBlocked || seq !== playbackSeq) return;

  try {
    const audio = new Audio(getClipUrl(clipId));
    audio.preload = 'auto';
    const entry: ActiveHtmlAudio = { audio, cancelled: false };
    activeHtmlAudios.add(entry);

    const abortIfStale = () => {
      if (entry.cancelled || announcerBlocked || seq !== playbackSeq) {
        killHtmlAudioEntry(entry);
        return true;
      }
      return false;
    };

    audio.onplaying = () => {
      abortIfStale();
    };
    audio.oncanplay = () => {
      abortIfStale();
    };
    audio.onended = () => {
      activeHtmlAudios.delete(entry);
    };

    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          abortIfStale();
        })
        .catch(() => {
          killHtmlAudioEntry(entry);
        });
    }
  } catch {
    // Ignore playback errors
  }
}

function startClipNow(clipId: AnnouncerClipId, mySeq: number): void {
  if (!isWebAudioEnvironment() || announcerBlocked || mySeq !== playbackSeq) return;

  const ctx = getAudioContext();
  if (!ctx) {
    playHtmlAudioFallback(clipId, mySeq);
    return;
  }

  const startBufferOnRunningCtx = (buffer: AudioBuffer) => {
    if (announcerBlocked || mySeq !== playbackSeq) return;
    if (ctx.state !== 'running') return;

    try {
      // Ensure no stray prior voice is still playing before starting this one
      for (const prev of Array.from(activeWebVoices)) {
        prev.stopImmediately();
      }
      activeWebVoices.clear();

      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(1, ctx.currentTime);
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(ctx.destination);

      let stopped = false;
      const cleanup = () => {
        if (stopped) return;
        stopped = true;
        activeWebVoices.delete(voice);
        try {
          source.onended = null;
        } catch {
          // Ignore
        }
        try {
          gain.gain.cancelScheduledValues(ctx.currentTime);
          gain.gain.setValueAtTime(0, ctx.currentTime);
        } catch {
          // Ignore
        }
        try {
          source.disconnect();
        } catch {
          // Ignore
        }
        try {
          gain.disconnect();
        } catch {
          // Ignore
        }
      };

      const voice: ActiveWebVoice = {
        stopImmediately: () => {
          if (stopped) return;
          // Mute & disconnect first so audio cuts off instantly even if source.stop throws
          cleanup();
          try {
            source.stop(0);
          } catch {
            // Already stopped
          }
        },
      };

      activeWebVoices.add(voice);
      source.onended = cleanup;
      source.start(0);
    } catch {
      playHtmlAudioFallback(clipId, mySeq);
    }
  };

  const launchDecoded = (buffer: AudioBuffer) => {
    if (announcerBlocked || mySeq !== playbackSeq) return;
    if (ctx.state === 'running') {
      startBufferOnRunningCtx(buffer);
      return;
    }

    // Never queue source.start(0) onto a suspended context (which would replay later on the next tap!).
    const requestedAt = Date.now();
    void ctx
      .resume()
      .then(() => {
        if (announcerBlocked || mySeq !== playbackSeq) return;
        if (Date.now() - requestedAt > 450) return;
        if (ctx.state === 'running') {
          startBufferOnRunningCtx(buffer);
        }
      })
      .catch(() => {});
  };

  const cached = bufferCache.get(clipId);
  if (cached) {
    launchDecoded(cached);
    return;
  }

  void fetchAndDecodeClip(clipId).then((decoded) => {
    if (announcerBlocked || mySeq !== playbackSeq) return;
    if (decoded) {
      launchDecoded(decoded);
    } else {
      playHtmlAudioFallback(clipId, mySeq);
    }
  });
}

function playClip(clipId: AnnouncerClipId, delayMs = 0): void {
  if (!isWebAudioEnvironment()) return;

  stopAnnouncer();
  if (announcerBlocked) return;
  const mySeq = playbackSeq;

  if (delayMs > 0) {
    // Warm decode during the brief SFX tail so playback starts right on beat
    void fetchAndDecodeClip(clipId);
    pendingDelayTimer = setTimeout(() => {
      pendingDelayTimer = null;
      startClipNow(clipId, mySeq);
    }, delayMs);
    return;
  }

  startClipNow(clipId, mySeq);
}

function pickNonRepeating(groupKey: string, candidates: readonly AnnouncerClipId[]): AnnouncerClipId {
  if (candidates.length <= 1) return candidates[0];
  const prevIdx = lastPickedIndex.get(groupKey);
  let nextIdx = Math.floor(Math.random() * candidates.length);
  if (prevIdx !== undefined && nextIdx === prevIdx) {
    nextIdx = (nextIdx + 1) % candidates.length;
  }
  lastPickedIndex.set(groupKey, nextIdx);
  return candidates[nextIdx];
}

export function announceRoundStart(roundIndex: number, currentTeam: 1 | 2, delayMs = 0): void {
  let clipId: AnnouncerClipId;
  if (roundIndex <= 0) {
    clipId = 'round-1-team-1';
  } else if (roundIndex === 1) {
    clipId = currentTeam === 2 ? 'round-2-team-2' : 'round-2-team-1';
  } else {
    clipId = currentTeam === 2 ? 'round-3-team-2' : 'round-3-team-1';
  }
  playClip(clipId, delayMs);
}

export function announceTeamTurn(currentTeam: 1 | 2, delayMs = 0): void {
  const clipId = pickNonRepeating(`turn-${currentTeam}`, TEAM_TURN_CLIPS[currentTeam]);
  playClip(clipId, delayMs);
}

export function announceTimesUp(nextTeam: 1 | 2, delayMs = 0): void {
  const clipId = pickNonRepeating(`times-up-${nextTeam}`, TIMES_UP_CLIPS[nextTeam]);
  playClip(clipId, delayMs);
}

export function announceRoundComplete(roundIndex: number, delayMs = 0): void {
  const clamped = Math.max(0, Math.min(ROUND_COMPLETE_CLIPS.length - 1, roundIndex));
  playClip(ROUND_COMPLETE_CLIPS[clamped], delayMs);
}

export function announceGameOver(winner: 1 | 2 | 'tie', delayMs = 0): void {
  const clipId: AnnouncerClipId =
    winner === 1 ? 'game-over-team-1' : winner === 2 ? 'game-over-team-2' : 'game-over-tie';
  playClip(clipId, delayMs);
}

export function preloadRoundTransitionClips(roundIndex: number): void {
  const clamped = Math.max(0, Math.min(2, roundIndex));
  const clips: AnnouncerClipId[] = [
    ...TIMES_UP_CLIPS[1],
    ...TIMES_UP_CLIPS[2],
    ...TEAM_TURN_CLIPS[1],
    ...TEAM_TURN_CLIPS[2],
    ROUND_COMPLETE_CLIPS[clamped],
  ];
  if (clamped === 0) {
    clips.push('round-2-team-1', 'round-2-team-2');
  } else if (clamped === 1) {
    clips.push('round-3-team-1', 'round-3-team-2');
  } else {
    clips.push('game-over-team-1', 'game-over-team-2', 'game-over-tie');
  }
  preloadAnnouncerClips(clips);
}

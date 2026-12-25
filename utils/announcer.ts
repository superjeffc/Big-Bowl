import manifest from '@/utils/announcer-manifest.json';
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

let audioCtx: AudioContext | null = null;
let audioUnlocked = false;
let activeSource: AudioBufferSourceNode | null = null;
let activeHtmlAudio: HTMLAudioElement | null = null;
let pendingDelayTimer: ReturnType<typeof setTimeout> | null = null;
let playbackSeq = 0;

function isWebAudioEnvironment(): boolean {
  return Platform.OS === 'web' && typeof window !== 'undefined';
}

function getClipUrl(clipId: AnnouncerClipId): string {
  return `/audio/announcer/${clipId}.mp3?v=${ANNOUNCER_ASSET_VERSION}`;
}

function getAudioContext(): AudioContext | null {
  if (!isWebAudioEnvironment()) return null;
  if (audioCtx) return audioCtx;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    audioCtx = new Ctx();
    return audioCtx;
  } catch {
    return null;
  }
}

/**
 * Unlocks Web Audio on iOS Safari / mobile Chrome during a user gesture (tap),
 * ensuring timer-driven transitions (such as Time's Up) play without NotAllowedError.
 */
export function unlockAnnouncerAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (!audioUnlocked) {
      const silentBuffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(ctx.destination);
      source.start(0);
      audioUnlocked = true;
    }
  } catch {
    // Ignore autoplay / hardware unlock failures
  }
}

/**
 * Immediately stops any currently playing or queued announcer clip.
 * Must be called whenever gameplay begins so the announcer stays silent during turns.
 */
export function stopAnnouncer(): void {
  playbackSeq += 1;
  if (pendingDelayTimer !== null) {
    clearTimeout(pendingDelayTimer);
    pendingDelayTimer = null;
  }
  if (activeSource) {
    try {
      activeSource.onended = null;
      activeSource.stop();
      activeSource.disconnect();
    } catch {
      // Already stopped
    }
    activeSource = null;
  }
  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeHtmlAudio = null;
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
  if (seq !== playbackSeq) return;
  try {
    const audio = new Audio(getClipUrl(clipId));
    audio.preload = 'auto';
    activeHtmlAudio = audio;
    audio.onended = () => {
      if (activeHtmlAudio === audio) {
        activeHtmlAudio = null;
      }
    };
    void audio.play().catch(() => {
      if (activeHtmlAudio === audio) {
        activeHtmlAudio = null;
      }
    });
  } catch {
    // Ignore playback errors
  }
}

function startClipNow(clipId: AnnouncerClipId, mySeq: number): void {
  if (!isWebAudioEnvironment() || mySeq !== playbackSeq) return;

  const ctx = getAudioContext();
  if (!ctx) {
    playHtmlAudioFallback(clipId, mySeq);
    return;
  }

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }

  const startBuffer = (buffer: AudioBuffer) => {
    if (mySeq !== playbackSeq) return;
    try {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      activeSource = source;
      source.onended = () => {
        if (activeSource === source) {
          activeSource = null;
        }
      };
      source.start(0);
    } catch {
      playHtmlAudioFallback(clipId, mySeq);
    }
  };

  const cached = bufferCache.get(clipId);
  if (cached) {
    startBuffer(cached);
    return;
  }

  void fetchAndDecodeClip(clipId).then((decoded) => {
    if (mySeq !== playbackSeq) return;
    if (decoded) {
      startBuffer(decoded);
    } else {
      playHtmlAudioFallback(clipId, mySeq);
    }
  });
}

function playClip(clipId: AnnouncerClipId, delayMs = 0): void {
  if (!isWebAudioEnvironment()) return;

  stopAnnouncer();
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

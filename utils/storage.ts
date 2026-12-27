import { Platform } from 'react-native';

export type HostScreen =
  | 'HOME'
  | 'HOW_TO'
  | 'LOBBY'
  | 'TURN_START'
  | 'GAMEPLAY'
  | 'TIMES_UP'
  | 'ROUND_OVER'
  | 'GAME_OVER';

export type ResumableGameScreen = 'LOBBY' | 'TURN_START' | 'GAMEPLAY' | 'TIMES_UP' | 'ROUND_OVER';

export interface HostSessionState {
  screen: HostScreen;
  pausedScreen: ResumableGameScreen | null;
  pausedTimeLeft: number | null;
  roomCode: string | null;
  hostToken: string | null;
  roomCreatedAt: number | null;
  isOfflineRoom: boolean;
  hostWords: string[];
  remoteWordCount: number;
  remoteSubmissions: number;
  words: string[];
  activeWords: string[];
  currentWord: string;
  turnCompletedWords: string[];
  turnCompletedWordsTeam: 1 | 2 | null;
  turnEndsAt: number | null;
  team1Score: number;
  team2Score: number;
  currentTeam: 1 | 2;
  roundIndex: number;
  updatedAt: number;
}

export interface GuestDraftState {
  inputs: string[];
  submissionId: string;
  submittedBatches: number;
  submittedWordCount: number;
  updatedAt: number;
}

export interface AudioPrefs {
  sfxEnabled: boolean;
  hapticsEnabled: boolean;
  spectatorSfxEnabled: boolean;
  announcerEnabled: boolean;
  spectatorAnnouncerEnabled: boolean;
}

export const DEFAULT_AUDIO_PREFS: AudioPrefs = {
  sfxEnabled: true,
  hapticsEnabled: true,
  spectatorSfxEnabled: false,
  announcerEnabled: true,
  spectatorAnnouncerEnabled: false,
};

const HOST_SESSION_KEY = 'bigbowl_host_session_v1';
const GUEST_DRAFT_PREFIX = 'bigbowl_guest_draft_v1_';
const AUDIO_PREFS_KEY = 'bigbowl_audio_prefs_v1';

const memoryStore = new Map<string, string>();
const audioPrefsListeners = new Set<(prefs: AudioPrefs) => void>();

function getRawItem(key: string): string | null {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Fall back to in-memory store (e.g., strict private browsing)
  }
  return memoryStore.get(key) ?? null;
}

function setRawItem(key: string, value: string): void {
  memoryStore.set(key, value);
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore quota / private browsing errors
  }
}

function removeRawItem(key: string): void {
  memoryStore.delete(key);
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore errors
  }
}

export function generateSubmissionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  const rand = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
  return `${Date.now().toString(36)}-${rand()}${rand()}-${rand()}${rand()}`;
}

export function saveHostSession(session: HostSessionState): void {
  setRawItem(HOST_SESSION_KEY, JSON.stringify(session));
}

export function loadHostSession(): HostSessionState | null {
  const raw = getRawItem(HOST_SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<HostSessionState>;
    if (!parsed || typeof parsed.screen !== 'string') return null;
    const validPausedScreens: ResumableGameScreen[] = [
      'LOBBY',
      'TURN_START',
      'GAMEPLAY',
      'TIMES_UP',
      'ROUND_OVER',
    ];
    const pausedScreen = validPausedScreens.includes(parsed.pausedScreen as ResumableGameScreen)
      ? (parsed.pausedScreen as ResumableGameScreen)
      : null;
    const pausedTimeLeft =
      typeof parsed.pausedTimeLeft === 'number' && parsed.pausedTimeLeft > 0
        ? parsed.pausedTimeLeft
        : null;

    return {
      screen: parsed.screen as HostScreen,
      pausedScreen,
      pausedTimeLeft,
      roomCode: typeof parsed.roomCode === 'string' ? parsed.roomCode : null,
      hostToken: typeof parsed.hostToken === 'string' ? parsed.hostToken : null,
      roomCreatedAt: typeof parsed.roomCreatedAt === 'number' ? parsed.roomCreatedAt : null,
      isOfflineRoom: Boolean(parsed.isOfflineRoom),
      hostWords: Array.isArray(parsed.hostWords) ? parsed.hostWords : [],
      remoteWordCount: typeof parsed.remoteWordCount === 'number' ? parsed.remoteWordCount : 0,
      remoteSubmissions:
        typeof parsed.remoteSubmissions === 'number' ? parsed.remoteSubmissions : 0,
      words: Array.isArray(parsed.words) ? parsed.words : [],
      activeWords: Array.isArray(parsed.activeWords) ? parsed.activeWords : [],
      currentWord: typeof parsed.currentWord === 'string' ? parsed.currentWord : '',
      turnCompletedWords: Array.isArray(parsed.turnCompletedWords)
        ? parsed.turnCompletedWords.filter((w): w is string => typeof w === 'string' && w.length > 0)
        : [],
      turnCompletedWordsTeam:
        parsed.turnCompletedWordsTeam === 1 || parsed.turnCompletedWordsTeam === 2
          ? parsed.turnCompletedWordsTeam
          : null,
      turnEndsAt: typeof parsed.turnEndsAt === 'number' ? parsed.turnEndsAt : null,
      team1Score: typeof parsed.team1Score === 'number' ? parsed.team1Score : 0,
      team2Score: typeof parsed.team2Score === 'number' ? parsed.team2Score : 0,
      currentTeam: parsed.currentTeam === 2 ? 2 : 1,
      roundIndex: typeof parsed.roundIndex === 'number' ? parsed.roundIndex : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearHostSession(): void {
  removeRawItem(HOST_SESSION_KEY);
}

export function saveGuestDraft(roomCode: string, draft: GuestDraftState): void {
  setRawItem(`${GUEST_DRAFT_PREFIX}${roomCode}`, JSON.stringify(draft));
}

export function loadGuestDraft(roomCode: string): GuestDraftState | null {
  const raw = getRawItem(`${GUEST_DRAFT_PREFIX}${roomCode}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<GuestDraftState>;
    if (!parsed || typeof parsed.submissionId !== 'string') return null;
    // Expire guest drafts older than 2 hours
    if (typeof parsed.updatedAt === 'number' && Date.now() - parsed.updatedAt > 2 * 3600_000) {
      removeRawItem(`${GUEST_DRAFT_PREFIX}${roomCode}`);
      return null;
    }
    return {
      inputs: Array.isArray(parsed.inputs) && parsed.inputs.length >= 5
        ? parsed.inputs
        : ['', '', '', '', ''],
      submissionId: parsed.submissionId,
      submittedBatches: typeof parsed.submittedBatches === 'number' ? parsed.submittedBatches : 0,
      submittedWordCount:
        typeof parsed.submittedWordCount === 'number' ? parsed.submittedWordCount : 0,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearGuestDraft(roomCode: string): void {
  removeRawItem(`${GUEST_DRAFT_PREFIX}${roomCode}`);
}

export function loadAudioPrefs(): AudioPrefs {
  const raw = getRawItem(AUDIO_PREFS_KEY);
  if (!raw) return { ...DEFAULT_AUDIO_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_AUDIO_PREFS };
    }
    return {
      sfxEnabled:
        typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : DEFAULT_AUDIO_PREFS.sfxEnabled,
      hapticsEnabled:
        typeof parsed.hapticsEnabled === 'boolean'
          ? parsed.hapticsEnabled
          : DEFAULT_AUDIO_PREFS.hapticsEnabled,
      spectatorSfxEnabled:
        typeof parsed.spectatorSfxEnabled === 'boolean'
          ? parsed.spectatorSfxEnabled
          : DEFAULT_AUDIO_PREFS.spectatorSfxEnabled,
      announcerEnabled:
        typeof parsed.announcerEnabled === 'boolean'
          ? parsed.announcerEnabled
          : DEFAULT_AUDIO_PREFS.announcerEnabled,
      spectatorAnnouncerEnabled:
        typeof parsed.spectatorAnnouncerEnabled === 'boolean'
          ? parsed.spectatorAnnouncerEnabled
          : DEFAULT_AUDIO_PREFS.spectatorAnnouncerEnabled,
    };
  } catch {
    return { ...DEFAULT_AUDIO_PREFS };
  }
}

export function saveAudioPrefs(prefs: Partial<AudioPrefs>): AudioPrefs {
  const current = loadAudioPrefs();
  const next: AudioPrefs = {
    sfxEnabled: typeof prefs.sfxEnabled === 'boolean' ? prefs.sfxEnabled : current.sfxEnabled,
    hapticsEnabled:
      typeof prefs.hapticsEnabled === 'boolean' ? prefs.hapticsEnabled : current.hapticsEnabled,
    spectatorSfxEnabled:
      typeof prefs.spectatorSfxEnabled === 'boolean'
        ? prefs.spectatorSfxEnabled
        : current.spectatorSfxEnabled,
    announcerEnabled:
      typeof prefs.announcerEnabled === 'boolean'
        ? prefs.announcerEnabled
        : current.announcerEnabled,
    spectatorAnnouncerEnabled:
      typeof prefs.spectatorAnnouncerEnabled === 'boolean'
        ? prefs.spectatorAnnouncerEnabled
        : current.spectatorAnnouncerEnabled,
  };
  setRawItem(AUDIO_PREFS_KEY, JSON.stringify(next));
  for (const listener of audioPrefsListeners) {
    try {
      listener(next);
    } catch {
      // Ignore subscriber errors
    }
  }
  return next;
}

export function subscribeAudioPrefs(listener: (prefs: AudioPrefs) => void): () => void {
  audioPrefsListeners.add(listener);
  return () => {
    audioPrefsListeners.delete(listener);
  };
}

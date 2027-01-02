import { AnnouncerMicIcon } from '@/components/announcer-toggle';
import { QRCodeMatrix } from '@/components/qr-code';
import { SpectatorView } from '@/components/spectator-view';
import { TvScreenIcon } from '@/components/ui/room-icons';
import { MIN_BATCH_WORDS, WordBatchForm } from '@/components/word-batch-form';
import {
  announceGameOver,
  announceRoundComplete,
  announceRoundStart,
  announceTeamTurn,
  announceTimesUp,
  preloadRoundTransitionClips,
  setAnnouncerBlocked,
  setAnnouncerEnabled,
  stopAnnouncer,
  unlockAnnouncerAudio,
} from '@/utils/announcer';
import {
  hapticCelebration,
  hapticCorrect,
  hapticCountdownTick,
  hapticPass,
  hapticTap,
  hapticTimesUp,
  setHapticsEnabled,
} from '@/utils/haptics';
import {
  createRoomSocket,
  RoomSocketHandle,
  SocketConnectionStatus,
} from '@/utils/room-socket';
import {
  playCountdownTick,
  playSound,
  playToggleConfirm,
  setSfxEnabled,
  unlockAudio,
} from '@/utils/sound';
import {
  clearGuestDraft,
  clearHostSession,
  generateSubmissionId,
  HostScreen,
  loadAudioPrefs,
  loadGuestDraft,
  loadHostSession,
  ResumableGameScreen,
  saveGuestDraft,
  saveHostSession,
  subscribeAudioPrefs,
} from '@/utils/storage';
import { GamePhase, HostStateUpdate, PublicGameSnapshot, ROUNDS } from '@/utils/types';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect } from '@react-navigation/native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

const APP_ICON = require('@/assets/images/bigbowl.png');

const TIME_LIMIT = 60;
const ROOM_CODE_RE = /^[1-9]\d{3}$/;
const API_BASE = Platform.OS === 'web' ? '' : 'https://bigbowl.superjeffc.com';
const EMPTY_FIVE_INPUTS = ['', '', '', '', ''];

type GuestStage = 'CHECKING' | 'INVALID' | 'ROLE_PICK' | 'FORM' | 'DONE' | 'SPECTATE';
type JoinIntent = 'ASK' | 'FORM' | 'SPECTATE';

// Fisher-Yates Shuffle
function shuffle<T>(array: T[]): T[] {
  const copy = [...array];
  let currentIndex = copy.length;
  while (currentIndex !== 0) {
    const randomIndex = Math.floor(Math.random() * currentIndex);
    currentIndex--;
    [copy[currentIndex], copy[randomIndex]] = [copy[randomIndex], copy[currentIndex]];
  }
  return copy;
}

function getWebUrlParams(): { room: string | null; mode: string | null } {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return { room: null, mode: null };
  }
  try {
    const params = new URLSearchParams(window.location.search);
    const r = params.get('room')?.trim() ?? '';
    const m = params.get('mode')?.trim() ?? null;
    return { room: ROOM_CODE_RE.test(r) ? r : null, mode: m };
  } catch {
    return { room: null, mode: null };
  }
}

function setWebUrlParams(room: string | null, mode?: 'spectate' | null): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (room) {
      url.searchParams.set('room', room);
      if (mode === 'spectate') {
        url.searchParams.set('mode', 'spectate');
      } else {
        url.searchParams.delete('mode');
      }
    } else {
      url.searchParams.delete('room');
      url.searchParams.delete('mode');
    }
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch {
    // Ignore history errors
  }
}

function getJoinUrl(code: string): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/?room=${code}`;
  }
  return `https://bigbowl.superjeffc.com/?room=${code}`;
}

function showAlert(title: string, message: string) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(`${title}\n\n${message}`);
  } else {
    Alert.alert(title, message);
  }
}

export default function App() {
  const router = useRouter();
  const searchParams = useLocalSearchParams<{ room?: string; mode?: string }>();

  const [appIsReady, setAppIsReady] = useState(false);

  // --- HOST & GAMEPLAY STATE ---
  const [screen, setScreen] = useState<HostScreen>('HOME');
  const [roomCode, setRoomCode] = useState<string | null>(null);
  const [hostToken, setHostToken] = useState<string | null>(null);
  const [roomCreatedAt, setRoomCreatedAt] = useState<number | null>(null);
  const [isOfflineRoom, setIsOfflineRoom] = useState(false);
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);
  const [isCreatingTvRoom, setIsCreatingTvRoom] = useState(false);
  const [isClaimingHost, setIsClaimingHost] = useState(false);
  const [isRefreshingRoom, setIsRefreshingRoom] = useState(false);
  const [isStartingGame, setIsStartingGame] = useState(false);
  const [hostSocketStatus, setHostSocketStatus] = useState<SocketConnectionStatus>('connecting');
  const [spectatorCount, setSpectatorCount] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);

  // Host word bank pieces
  const [hostWords, setHostWords] = useState<string[]>([]);
  const [remoteWordCount, setRemoteWordCount] = useState(0);
  const [remoteSubmissions, setRemoteSubmissions] = useState(0);
  const [showHostWordForm, setShowHostWordForm] = useState(false);
  const [hostBatchInputs, setHostBatchInputs] = useState<string[]>([...EMPTY_FIVE_INPUTS]);
  const [hostAddedNotice, setHostAddedNotice] = useState<string | null>(null);

  // Home join code input
  const [joinCodeInput, setJoinCodeInput] = useState('');

  // Finalized gameplay state
  const [words, setWords] = useState<string[]>([]);
  const [activeWords, setActiveWords] = useState<string[]>([]);
  const [team1Score, setTeam1Score] = useState(0);
  const [team2Score, setTeam2Score] = useState(0);
  const [currentTeam, setCurrentTeam] = useState<1 | 2>(1);
  const [roundIndex, setRoundIndex] = useState(0);
  const [currentWord, setCurrentWord] = useState('');
  const [turnCompletedWords, setTurnCompletedWords] = useState<string[]>([]);
  const [turnCompletedWordsTeam, setTurnCompletedWordsTeam] = useState<1 | 2 | null>(null);
  const [turnEndsAt, setTurnEndsAt] = useState<number | null>(null);
  const [timeLeft, setTimeLeft] = useState(TIME_LIMIT);
  const [isTimerRunning, setIsTimerRunning] = useState(false);
  const [pausedScreen, setPausedScreen] = useState<ResumableGameScreen | null>(null);
  const [pausedTimeLeft, setPausedTimeLeft] = useState<number | null>(null);
  const [showRemoveGameConfirm, setShowRemoveGameConfirm] = useState(false);

  // --- GUEST & SPECTATOR FLOW STATE ---
  const [guestRoomCode, setGuestRoomCode] = useState<string | null>(null);
  const [guestStage, setGuestStage] = useState<GuestStage>('CHECKING');
  const [guestHostClaimed, setGuestHostClaimed] = useState(true);
  const [guestErrorMsg, setGuestErrorMsg] = useState<string | null>(null);
  const [guestPreviewWordCount, setGuestPreviewWordCount] = useState(0);
  const [guestPreviewSpectators, setGuestPreviewSpectators] = useState(0);
  const [guestInputs, setGuestInputs] = useState<string[]>([...EMPTY_FIVE_INPUTS]);
  const [guestSubmissionId, setGuestSubmissionId] = useState<string>(() => generateSubmissionId());
  const [guestSubmittedBatches, setGuestSubmittedBatches] = useState(0);
  const [guestSubmittedWordCount, setGuestSubmittedWordCount] = useState(0);
  const [guestLastBatchCount, setGuestLastBatchCount] = useState(0);
  const [isGuestSubmitting, setIsGuestSubmitting] = useState(false);

  // Live spectator socket state
  const [spectatorSnapshot, setSpectatorSnapshot] = useState<PublicGameSnapshot | null>(null);
  const [spectatorStatus, setSpectatorStatus] = useState<SocketConnectionStatus>('connecting');

  // Audio & haptics preferences (persisted in utils/storage.ts)
  const [sfxEnabled, setSfxEnabledState] = useState<boolean>(() => loadAudioPrefs().sfxEnabled);
  const [hapticsEnabled, setHapticsEnabledState] = useState<boolean>(
    () => loadAudioPrefs().hapticsEnabled
  );
  const [announcerEnabled, setAnnouncerEnabledState] = useState<boolean>(
    () => loadAudioPrefs().announcerEnabled
  );

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastTickSecondRef = useRef<number | null>(null);
  const hostSocketRef = useRef<RoomSocketHandle | null>(null);
  const lastBroadcastKeyRef = useRef<string>('');
  const lastDeepLinkKeyRef = useRef<string | null>(null);
  const hydratedRef = useRef(false);
  const announcerEnabledRef = useRef(announcerEnabled);
  announcerEnabledRef.current = announcerEnabled;
  const sfxEnabledRef = useRef(sfxEnabled);
  sfxEnabledRef.current = sfxEnabled;
  const currentTeamRef = useRef<1 | 2>(currentTeam);
  currentTeamRef.current = currentTeam;

  useEffect(() => {
    return subscribeAudioPrefs((prefs) => {
      setSfxEnabledState(prefs.sfxEnabled);
      setHapticsEnabledState(prefs.hapticsEnabled);
      setAnnouncerEnabledState(prefs.announcerEnabled);
    });
  }, []);

  useEffect(() => {
    return () => {
      stopAnnouncer();
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      return () => {
        stopAnnouncer();
      };
    }, [])
  );

  // Hard gate: never allow announcer audio during GAMEPLAY, HOME, LOBBY, or HOW_TO
  useEffect(() => {
    if (guestRoomCode !== null) return;
    const isTransitionScreen =
      screen === 'TURN_START' ||
      screen === 'TIMES_UP' ||
      screen === 'ROUND_OVER' ||
      screen === 'GAME_OVER';
    setAnnouncerBlocked(!isTransitionScreen);
  }, [guestRoomCode, screen]);

  useEffect(() => {
    if (
      guestRoomCode === null &&
      announcerEnabled &&
      (screen === 'TURN_START' || screen === 'TIMES_UP' || screen === 'ROUND_OVER')
    ) {
      preloadRoundTransitionClips(roundIndex);
    }
  }, [guestRoomCode, announcerEnabled, screen, roundIndex]);

  const handleToggleSfx = useCallback(() => {
    const next = !sfxEnabled;
    setSfxEnabledState(next);
    setSfxEnabled(next);
    if (next) {
      playToggleConfirm('host');
    }
    hapticTap();
  }, [sfxEnabled]);

  const handleToggleHaptics = useCallback(() => {
    const next = !hapticsEnabled;
    setHapticsEnabledState(next);
    setHapticsEnabled(next);
    if (next) {
      hapticCorrect();
    }
  }, [hapticsEnabled]);

  const handleToggleAnnouncer = useCallback(() => {
    const next = !announcerEnabled;
    announcerEnabledRef.current = next;
    setAnnouncerEnabledState(next);
    setAnnouncerEnabled(next);
    if (next) {
      unlockAnnouncerAudio();
    } else {
      stopAnnouncer();
    }
    hapticTap();
  }, [announcerEnabled]);

  const totalLobbyWords = remoteWordCount + hostWords.length;

  // --- HOST ROOM STATUS FETCH (FALLBACK / MANUAL REFRESH) ---
  const refreshRoomStatus = useCallback(async (codeToCheck: string, isInitialRestore = false) => {
    setIsRefreshingRoom(true);
    try {
      hostSocketRef.current?.requestRefresh();
      const res = await fetch(`${API_BASE}/api/rooms/${codeToCheck}`);
      if (res.status === 404) {
        if (isInitialRestore) {
          clearHostSession();
          setRoomCode(null);
          setHostToken(null);
          setRoomCreatedAt(null);
          setIsOfflineRoom(false);
          setHostWords([]);
          setRemoteWordCount(0);
          setRemoteSubmissions(0);
          setSpectatorCount(0);
          setPausedScreen(null);
          setPausedTimeLeft(null);
          setScreen('HOME');
        } else {
          showAlert(
            'Room Expired',
            'The room timer expired. Any words added on this phone are still saved locally.'
          );
          setIsOfflineRoom(true);
          setRoomCode(null);
          setHostToken(null);
        }
        return;
      }
      if (!res.ok) return;

      const data = (await res.json()) as Partial<PublicGameSnapshot> & { wordCount?: number };
      if (typeof data.remoteWordCount === 'number') {
        setRemoteWordCount(data.remoteWordCount);
      } else if (typeof data.wordCount === 'number') {
        setRemoteWordCount(data.wordCount);
      }
      if (typeof data.submissions === 'number') {
        setRemoteSubmissions(data.submissions);
      }
      if (typeof data.spectatorCount === 'number') {
        setSpectatorCount(data.spectatorCount);
      }
      if (typeof data.createdAt === 'number') {
        setRoomCreatedAt(data.createdAt);
      }
    } catch {
      // Ignore transient network hiccups
    } finally {
      setIsRefreshingRoom(false);
    }
  }, []);

  const closeRemoteRoom = useCallback((codeToClose: string | null, tokenToUse: string | null) => {
    if (!codeToClose || !tokenToUse) return;
    void fetch(`${API_BASE}/api/rooms/${codeToClose}/close`, {
      method: 'POST',
      headers: { 'X-Host-Token': tokenToUse },
    }).catch(() => {
      // Ignore cleanup failures
    });
  }, []);

  const hasSavedResumableGame = useCallback(() => {
    if (
      pausedScreen === 'LOBBY' &&
      (Boolean(roomCode && !isOfflineRoom) || hostWords.length > 0)
    ) {
      return true;
    }
    if (pausedScreen !== null && pausedScreen !== 'LOBBY' && words.length >= MIN_BATCH_WORDS) {
      return true;
    }
    const saved = loadHostSession();
    if (!saved) {
      return false;
    }
    const isLobbySession =
      saved.screen === 'LOBBY' || (saved.screen === 'HOME' && saved.pausedScreen === 'LOBBY');
    if (isLobbySession) {
      const isExpired =
        !saved.isOfflineRoom &&
        saved.roomCreatedAt !== null &&
        Date.now() - saved.roomCreatedAt >= 3600_000;
      const hasOpenLobby =
        (!saved.isOfflineRoom && Boolean(saved.roomCode)) || saved.hostWords.length > 0;
      return !isExpired && hasOpenLobby;
    }
    if (saved.words.length < MIN_BATCH_WORDS) {
      return false;
    }
    return (
      saved.pausedScreen !== null ||
      saved.screen === 'TURN_START' ||
      saved.screen === 'GAMEPLAY' ||
      saved.screen === 'TIMES_UP' ||
      saved.screen === 'ROUND_OVER'
    );
  }, [hostWords.length, isOfflineRoom, pausedScreen, roomCode, words.length]);

  const claimHostForRoom = useCallback(
    async (targetCode: string): Promise<'claimed' | 'already_claimed' | 'expired' | 'error'> => {
      setIsClaimingHost(true);
      try {
        const res = await fetch(`${API_BASE}/api/rooms/${targetCode}/claim-host`, {
          method: 'POST',
        });

        if (res.status === 404) {
          return 'expired';
        }
        if (res.status === 409) {
          return 'already_claimed';
        }
        if (!res.ok) {
          return 'error';
        }

        const data = (await res.json()) as {
          claimed?: boolean;
          code?: string;
          hostToken?: string;
          createdAt?: number;
          snapshot?: PublicGameSnapshot;
        };

        if (!data.claimed || !data.code || !data.hostToken) {
          return 'already_claimed';
        }

        const prevSession = loadHostSession();
        const prevRoomCode = roomCode ?? prevSession?.roomCode ?? null;
        const prevHostToken = hostToken ?? prevSession?.hostToken ?? null;
        if (prevRoomCode && prevRoomCode !== data.code && prevHostToken) {
          closeRemoteRoom(prevRoomCode, prevHostToken);
        }

        stopAnnouncer();
        setAnnouncerBlocked(true);
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        lastTickSecondRef.current = null;
        hostSocketRef.current?.close();
        hostSocketRef.current = null;
        clearHostSession();
        lastBroadcastKeyRef.current = '';

        const snap = data.snapshot;
        setShowRemoveGameConfirm(false);
        setRoomCode(data.code);
        setHostToken(data.hostToken);
        setRoomCreatedAt(data.createdAt || snap?.createdAt || Date.now());
        setIsOfflineRoom(false);
        setHostWords([]);
        setRemoteWordCount(snap?.remoteWordCount ?? 0);
        setRemoteSubmissions(snap?.submissions ?? 0);
        setSpectatorCount(snap?.spectatorCount ?? 0);
        setShowHostWordForm(false);
        setHostBatchInputs([...EMPTY_FIVE_INPUTS]);
        setHostAddedNotice(
          `You're the Host for Room ${data.code}! Add words and tap Start Game when ready.`
        );
        setWords([]);
        setActiveWords([]);
        setCurrentWord('');
        setTurnCompletedWords([]);
        setTurnCompletedWordsTeam(null);
        setTurnEndsAt(null);
        setTimeLeft(TIME_LIMIT);
        setIsTimerRunning(false);
        setTeam1Score(0);
        setTeam2Score(0);
        setCurrentTeam(1);
        setRoundIndex(0);
        setPausedScreen(null);
        setPausedTimeLeft(null);

        lastDeepLinkKeyRef.current = null;
        setWebUrlParams(null, null);
        if (searchParams.room) {
          router.replace('/');
        }
        setGuestRoomCode(null);
        setSpectatorSnapshot(null);
        setGuestErrorMsg(null);
        setGuestHostClaimed(true);
        setJoinCodeInput('');
        setScreen('LOBBY');
        hapticCorrect();

        return 'claimed';
      } catch {
        return 'error';
      } finally {
        setIsClaimingHost(false);
      }
    },
    [closeRemoteRoom, hostToken, roomCode, router, searchParams.room]
  );

  // --- GUEST / SPECTATOR ENTRY ---
  const enterGuestRoom = useCallback(
    async (targetCode: string, intent: JoinIntent = 'ASK') => {
      stopAnnouncer();
      const cleanCode = targetCode.trim();
      if (!ROOM_CODE_RE.test(cleanCode)) {
        showAlert('Invalid Room Code', 'Please enter a valid 4-digit room code (1000–9999).');
        return;
      }

      setGuestRoomCode(cleanCode);
      setGuestErrorMsg(null);
      setGuestHostClaimed(true);
      setSpectatorSnapshot(null);
      setSpectatorStatus('connecting');
      setGuestStage('CHECKING');

      const savedDraft = loadGuestDraft(cleanCode);
      let hasTypedDraft = false;
      if (savedDraft) {
        setGuestInputs(savedDraft.inputs);
        setGuestSubmissionId(savedDraft.submissionId);
        setGuestSubmittedBatches(savedDraft.submittedBatches);
        setGuestSubmittedWordCount(savedDraft.submittedWordCount);
        hasTypedDraft = savedDraft.inputs.some((w) => w.trim().length > 0);
      } else {
        setGuestInputs([...EMPTY_FIVE_INPUTS]);
        setGuestSubmissionId(generateSubmissionId());
        setGuestSubmittedBatches(0);
        setGuestSubmittedWordCount(0);
      }

      try {
        const res = await fetch(`${API_BASE}/api/rooms/${cleanCode}/exists`);
        if (res.status === 404) {
          setGuestStage('INVALID');
          setGuestErrorMsg(`Room ${cleanCode} was not found or has expired.`);
          return;
        }
        if (!res.ok) {
          setGuestStage('INVALID');
          setGuestErrorMsg(
            'Could not verify room status. Please check your connection and try again.'
          );
          return;
        }

        const data = (await res.json()) as {
          phase?: GamePhase;
          hostClaimed?: boolean;
          wordCount?: number;
          spectatorCount?: number;
        };
        const phase: GamePhase = data.phase ?? 'LOBBY';
        const hostClaimed = typeof data.hostClaimed === 'boolean' ? data.hostClaimed : true;
        setGuestHostClaimed(hostClaimed);
        setGuestPreviewWordCount(typeof data.wordCount === 'number' ? data.wordCount : 0);
        setGuestPreviewSpectators(
          typeof data.spectatorCount === 'number' ? data.spectatorCount : 0
        );

        // If the game already started or user explicitly chose Spectate, open Live Spectator View
        if (phase !== 'LOBBY' || intent === 'SPECTATE') {
          setWebUrlParams(cleanCode, 'spectate');
          setGuestStage('SPECTATE');
          return;
        }

        // Unclaimed TV room: first player to join automatically becomes Host (unless they have a paused local game)
        if (!hostClaimed) {
          if (!hasSavedResumableGame()) {
            const claimResult = await claimHostForRoom(cleanCode);
            if (claimResult === 'claimed') {
              return;
            }
            if (claimResult === 'expired') {
              setGuestStage('INVALID');
              setGuestErrorMsg(`Room ${cleanCode} was not found or has expired.`);
              return;
            }
            if (claimResult === 'already_claimed') {
              setGuestHostClaimed(true);
            } else {
              setWebUrlParams(cleanCode, null);
              setGuestStage('ROLE_PICK');
              return;
            }
          } else {
            setWebUrlParams(cleanCode, null);
            setGuestStage('ROLE_PICK');
            return;
          }
        }

        if (intent === 'FORM' || hasTypedDraft) {
          setWebUrlParams(cleanCode, null);
          setGuestStage('FORM');
          return;
        }

        setWebUrlParams(cleanCode, null);
        setGuestStage('ROLE_PICK');
      } catch {
        setGuestStage('INVALID');
        setGuestErrorMsg('Network error while connecting to room. Please try again.');
      }
    },
    [claimHostForRoom, hasSavedResumableGame]
  );

  const createTvRoom = useCallback(async () => {
    unlockAudio();
    hapticTap();
    stopAnnouncer();
    setIsCreatingTvRoom(true);
    try {
      const res = await fetch(`${API_BASE}/api/rooms`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'tv' }),
      });
      if (!res.ok) {
        throw new Error('TV room creation failed');
      }
      const data = (await res.json()) as { code?: string };
      if (!data.code || !ROOM_CODE_RE.test(data.code)) {
        throw new Error('Invalid room code received');
      }

      lastDeepLinkKeyRef.current = `${data.code}:spectate`;
      setWebUrlParams(data.code, 'spectate');
      setGuestRoomCode(data.code);
      setGuestErrorMsg(null);
      setGuestHostClaimed(false);
      setSpectatorSnapshot(null);
      setSpectatorStatus('connecting');
      setGuestStage('SPECTATE');
    } catch {
      showAlert(
        'Connection Error',
        'Could not open a TV room right now. Please check your internet connection and try again.'
      );
    } finally {
      setIsCreatingTvRoom(false);
    }
  }, []);

  const handleManualClaimHost = useCallback(() => {
    if (!guestRoomCode || isClaimingHost) return;
    unlockAudio();
    hapticTap();

    const executeClaim = async () => {
      const result = await claimHostForRoom(guestRoomCode);
      if (result === 'already_claimed') {
        setGuestHostClaimed(true);
        showAlert(
          'Host Already Joined',
          `Another player already joined as Host for Room ${guestRoomCode}. You can still add words or spectate!`
        );
      } else if (result === 'expired') {
        setGuestStage('INVALID');
        setGuestErrorMsg(`Room ${guestRoomCode} was not found or has expired.`);
      } else if (result === 'error') {
        showAlert(
          'Connection Error',
          'Could not claim host right now. Please check your connection and try again.'
        );
      }
    };

    if (hasSavedResumableGame()) {
      const msg = `Become Host for Room ${guestRoomCode}? Your paused local game will be replaced.`;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (!window.confirm(msg)) return;
        void executeClaim();
      } else {
        Alert.alert('Replace Game in Progress?', msg, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Join as Host',
            style: 'destructive',
            onPress: () => {
              void executeClaim();
            },
          },
        ]);
      }
      return;
    }

    void executeClaim();
  }, [claimHostForRoom, guestRoomCode, hasSavedResumableGame, isClaimingHost]);

  const switchGuestToSpectate = useCallback(() => {
    if (!guestRoomCode) return;
    unlockAudio();
    hapticTap();
    setWebUrlParams(guestRoomCode, 'spectate');
    setGuestStage('SPECTATE');
  }, [guestRoomCode]);

  const switchGuestToForm = useCallback(() => {
    if (!guestRoomCode) return;
    unlockAudio();
    hapticTap();
    setWebUrlParams(guestRoomCode, null);
    setGuestStage('FORM');
  }, [guestRoomCode]);

  const exitGuestRoom = useCallback(() => {
    stopAnnouncer();
    lastDeepLinkKeyRef.current = null;
    setWebUrlParams(null, null);
    if (searchParams.room) {
      router.replace('/');
    }
    setGuestRoomCode(null);
    setGuestHostClaimed(true);
    setSpectatorSnapshot(null);
    setGuestErrorMsg(null);
    setJoinCodeInput('');
  }, [router, searchParams.room]);

  // --- INITIAL BOOT & LOCALSTORAGE HYDRATION ---
  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.title = 'Big Bowl | Word Party Game';
    }

    const webParams = getWebUrlParams();
    const paramRoom =
      typeof searchParams.room === 'string' && ROOM_CODE_RE.test(searchParams.room.trim())
        ? searchParams.room.trim()
        : webParams.room;
    const paramMode =
      typeof searchParams.mode === 'string' ? searchParams.mode.trim() : webParams.mode;
    lastDeepLinkKeyRef.current = paramRoom ? `${paramRoom}:${paramMode ?? ''}` : null;

    const savedHost = loadHostSession();

    // If opened via QR link (?room=4829) and this browser isn't already hosting that exact room, open Guest/Spectator flow
    if (paramRoom && savedHost?.roomCode !== paramRoom) {
      hydratedRef.current = true;
      setAppIsReady(true);
      void enterGuestRoom(paramRoom, paramMode === 'spectate' ? 'SPECTATE' : 'ASK');
      return;
    }

    if (savedHost) {
      if (paramRoom && savedHost.roomCode === paramRoom) {
        setWebUrlParams(null, null);
      }

      const targetScreen: ResumableGameScreen | null =
        savedHost.screen === 'HOME'
          ? savedHost.pausedScreen
          : savedHost.screen === 'LOBBY' ||
              savedHost.screen === 'TURN_START' ||
              savedHost.screen === 'GAMEPLAY' ||
              savedHost.screen === 'TIMES_UP' ||
              savedHost.screen === 'ROUND_OVER'
            ? savedHost.screen
            : null;

      if (targetScreen === 'LOBBY') {
        const isExpired =
          !savedHost.isOfflineRoom &&
          savedHost.roomCreatedAt !== null &&
          Date.now() - savedHost.roomCreatedAt >= 3600_000;
        const hasOpenLobby =
          (!savedHost.isOfflineRoom && Boolean(savedHost.roomCode)) ||
          savedHost.hostWords.length > 0;

        if (!isExpired && hasOpenLobby) {
          setRoomCode(savedHost.roomCode);
          setHostToken(savedHost.hostToken);
          setRoomCreatedAt(savedHost.roomCreatedAt);
          setIsOfflineRoom(savedHost.isOfflineRoom);
          setHostWords(savedHost.hostWords);
          setRemoteWordCount(savedHost.remoteWordCount);
          setRemoteSubmissions(savedHost.remoteSubmissions);
          setPausedScreen('LOBBY');
          setPausedTimeLeft(null);
          setScreen('HOME');

          if (savedHost.roomCode && !savedHost.isOfflineRoom) {
            void refreshRoomStatus(savedHost.roomCode, true);
          }
        } else {
          clearHostSession();
        }
      } else if (targetScreen !== null && savedHost.words.length >= MIN_BATCH_WORDS) {
        setRoomCode(savedHost.roomCode);
        setHostToken(savedHost.hostToken);
        setRoomCreatedAt(savedHost.roomCreatedAt);
        setIsOfflineRoom(savedHost.isOfflineRoom);
        setHostWords(savedHost.hostWords);
        setWords(savedHost.words);
        setActiveWords(savedHost.activeWords);
        setCurrentWord(savedHost.currentWord);
        setTurnCompletedWords(savedHost.turnCompletedWords);
        setTurnCompletedWordsTeam(savedHost.turnCompletedWordsTeam);
        setTeam1Score(savedHost.team1Score);
        setTeam2Score(savedHost.team2Score);
        setCurrentTeam(savedHost.currentTeam);
        setRoundIndex(savedHost.roundIndex);
        setTurnEndsAt(null);
        setIsTimerRunning(false);

        if (targetScreen === 'GAMEPLAY') {
          const remaining =
            savedHost.screen === 'HOME'
              ? (savedHost.pausedTimeLeft ?? TIME_LIMIT)
              : savedHost.turnEndsAt
                ? Math.ceil((savedHost.turnEndsAt - Date.now()) / 1000)
                : (savedHost.pausedTimeLeft ?? 0);

          if (remaining > 0) {
            setPausedScreen('GAMEPLAY');
            setPausedTimeLeft(remaining);
            setTimeLeft(remaining);
          } else {
            setPausedScreen('TIMES_UP');
            setPausedTimeLeft(null);
            setTimeLeft(0);
          }
        } else {
          setPausedScreen(targetScreen);
          setPausedTimeLeft(null);
          setTimeLeft(TIME_LIMIT);
        }

        setScreen('HOME');
      } else {
        clearHostSession();
      }
    }

    hydratedRef.current = true;
    setAppIsReady(true);
    // Run once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Watch deep-link param changes after mount
  useEffect(() => {
    if (!hydratedRef.current) return;
    const paramRoom =
      typeof searchParams.room === 'string' && ROOM_CODE_RE.test(searchParams.room.trim())
        ? searchParams.room.trim()
        : null;
    const deepLinkKey = paramRoom ? `${paramRoom}:${searchParams.mode ?? ''}` : null;
    if (!deepLinkKey || deepLinkKey === lastDeepLinkKeyRef.current) return;
    lastDeepLinkKeyRef.current = deepLinkKey;

    if (paramRoom && paramRoom !== guestRoomCode && paramRoom !== roomCode) {
      const intent: JoinIntent = searchParams.mode === 'spectate' ? 'SPECTATE' : 'ASK';
      void enterGuestRoom(paramRoom, intent);
    }
  }, [searchParams.room, searchParams.mode, guestRoomCode, roomCode, enterGuestRoom]);

  // --- PERSIST HOST STATE TO LOCALSTORAGE ---
  useEffect(() => {
    if (!hydratedRef.current || guestRoomCode !== null) return;

    const hasPausedLobbyOnHome =
      screen === 'HOME' &&
      pausedScreen === 'LOBBY' &&
      (Boolean(roomCode && !isOfflineRoom) || hostWords.length > 0);
    const hasPausedGameOnHome =
      screen === 'HOME' &&
      pausedScreen !== null &&
      pausedScreen !== 'LOBBY' &&
      words.length >= MIN_BATCH_WORDS;

    if ((screen === 'HOME' && !hasPausedLobbyOnHome && !hasPausedGameOnHome) || screen === 'HOW_TO') {
      return;
    }

    saveHostSession({
      screen,
      pausedScreen,
      pausedTimeLeft,
      roomCode,
      hostToken,
      roomCreatedAt,
      isOfflineRoom,
      hostWords,
      remoteWordCount,
      remoteSubmissions,
      words,
      activeWords,
      currentWord,
      turnCompletedWords,
      turnCompletedWordsTeam,
      turnEndsAt,
      team1Score,
      team2Score,
      currentTeam,
      roundIndex,
      updatedAt: Date.now(),
    });
  }, [
    guestRoomCode,
    screen,
    pausedScreen,
    pausedTimeLeft,
    roomCode,
    hostToken,
    roomCreatedAt,
    isOfflineRoom,
    hostWords,
    remoteWordCount,
    remoteSubmissions,
    words,
    activeWords,
    currentWord,
    turnCompletedWords,
    turnCompletedWordsTeam,
    turnEndsAt,
    team1Score,
    team2Score,
    currentTeam,
    roundIndex,
  ]);

  // --- PERSIST GUEST DRAFT TO LOCALSTORAGE ---
  useEffect(() => {
    if (!guestRoomCode || guestStage !== 'FORM') return;
    saveGuestDraft(guestRoomCode, {
      inputs: guestInputs,
      submissionId: guestSubmissionId,
      submittedBatches: guestSubmittedBatches,
      submittedWordCount: guestSubmittedWordCount,
      updatedAt: Date.now(),
    });
  }, [
    guestRoomCode,
    guestStage,
    guestInputs,
    guestSubmissionId,
    guestSubmittedBatches,
    guestSubmittedWordCount,
  ]);

  // --- HOST LIVE WEBSOCKET (INSTANT LOBBY UPDATES & STATE BROADCAST CHANNEL) ---
  const isHostRoomActive =
    guestRoomCode === null &&
    Boolean(roomCode) &&
    Boolean(hostToken) &&
    !isOfflineRoom &&
    (screen !== 'HOME' || pausedScreen !== null);

  useEffect(() => {
    if (!isHostRoomActive || !roomCode || !hostToken) {
      hostSocketRef.current?.close();
      hostSocketRef.current = null;
      return;
    }

    const handle = createRoomSocket({
      roomCode,
      role: 'host',
      hostToken,
      onSnapshot: (snap) => {
        setRemoteWordCount(snap.remoteWordCount);
        setRemoteSubmissions(snap.submissions);
        setSpectatorCount(snap.spectatorCount);
        setRoomCreatedAt(snap.createdAt);
      },
      onStatusChange: (status) => {
        setHostSocketStatus(status);
      },
      onExpired: () => {
        setSpectatorCount(0);
      },
    });

    hostSocketRef.current = handle;
    return () => {
      handle.close();
      if (hostSocketRef.current === handle) {
        hostSocketRef.current = null;
      }
    };
  }, [isHostRoomActive, roomCode, hostToken]);

  // --- HOST PUBLIC STATE BROADCAST TO SPECTATORS (ACTIVE/UPCOMING WORDS NEVER SENT) ---
  useEffect(() => {
    if (!hydratedRef.current || !isHostRoomActive || !roomCode || !hostToken) return;

    let phase: GamePhase;
    if (screen === 'HOME' && pausedScreen === 'LOBBY') {
      phase = 'LOBBY';
    } else if (screen === 'HOME' && pausedScreen !== null) {
      phase = 'PAUSED';
    } else if (
      screen === 'LOBBY' ||
      screen === 'TURN_START' ||
      screen === 'GAMEPLAY' ||
      screen === 'TIMES_UP' ||
      screen === 'ROUND_OVER' ||
      screen === 'GAME_OVER'
    ) {
      phase = screen;
    } else {
      return;
    }

    const payload: HostStateUpdate = {
      phase,
      hostWordCount: hostWords.length,
      totalWords: phase === 'LOBBY' ? remoteWordCount + hostWords.length : words.length,
      wordsRemaining: phase === 'LOBBY' ? remoteWordCount + hostWords.length : activeWords.length,
      roundIndex,
      team1Score,
      team2Score,
      currentTeam,
      turnEndsAt: phase === 'GAMEPLAY' ? turnEndsAt : null,
      pausedTimeLeft: phase === 'PAUSED' ? pausedTimeLeft : null,
      turnCompletedWords:
        phase === 'LOBBY' || phase === 'GAME_OVER' ? [] : turnCompletedWords,
      turnCompletedWordsTeam:
        phase === 'LOBBY' || phase === 'GAME_OVER' || turnCompletedWords.length === 0
          ? null
          : turnCompletedWordsTeam,
    };

    const dedupeKey = `${roomCode}|${JSON.stringify(payload)}`;
    if (dedupeKey === lastBroadcastKeyRef.current) return;
    lastBroadcastKeyRef.current = dedupeKey;

    const sentViaWs = hostSocketRef.current?.sendState(payload) ?? false;
    if (!sentViaWs) {
      void fetch(`${API_BASE}/api/rooms/${roomCode}/state`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Host-Token': hostToken,
        },
        body: JSON.stringify(payload),
      }).catch(() => {
        // Ignore offline errors; local gameplay remains unaffected
      });
    }
  }, [
    isHostRoomActive,
    roomCode,
    hostToken,
    screen,
    pausedScreen,
    pausedTimeLeft,
    hostWords.length,
    remoteWordCount,
    words.length,
    activeWords.length,
    roundIndex,
    team1Score,
    team2Score,
    currentTeam,
    turnEndsAt,
    turnCompletedWords,
    turnCompletedWordsTeam,
  ]);

  // --- SPECTATOR LIVE WEBSOCKET ---
  useEffect(() => {
    if (!guestRoomCode || guestStage !== 'SPECTATE') {
      return;
    }

    const handle = createRoomSocket({
      roomCode: guestRoomCode,
      role: 'spectator',
      onSnapshot: (snap) => {
        setSpectatorSnapshot(snap);
      },
      onStatusChange: (status) => {
        setSpectatorStatus(status);
      },
      onExpired: () => {
        setSpectatorStatus('expired');
      },
    });

    return () => {
      handle.close();
    };
  }, [guestRoomCode, guestStage]);

  // --- WALL-CLOCK TURN COUNTDOWN TIMER ---
  useEffect(() => {
    if (!isTimerRunning || !turnEndsAt) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((turnEndsAt - Date.now()) / 1000));
      setTimeLeft(remaining);

      const prevSecond = lastTickSecondRef.current;
      if (prevSecond === null || remaining < prevSecond) {
        lastTickSecondRef.current = remaining;
        if (remaining === 10) {
          playSound('warning10s');
          hapticCountdownTick();
        } else if (remaining >= 1 && remaining <= 5) {
          playCountdownTick(remaining);
          hapticCountdownTick();
        } else if (remaining === 0) {
          playSound('timesUp');
          hapticTimesUp();
        }
      }

      if (remaining <= 0) {
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setIsTimerRunning(false);
        setTurnEndsAt(null);
        setScreen('TIMES_UP');
        setAnnouncerBlocked(false);
        if (announcerEnabledRef.current) {
          const nextTeam: 1 | 2 = currentTeamRef.current === 1 ? 2 : 1;
          announceTimesUp(nextTeam, sfxEnabledRef.current ? 380 : 0);
        }
      }
    };

    tick();
    timerRef.current = setInterval(tick, 250);

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isTimerRunning, turnEndsAt]);

  // --- HOST ACTIONS ---
  const resetGame = useCallback(() => {
    stopAnnouncer();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    lastTickSecondRef.current = null;
    hostSocketRef.current?.close();
    hostSocketRef.current = null;
    closeRemoteRoom(roomCode, hostToken);
    clearHostSession();
    lastBroadcastKeyRef.current = '';
    setShowRemoveGameConfirm(false);
    setRoomCode(null);
    setHostToken(null);
    setRoomCreatedAt(null);
    setIsOfflineRoom(false);
    setSpectatorCount(0);
    setHostWords([]);
    setRemoteWordCount(0);
    setRemoteSubmissions(0);
    setShowHostWordForm(false);
    setHostBatchInputs([...EMPTY_FIVE_INPUTS]);
    setHostAddedNotice(null);
    setWords([]);
    setActiveWords([]);
    setCurrentWord('');
    setTurnCompletedWords([]);
    setTurnCompletedWordsTeam(null);
    setTurnEndsAt(null);
    setTimeLeft(TIME_LIMIT);
    setIsTimerRunning(false);
    setTeam1Score(0);
    setTeam2Score(0);
    setCurrentTeam(1);
    setRoundIndex(0);
    setPausedScreen(null);
    setPausedTimeLeft(null);
    setScreen('HOME');
  }, [closeRemoteRoom, roomCode, hostToken]);

  const createNewGameLobby = async () => {
    setAnnouncerBlocked(true);
    closeRemoteRoom(roomCode, hostToken);
    clearHostSession();
    lastBroadcastKeyRef.current = '';
    setShowRemoveGameConfirm(false);
    setPausedScreen(null);
    setPausedTimeLeft(null);
    setTurnCompletedWords([]);
    setTurnCompletedWordsTeam(null);
    setIsCreatingRoom(true);
    setHostWords([]);
    setRemoteWordCount(0);
    setRemoteSubmissions(0);
    setSpectatorCount(0);
    setHostBatchInputs([...EMPTY_FIVE_INPUTS]);
    setHostAddedNotice(null);
    setShowHostWordForm(false);

    try {
      const res = await fetch(`${API_BASE}/api/rooms`, { method: 'POST' });
      if (!res.ok) throw new Error('Room creation failed');
      const data = (await res.json()) as {
        code: string;
        hostToken: string;
        createdAt: number;
      };
      const now = data.createdAt || Date.now();
      setRoomCode(data.code);
      setHostToken(data.hostToken);
      setRoomCreatedAt(now);
      setIsOfflineRoom(false);
      setScreen('LOBBY');
    } catch {
      setRoomCode(null);
      setHostToken(null);
      setRoomCreatedAt(Date.now());
      setIsOfflineRoom(true);
      setShowHostWordForm(true);
      setScreen('LOBBY');
    } finally {
      setIsCreatingRoom(false);
    }
  };

  const handleCopyJoinLink = async () => {
    if (!roomCode) return;
    const link = getJoinUrl(roomCode);
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(link);
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
        return;
      }
    } catch {
      // Fallback alert
    }
    showAlert('Join Link', link);
  };

  const handleHostAddBatch = (validWords: string[]) => {
    unlockAudio();
    playSound('wordsAdded');
    hapticCorrect();
    setHostWords((prev) => [...prev, ...validWords]);
    setHostBatchInputs([...EMPTY_FIVE_INPUTS]);
    setShowHostWordForm(false);
    setHostAddedNotice(`Added ${validWords.length} words on this phone!`);
  };

  const startGame = async () => {
    unlockAudio();
    if (announcerEnabledRef.current) {
      unlockAnnouncerAudio();
    }
    hapticTap();
    setIsStartingGame(true);
    try {
      let fetchedRemoteWords: string[] = [];

      if (roomCode && hostToken && !isOfflineRoom) {
        try {
          const res = await fetch(`${API_BASE}/api/rooms/${roomCode}/words`, {
            headers: { 'X-Host-Token': hostToken },
          });
          if (res.ok) {
            const data = (await res.json()) as {
              words?: string[];
              submissions?: number;
            };
            if (Array.isArray(data.words)) {
              fetchedRemoteWords = data.words;
              setRemoteWordCount(data.words.length);
            }
            if (typeof data.submissions === 'number') {
              setRemoteSubmissions(data.submissions);
            }
          } else if (res.status === 404 && hostWords.length < MIN_BATCH_WORDS) {
            showAlert(
              'Room Expired',
              'This room expired after 1 hour. Please start a new room or add at least 5 words on this phone.'
            );
            return;
          }
        } catch {
          if (hostWords.length < MIN_BATCH_WORDS) {
            showAlert(
              'Connection Error',
              'Could not fetch submitted words from the room. Please check your connection and try again.'
            );
            return;
          }
        }
      }

      const combinedWords = [...fetchedRemoteWords, ...hostWords];
      if (combinedWords.length < MIN_BATCH_WORDS) {
        showAlert(
          'Not enough words',
          `Need at least ${MIN_BATCH_WORDS} words in the bowl to start (currently ${combinedWords.length}).`
        );
        return;
      }

      const shuffled = shuffle(combinedWords);
      setWords(combinedWords);
      setActiveWords(shuffled);
      setTurnCompletedWords([]);
      setTurnCompletedWordsTeam(null);
      setRoundIndex(0);
      setTeam1Score(0);
      setTeam2Score(0);
      setCurrentTeam(1);
      setTurnEndsAt(null);
      setPausedScreen(null);
      setPausedTimeLeft(null);
      setScreen('TURN_START');
      setAnnouncerBlocked(false);
      if (announcerEnabledRef.current) {
        announceRoundStart(0, 1);
      }
    } finally {
      setIsStartingGame(false);
    }
  };

  const handleNewGamePress = () => {
    unlockAudio();
    hapticTap();
    const hasOpenLobby =
      pausedScreen === 'LOBBY' && (Boolean(roomCode && !isOfflineRoom) || hostWords.length > 0);
    const hasActivePausedGame =
      pausedScreen !== null && pausedScreen !== 'LOBBY' && words.length >= MIN_BATCH_WORDS;

    if (hasOpenLobby || hasActivePausedGame) {
      const msg = hasOpenLobby
        ? roomCode && !isOfflineRoom
          ? `Start a new game? Your open lobby (Room ${roomCode}) will be closed.`
          : 'Start a new game? Your saved offline lobby words will be replaced.'
        : `Start a new game? Your paused game in Round ${roundIndex + 1} will be replaced.`;

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (!window.confirm(msg)) return;
        void createNewGameLobby();
      } else {
        Alert.alert('Replace Game in Progress?', msg, [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Start New Game',
            style: 'destructive',
            onPress: () => {
              void createNewGameLobby();
            },
          },
        ]);
      }
      return;
    }
    void createNewGameLobby();
  };

  const handleQuitGame = () => {
    stopAnnouncer();
    hapticTap();
    const activeGameScreen: ResumableGameScreen =
      screen === 'GAMEPLAY' || screen === 'TIMES_UP' || screen === 'ROUND_OVER'
        ? screen
        : 'TURN_START';

    const frozenSeconds =
      activeGameScreen === 'GAMEPLAY'
        ? Math.max(1, turnEndsAt ? Math.ceil((turnEndsAt - Date.now()) / 1000) : timeLeft)
        : null;

    if (activeGameScreen === 'GAMEPLAY') {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setIsTimerRunning(false);
      setTurnEndsAt(null);
      if (frozenSeconds !== null) {
        setPausedTimeLeft(frozenSeconds);
        setTimeLeft(frozenSeconds);
      }
    }

    const confirmQuit = () => {
      stopAnnouncer();
      setPausedScreen(activeGameScreen);
      setPausedTimeLeft(frozenSeconds);
      setScreen('HOME');
    };

    const cancelQuit = () => {
      if (activeGameScreen === 'GAMEPLAY' && frozenSeconds !== null) {
        unlockAudio();
        lastTickSecondRef.current = Math.min(
          lastTickSecondRef.current ?? frozenSeconds,
          frozenSeconds
        );
        setPausedTimeLeft(null);
        setTurnEndsAt(Date.now() + frozenSeconds * 1000);
        setTimeLeft(frozenSeconds);
        setIsTimerRunning(true);
      }
    };

    const message =
      'Return to the Home screen? Your game progress will be saved so you can resume anytime.';

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(message)) {
        confirmQuit();
      } else {
        cancelQuit();
      }
    } else {
      Alert.alert('Quit Game?', message, [
        { text: 'Keep Playing', style: 'cancel', onPress: cancelQuit },
        { text: 'Quit to Home', style: 'destructive', onPress: confirmQuit },
      ]);
    }
  };

  const handleResumeGame = () => {
    if (!pausedScreen) return;
    stopAnnouncer();
    unlockAudio();
    if (announcerEnabledRef.current) {
      unlockAnnouncerAudio();
    }
    hapticTap();
    const target = pausedScreen;
    const savedSecs = pausedTimeLeft;

    setShowRemoveGameConfirm(false);
    setPausedScreen(null);
    setPausedTimeLeft(null);

    if (target === 'LOBBY') {
      setTurnEndsAt(null);
      setIsTimerRunning(false);
      setShowHostWordForm(false);
      setScreen('LOBBY');
      if (roomCode && !isOfflineRoom) {
        void refreshRoomStatus(roomCode, false);
      }
    } else if (target === 'GAMEPLAY') {
      setAnnouncerBlocked(true);
      const secs = savedSecs && savedSecs > 0 ? savedSecs : TIME_LIMIT;
      lastTickSecondRef.current = Math.min(lastTickSecondRef.current ?? secs, secs);
      setTimeLeft(secs);
      setTurnEndsAt(Date.now() + secs * 1000);
      setIsTimerRunning(true);
      setScreen('GAMEPLAY');
    } else {
      setTurnEndsAt(null);
      setIsTimerRunning(false);
      setScreen(target);
    }
  };

  const handleRemovePausedGamePress = () => {
    if (!pausedScreen) return;
    setShowRemoveGameConfirm(true);
  };

  const confirmRemovePausedGame = () => {
    setShowRemoveGameConfirm(false);
    resetGame();
  };

  const startTurn = () => {
    // Cut off any prior round/turn announcement BEFORE resuming/unlocking audio
    setAnnouncerBlocked(true);
    unlockAudio();
    if (announcerEnabledRef.current) {
      unlockAnnouncerAudio();
    }
    lastTickSecondRef.current = TIME_LIMIT;
    playSound('turnStart');
    hapticTap();

    // Fresh 60-second turn: clear completed words from any previous turn
    setTurnCompletedWords([]);
    setTurnCompletedWordsTeam(null);

    if (activeWords.length > 0) {
      setCurrentWord(activeWords[0]);
    }
    const endsAt = Date.now() + TIME_LIMIT * 1000;
    setTurnEndsAt(endsAt);
    setTimeLeft(TIME_LIMIT);
    setIsTimerRunning(true);
    setScreen('GAMEPLAY');
  };

  const handleCorrect = () => {
    unlockAudio();
    if (currentTeam === 1) setTeam1Score((s) => s + 1);
    else setTeam2Score((s) => s + 1);

    const completedWord = currentWord || activeWords[0] || '';
    if (completedWord) {
      setTurnCompletedWords((prev) => [...prev, completedWord]);
      setTurnCompletedWordsTeam(currentTeam);
    }

    const newActiveWords = activeWords.slice(1);
    setActiveWords(newActiveWords);

    if (newActiveWords.length === 0) {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      lastTickSecondRef.current = null;
      setIsTimerRunning(false);
      setTurnEndsAt(null);
      playSound('roundOver');
      hapticCelebration();
      setScreen('ROUND_OVER');
      setAnnouncerBlocked(false);
      if (announcerEnabledRef.current) {
        unlockAnnouncerAudio();
        announceRoundComplete(roundIndex, sfxEnabledRef.current ? 380 : 0);
      }
    } else {
      stopAnnouncer();
      playSound('correct');
      hapticCorrect();
      setCurrentWord(newActiveWords[0]);
    }
  };

  const handleSkipOrTimeUp = () => {
    // Immediately cut off any in-flight Time's Up voice line when advancing
    stopAnnouncer();
    unlockAudio();
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    lastTickSecondRef.current = null;
    setIsTimerRunning(false);
    setTurnEndsAt(null);
    playSound('pass');
    hapticPass();

    const shuffledRemaining = shuffle(activeWords);
    const nextTeam: 1 | 2 = currentTeam === 1 ? 2 : 1;
    setActiveWords(shuffledRemaining);
    setCurrentTeam(nextTeam);
    setScreen('TURN_START');
    setAnnouncerBlocked(false);
    if (announcerEnabledRef.current) {
      unlockAnnouncerAudio();
      announceTeamTurn(nextTeam, sfxEnabledRef.current ? 180 : 0);
    }
  };

  const nextRound = () => {
    // Immediately cut off any in-flight Round Complete voice line when advancing
    stopAnnouncer();
    unlockAudio();
    setTurnCompletedWords([]);
    setTurnCompletedWordsTeam(null);
    const nextRoundIdx = roundIndex + 1;
    if (nextRoundIdx >= ROUNDS.length) {
      playSound('gameOver');
      hapticCelebration();
      setScreen('GAME_OVER');
      setAnnouncerBlocked(false);
      if (announcerEnabledRef.current) {
        unlockAnnouncerAudio();
        const winner: 1 | 2 | 'tie' =
          team1Score > team2Score ? 1 : team2Score > team1Score ? 2 : 'tie';
        announceGameOver(winner, sfxEnabledRef.current ? 450 : 0);
      }
    } else {
      hapticTap();
      const nextTeam: 1 | 2 = currentTeam === 1 ? 2 : 1;
      setRoundIndex(nextRoundIdx);
      setActiveWords(shuffle(words));
      setCurrentTeam(nextTeam);
      setTurnEndsAt(null);
      setScreen('TURN_START');
      setAnnouncerBlocked(false);
      if (announcerEnabledRef.current) {
        unlockAnnouncerAudio();
        announceRoundStart(nextRoundIdx, nextTeam);
      }
    }
  };

  const handleLeaveLobby = () => {
    if (totalLobbyWords === 0 && !roomCode) {
      resetGame();
      return;
    }

    const message = roomCode
      ? `Cancel Room ${roomCode}? Friends and spectators connected to this room will be disconnected.`
      : 'Are you sure you want to leave? Your words will be lost.';

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (window.confirm(message)) {
        resetGame();
      }
    } else {
      Alert.alert('Cancel Room?', message, [
        { text: 'Keep Open', style: 'cancel' },
        { text: 'Cancel Room', style: 'destructive', onPress: resetGame },
      ]);
    }
  };

  // --- GUEST WORD SUBMIT ACTION ---
  const handleGuestSubmit = async (validWords: string[]) => {
    if (!guestRoomCode) return;
    unlockAudio();
    setIsGuestSubmitting(true);

    try {
      const res = await fetch(`${API_BASE}/api/rooms/${guestRoomCode}/words`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          submissionId: guestSubmissionId,
          words: validWords,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        added?: number;
        error?: string;
      };

      if (res.status === 404) {
        setGuestStage('INVALID');
        setGuestErrorMsg(`Room ${guestRoomCode} has expired.`);
        return;
      }

      if (res.status === 409) {
        showAlert(
          'Game Already Started',
          data.error ?? 'The host already started the game! Switching you to Spectator View.'
        );
        switchGuestToSpectate();
        return;
      }

      if (!res.ok) {
        showAlert('Could not submit words', data.error ?? 'Please try again.');
        return;
      }

      const addedCount = typeof data.added === 'number' ? data.added : validWords.length;
      const nextBatches = guestSubmittedBatches + 1;
      const nextTotal = guestSubmittedWordCount + addedCount;
      const freshSubId = generateSubmissionId();

      setGuestLastBatchCount(addedCount);
      setGuestSubmittedBatches(nextBatches);
      setGuestSubmittedWordCount(nextTotal);
      setGuestSubmissionId(freshSubId);
      setGuestInputs([...EMPTY_FIVE_INPUTS]);

      saveGuestDraft(guestRoomCode, {
        inputs: [...EMPTY_FIVE_INPUTS],
        submissionId: freshSubId,
        submittedBatches: nextBatches,
        submittedWordCount: nextTotal,
        updatedAt: Date.now(),
      });

      playSound('wordsAdded');
      hapticCorrect();
      setGuestStage('DONE');
    } catch {
      showAlert('Network Error', 'Could not reach the server. Your words are still saved here—try again!');
    } finally {
      setIsGuestSubmitting(false);
    }
  };

  const joinUrl = useMemo(() => (roomCode ? getJoinUrl(roomCode) : ''), [roomCode]);

  // --- RENDERERS: GUEST & SPECTATOR MODE ---
  const renderGuestView = () => {
    if (!guestRoomCode) return null;

    if (guestStage === 'SPECTATE') {
      return (
        <SpectatorView
          roomCode={guestRoomCode}
          joinUrl={getJoinUrl(guestRoomCode)}
          snapshot={spectatorSnapshot}
          connectionStatus={spectatorStatus}
          onExit={exitGuestRoom}
          onSwitchToAddWords={
            spectatorSnapshot?.phase === 'LOBBY' ? switchGuestToForm : undefined
          }
          onClaimHost={
            spectatorSnapshot?.phase === 'LOBBY' && spectatorSnapshot.hostClaimed === false
              ? handleManualClaimHost
              : undefined
          }
          isClaimingHost={isClaimingHost}
          onOpenNewTvRoom={() => void createTvRoom()}
          isCreatingTvRoom={isCreatingTvRoom}
        />
      );
    }

    return (
      <ScrollView
        contentContainerStyle={styles.scrollCenterContainer}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.roomTopRow}>
          <View style={styles.roomPill}>
            <Text style={styles.roomPillText}>ROOM {guestRoomCode}</Text>
          </View>
          <Text style={styles.roomTopTitle}>Big Bowl</Text>
          <TouchableOpacity onPress={exitGuestRoom} style={styles.exitLinkBtn}>
            <Text style={styles.exitLinkText}>Exit</Text>
          </TouchableOpacity>
        </View>

        {guestStage === 'CHECKING' && (
          <View style={styles.statusBox}>
            <ActivityIndicator size="large" color="#3b82f6" />
            <Text style={styles.loadingText}>Joining Room {guestRoomCode}...</Text>
          </View>
        )}

        {guestStage === 'INVALID' && (
          <View style={styles.card}>
            <Text style={[styles.cardTitle, { color: '#dc2626' }]}>Room Unavailable</Text>
            <Text style={styles.cardSub}>
              {guestErrorMsg ?? `Room ${guestRoomCode} was not found or expired.`}
            </Text>
            <TouchableOpacity
              style={[styles.btnPrimary, { marginTop: 14 }]}
              onPress={exitGuestRoom}
            >
              <Text style={styles.btnText}>Back to Home</Text>
            </TouchableOpacity>
          </View>
        )}

        {guestStage === 'ROLE_PICK' && (
          <View style={styles.card}>
            <Text
              style={[
                styles.rolePickBadge,
                !guestHostClaimed && styles.rolePickBadgeHostNeeded,
              ]}
            >
              {!guestHostClaimed ? 'TV ROOM • NEEDS HOST' : 'LOBBY OPEN'}
            </Text>
            <Text style={styles.cardTitle}>Join Room {guestRoomCode}</Text>
            <Text style={styles.cardSub}>
              {guestPreviewWordCount}{' '}
              {guestPreviewWordCount === 1 ? 'word' : 'words'} currently in the bowl
              {guestPreviewSpectators > 0 ? ` • ${guestPreviewSpectators} watching` : ''}
            </Text>

            {!guestHostClaimed && (
              <>
                <TouchableOpacity
                  style={[
                    styles.btnPrimary,
                    styles.btnClaimHostPrimary,
                    { marginTop: 14, width: '100%' },
                    isClaimingHost && { opacity: 0.7 },
                  ]}
                  onPress={handleManualClaimHost}
                  disabled={isClaimingHost}
                >
                  {isClaimingHost ? (
                    <ActivityIndicator color="#ffffff" />
                  ) : (
                    <Text style={styles.btnText}>Join as Host</Text>
                  )}
                </TouchableOpacity>
                <Text style={styles.roleOptionHint}>
                  Control rounds, words &amp; turns from this phone while the TV shows scores.
                </Text>
              </>
            )}

            <TouchableOpacity
              style={[
                guestHostClaimed ? styles.btnPrimary : styles.btnOutline,
                { marginTop: guestHostClaimed ? 14 : 10, width: '100%' },
              ]}
              onPress={switchGuestToForm}
            >
              <Text style={guestHostClaimed ? styles.btnText : styles.btnOutlineText}>
                Add Words to Bowl (5+)
              </Text>
            </TouchableOpacity>
            <Text style={styles.roleOptionHint}>
              Submit words now, then watch the live timer &amp; scoreboard.
            </Text>

            <TouchableOpacity
              style={[styles.btnSpectate, { marginTop: 10, width: '100%' }]}
              onPress={switchGuestToSpectate}
            >
              <Text style={styles.btnText}>Join as Spectator Only</Text>
            </TouchableOpacity>
            <Text style={styles.roleOptionHint}>
              Watch live timer, scores &amp; completed words — active word stays hidden.
            </Text>
          </View>
        )}

        {guestStage === 'FORM' && (
          <View style={styles.fullWidthSection}>
            <TouchableOpacity style={styles.switchSpectateBanner} onPress={switchGuestToSpectate}>
              <Text style={styles.switchSpectateBannerText}>
                Watch live timer & scores instead? Switch to Spectator →
              </Text>
            </TouchableOpacity>

            {guestSubmittedWordCount > 0 && (
              <View style={styles.successBanner}>
                <Text style={styles.successBannerText}>
                  You already tossed {guestSubmittedWordCount} words into Room {guestRoomCode}!
                </Text>
              </View>
            )}
            <WordBatchForm
              inputs={guestInputs}
              onChangeInputs={setGuestInputs}
              onSubmit={handleGuestSubmit}
              isSubmitting={isGuestSubmitting}
            />
          </View>
        )}

        {guestStage === 'DONE' && (
          <View style={styles.card}>
            <Text style={[styles.cardTitle, { color: '#16a34a' }]}>Tossed in the Bowl!</Text>
            <Text style={styles.cardSub}>
              Added {guestLastBatchCount} words to Room {guestRoomCode} ({guestSubmittedWordCount}{' '}
              total from you).
            </Text>
            <Text style={[styles.helperNote, { marginTop: 8 }]}>
              Watch the live countdown, scores & remaining words without spoilers.
            </Text>

            <TouchableOpacity
              style={[styles.btnSpectate, { marginTop: 14, width: '100%' }]}
              onPress={switchGuestToSpectate}
            >
              <Text style={styles.btnText}>Watch Live Scoreboard & Timer</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.btnOutline, { marginTop: 8, width: '100%' }]}
              onPress={switchGuestToForm}
            >
              <Text style={styles.btnOutlineText}>+ Toss 5+ More Words</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.exitDoneBtn, { marginTop: 6 }]}
              onPress={() => {
                clearGuestDraft(guestRoomCode);
                exitGuestRoom();
              }}
            >
              <Text style={styles.exitLinkText}>Done / Back to Home</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    );
  };

  // --- RENDERERS: HOST & GAMEPLAY ---
  const renderGameTopBar = (onColoredBackground = false) => (
    <View style={styles.gameTopBar}>
      {roomCode && !isOfflineRoom ? (
        <View style={[styles.gameRoomBadge, onColoredBackground && styles.gameRoomBadgeOnColor]}>
          <Text
            style={[
              styles.gameRoomBadgeText,
              onColoredBackground && styles.gameRoomBadgeTextOnColor,
            ]}
            numberOfLines={1}
          >
            Room {roomCode}
            {spectatorCount > 0 ? ` • ${spectatorCount} watching` : ''}
          </Text>
        </View>
      ) : (
        <View />
      )}
      <View style={styles.gameTopBarRight}>
        <TouchableOpacity
          style={[
            styles.gameAudioBtn,
            !announcerEnabled && styles.gameAudioBtnMuted,
            onColoredBackground && styles.gameAudioBtnOnColor,
          ]}
          onPress={handleToggleAnnouncer}
          accessibilityRole="switch"
          accessibilityState={{ checked: announcerEnabled }}
          accessibilityLabel={announcerEnabled ? 'Mute voice announcer' : 'Enable voice announcer'}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        >
          <AnnouncerMicIcon
            enabled={announcerEnabled}
            size={15}
            color={
              onColoredBackground
                ? '#ffffff'
                : announcerEnabled
                  ? '#1d4ed8'
                  : '#64748b'
            }
          />
        </TouchableOpacity>
        <TouchableOpacity
          style={[
            styles.gameAudioBtn,
            !sfxEnabled && styles.gameAudioBtnMuted,
            onColoredBackground && styles.gameAudioBtnOnColor,
          ]}
          onPress={handleToggleSfx}
          accessibilityRole="switch"
          accessibilityState={{ checked: sfxEnabled }}
          accessibilityLabel={sfxEnabled ? 'Mute sound effects' : 'Enable sound effects'}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        >
          <MaterialIcons
            name={sfxEnabled ? 'volume-up' : 'volume-off'}
            size={16}
            color={
              onColoredBackground
                ? '#ffffff'
                : sfxEnabled
                  ? '#1d4ed8'
                  : '#64748b'
            }
          />
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.quitGameBtn, onColoredBackground && styles.quitGameBtnOnColor]}
          onPress={handleQuitGame}
        >
          <Text
            style={[styles.quitGameBtnText, onColoredBackground && styles.quitGameBtnTextOnColor]}
          >
            ✕ Quit
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderHome = () => {
    const cleanJoinCode = joinCodeInput.replace(/\D/g, '').slice(0, 4);
    const canJoin = ROOM_CODE_RE.test(cleanJoinCode);
    const hasResumableLobby =
      pausedScreen === 'LOBBY' && (Boolean(roomCode && !isOfflineRoom) || hostWords.length > 0);
    const hasResumableActiveGame =
      pausedScreen !== null && pausedScreen !== 'LOBBY' && words.length >= MIN_BATCH_WORDS;
    const hasResumableGame = hasResumableLobby || hasResumableActiveGame;

    return (
      <>
        <ScrollView
          contentContainerStyle={styles.scrollCenterContainer}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.brandHeader}>
            <Image
              source={APP_ICON}
              style={styles.brandIcon}
              accessibilityLabel="Big Bowl app icon"
            />
            <View style={styles.brandTextCol}>
              <Text style={styles.title}>Big Bowl</Text>
              <Text style={styles.subtitle}>A word party game</Text>
            </View>
          </View>

          {hasResumableGame && (
            <View style={styles.resumeCard}>
              <Text style={styles.resumeBadge}>GAME IN PROGRESS</Text>
              {hasResumableLobby ? (
                <>
                  <Text style={styles.resumeSummary}>
                    {roomCode && !isOfflineRoom ? `Lobby Open • Room ${roomCode}` : 'Offline Lobby'}
                  </Text>
                  <Text style={styles.resumeMeta}>
                    {totalLobbyWords} {totalLobbyWords === 1 ? 'word' : 'words'} in bowl
                    {roomCode && !isOfflineRoom && spectatorCount > 0
                      ? ` • ${spectatorCount} watching`
                      : ''}
                  </Text>
                </>
              ) : (
                <>
                  <Text style={styles.resumeSummary}>
                    Round {roundIndex + 1}: {ROUNDS[roundIndex]?.name ?? ''} • Team 1: {team1Score}{' '}
                    – Team 2: {team2Score}
                  </Text>
                  <Text style={styles.resumeMeta}>
                    {activeWords.length} {activeWords.length === 1 ? 'word' : 'words'} left
                    {pausedScreen === 'GAMEPLAY' && pausedTimeLeft
                      ? ` • ${pausedTimeLeft}s left`
                      : ''}
                    {roomCode && !isOfflineRoom ? ` • Room ${roomCode}` : ''}
                  </Text>
                </>
              )}
              <View style={styles.resumeActionRow}>
                <TouchableOpacity style={styles.resumeBtn} onPress={handleResumeGame}>
                  <Text style={styles.resumeBtnText}>
                    {hasResumableLobby ? 'Resume Room' : 'Resume Game'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.removeGameBtn}
                  onPress={handleRemovePausedGamePress}
                  accessibilityRole="button"
                  accessibilityLabel="Delete game in progress"
                >
                  <Text style={styles.removeGameBtnText}>Delete</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          <TouchableOpacity
            style={styles.btnPrimary}
            onPress={handleNewGamePress}
            disabled={isCreatingRoom || isCreatingTvRoom}
          >
            {isCreatingRoom ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.btnText}>New Game (Host Room)</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.btnTvHost}
            onPress={() => void createTvRoom()}
            disabled={isCreatingRoom || isCreatingTvRoom}
            accessibilityRole="button"
            accessibilityLabel="Open Room on TV — show QR code and scoreboard on TV, first player to join becomes host"
          >
            {isCreatingTvRoom ? (
              <ActivityIndicator color="#3730a3" />
            ) : (
              <View style={styles.btnTvHostInner}>
                <TvScreenIcon size={17} color="#3730a3" />
                <Text style={styles.btnTvHostText}>Open Room on TV</Text>
              </View>
            )}
          </TouchableOpacity>
          <Text style={styles.tvHostHint}>
            Display QR &amp; scoreboard on TV — first player to scan becomes host
          </Text>

          <View style={styles.joinDividerRow}>
            <View style={styles.joinDividerLine} />
            <Text style={styles.joinDividerLabel}>OR JOIN AN EXISTING ROOM</Text>
            <View style={styles.joinDividerLine} />
          </View>

          <View style={styles.joinCard}>
            <Text style={styles.joinCardLabel}>Enter 4-Digit Room Code</Text>
            <View style={styles.joinInputFullWrap}>
              <TextInput
                style={styles.joinCodeInput}
                placeholder="4829"
                placeholderTextColor="#9ca3af"
                keyboardType="number-pad"
                inputMode="numeric"
                maxLength={4}
                value={joinCodeInput}
                onChangeText={(txt) => setJoinCodeInput(txt.replace(/\D/g, '').slice(0, 4))}
                onSubmitEditing={() => {
                  if (canJoin) void enterGuestRoom(cleanJoinCode, 'FORM');
                }}
              />
            </View>

            <View style={styles.joinActionRow}>
              <TouchableOpacity
                style={[
                  styles.joinActionBtn,
                  styles.joinWordsBtn,
                  !canJoin && styles.joinBtnDisabled,
                ]}
                disabled={!canJoin}
                onPress={() => {
                  unlockAudio();
                  hapticTap();
                  void enterGuestRoom(cleanJoinCode, 'FORM');
                }}
              >
                <Text style={styles.joinBtnText}>Join Game</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.joinActionBtn,
                  styles.joinSpectateBtn,
                  !canJoin && styles.joinBtnDisabled,
                ]}
                disabled={!canJoin}
                onPress={() => {
                  unlockAudio();
                  hapticTap();
                  void enterGuestRoom(cleanJoinCode, 'SPECTATE');
                }}
              >
                <Text style={styles.joinBtnText}>Spectate</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.prefsBar}>
            <TouchableOpacity
              style={[styles.prefPill, sfxEnabled ? styles.prefPillActive : styles.prefPillMuted]}
              onPress={handleToggleSfx}
              accessibilityRole="switch"
              accessibilityState={{ checked: sfxEnabled }}
              accessibilityLabel={sfxEnabled ? 'Sound effects on' : 'Sound effects off'}
            >
              <MaterialIcons
                name={sfxEnabled ? 'volume-up' : 'volume-off'}
                size={15}
                color={sfxEnabled ? '#1d4ed8' : '#64748b'}
              />
              <Text
                style={[
                  styles.prefPillText,
                  sfxEnabled ? styles.prefPillTextActive : styles.prefPillTextMuted,
                ]}
              >
                {sfxEnabled ? 'SFX On' : 'SFX Off'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.prefPill,
                announcerEnabled ? styles.prefPillActive : styles.prefPillMuted,
              ]}
              onPress={handleToggleAnnouncer}
              accessibilityRole="switch"
              accessibilityState={{ checked: announcerEnabled }}
              accessibilityLabel={announcerEnabled ? 'Voice announcer on' : 'Voice announcer off'}
            >
              <AnnouncerMicIcon
                enabled={announcerEnabled}
                size={14}
                color={announcerEnabled ? '#1d4ed8' : '#64748b'}
              />
              <Text
                style={[
                  styles.prefPillText,
                  announcerEnabled ? styles.prefPillTextActive : styles.prefPillTextMuted,
                ]}
              >
                {announcerEnabled ? 'Voice On' : 'Voice Off'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.prefPill,
                hapticsEnabled ? styles.prefPillActive : styles.prefPillMuted,
              ]}
              onPress={handleToggleHaptics}
              accessibilityRole="switch"
              accessibilityState={{ checked: hapticsEnabled }}
              accessibilityLabel={hapticsEnabled ? 'Haptics on' : 'Haptics off'}
            >
              <MaterialIcons
                name="vibration"
                size={15}
                color={hapticsEnabled ? '#1d4ed8' : '#64748b'}
              />
              <Text
                style={[
                  styles.prefPillText,
                  hapticsEnabled ? styles.prefPillTextActive : styles.prefPillTextMuted,
                ]}
              >
                Haptics
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>

        {showRemoveGameConfirm && hasResumableGame && (
          <Modal
            visible
            transparent
            animationType="fade"
            onRequestClose={() => setShowRemoveGameConfirm(false)}
          >
            <View style={styles.modalOverlay}>
              <Pressable
                style={StyleSheet.absoluteFill}
                onPress={() => setShowRemoveGameConfirm(false)}
                accessibilityRole="button"
                accessibilityLabel="Cancel deleting game"
              />
              <View style={styles.modalCard} accessibilityRole="alert" accessibilityViewIsModal>
                <Text style={styles.modalTitle}>Delete Game in Progress?</Text>
                <Text style={styles.modalMessage}>
                  {hasResumableLobby ? (
                    <>
                      This will permanently delete your open lobby ({totalLobbyWords}{' '}
                      {totalLobbyWords === 1 ? 'word' : 'words'} in the bowl).
                      {roomCode && !isOfflineRoom
                        ? ` Room ${roomCode} will also be closed and any connected friends or spectators will be disconnected.`
                        : ''}
                    </>
                  ) : (
                    <>
                      This will permanently delete your paused game in Round {roundIndex + 1}
                      {ROUNDS[roundIndex]?.name ? ` (${ROUNDS[roundIndex].name})` : ''} — Team 1:{' '}
                      {team1Score}, Team 2: {team2Score}.
                      {roomCode && !isOfflineRoom
                        ? ` Room ${roomCode} will also be closed and any spectators will be disconnected.`
                        : ''}
                    </>
                  )}
                </Text>
                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={styles.modalCancelBtn}
                    onPress={() => setShowRemoveGameConfirm(false)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.modalCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.modalDeleteBtn}
                    onPress={confirmRemovePausedGame}
                    accessibilityRole="button"
                  >
                    <Text style={styles.modalDeleteText}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          </Modal>
        )}
      </>
    );
  };

  const renderLobby = () => {
    if (showHostWordForm) {
      return (
        <ScrollView
          contentContainerStyle={styles.scrollCenterContainer}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.roomTopRow}>
            <View style={styles.roomPill}>
              <Text style={styles.roomPillText}>
                {roomCode && !isOfflineRoom ? `ROOM ${roomCode}` : 'OFFLINE'}
              </Text>
            </View>
            <Text style={styles.roomTopTitle}>Add Words</Text>
            <TouchableOpacity
              onPress={() => setShowHostWordForm(false)}
              style={styles.exitLinkBtn}
            >
              <Text style={styles.exitLinkText}>← Lobby</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.fullWidthSection}>
            <WordBatchForm
              inputs={hostBatchInputs}
              onChangeInputs={setHostBatchInputs}
              onSubmit={handleHostAddBatch}
            />
          </View>
        </ScrollView>
      );
    }

    return (
      <ScrollView
        contentContainerStyle={styles.scrollCenterContainer}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.lobbyHeaderRow}>
          <Text style={[styles.lobbyHeader, { marginBottom: 0 }]}>Host Lobby</Text>
          <View style={styles.lobbyToggleRow}>
            <TouchableOpacity
              style={[
                styles.compactTogglePill,
                announcerEnabled ? styles.prefPillActive : styles.prefPillMuted,
              ]}
              onPress={handleToggleAnnouncer}
              accessibilityRole="switch"
              accessibilityState={{ checked: announcerEnabled }}
              accessibilityLabel={announcerEnabled ? 'Mute voice announcer' : 'Enable voice announcer'}
            >
              <AnnouncerMicIcon
                enabled={announcerEnabled}
                size={13}
                color={announcerEnabled ? '#1d4ed8' : '#64748b'}
              />
              <Text
                style={[
                  styles.compactToggleText,
                  announcerEnabled ? styles.prefPillTextActive : styles.prefPillTextMuted,
                ]}
              >
                Voice
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.compactTogglePill,
                sfxEnabled ? styles.prefPillActive : styles.prefPillMuted,
              ]}
              onPress={handleToggleSfx}
              accessibilityRole="switch"
              accessibilityState={{ checked: sfxEnabled }}
              accessibilityLabel={sfxEnabled ? 'Mute sound effects' : 'Enable sound effects'}
            >
              <MaterialIcons
                name={sfxEnabled ? 'volume-up' : 'volume-off'}
                size={14}
                color={sfxEnabled ? '#1d4ed8' : '#64748b'}
              />
              <Text
                style={[
                  styles.compactToggleText,
                  sfxEnabled ? styles.prefPillTextActive : styles.prefPillTextMuted,
                ]}
              >
                SFX
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.compactTogglePill,
                hapticsEnabled ? styles.prefPillActive : styles.prefPillMuted,
              ]}
              onPress={handleToggleHaptics}
              accessibilityRole="switch"
              accessibilityState={{ checked: hapticsEnabled }}
              accessibilityLabel={hapticsEnabled ? 'Disable haptics' : 'Enable haptics'}
            >
              <MaterialIcons
                name="vibration"
                size={14}
                color={hapticsEnabled ? '#1d4ed8' : '#64748b'}
              />
              <Text
                style={[
                  styles.compactToggleText,
                  hapticsEnabled ? styles.prefPillTextActive : styles.prefPillTextMuted,
                ]}
              >
                Haptics
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {roomCode && !isOfflineRoom ? (
          <View style={styles.qrLobbyCard}>
            <View style={styles.qrLobbyRow}>
              <QRCodeMatrix value={joinUrl} size={120} />
              <View style={styles.qrLobbyInfo}>
                <Text style={styles.roomCodeLabel}>ROOM CODE</Text>
                <Text style={styles.roomCodeDigits} numberOfLines={1} adjustsFontSizeToFit>
                  {roomCode.split('').join(' ')}
                </Text>
                <Text style={styles.scanHint}>Scan QR or enter code to add words or spectate</Text>
                <TouchableOpacity style={styles.copyLinkBtn} onPress={handleCopyJoinLink}>
                  <Text style={styles.copyLinkText}>
                    {copiedLink ? '✓ Copied!' : 'Copy Join Link'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : (
          <View style={styles.offlineBanner}>
            <Text style={styles.offlineBannerTitle}>Offline Single-Phone Mode</Text>
            <Text style={styles.offlineBannerSub}>
              Could not reach the room server—pass this phone around to add batches of 5+ words!
            </Text>
          </View>
        )}

        {/* Live Bowl Count Card */}
        <View style={styles.bowlCountCard}>
          <View style={styles.bowlCountHeader}>
            <View style={styles.bowlCountInline}>
              <Text style={styles.bowlCountNumber}>{totalLobbyWords}</Text>
              <Text style={styles.bowlCountLabel}>
                {totalLobbyWords === 1 ? 'Word in Bowl' : 'Words in Bowl'}
              </Text>
            </View>

            {roomCode && !isOfflineRoom && (
              <TouchableOpacity
                style={styles.refreshBtn}
                onPress={() => void refreshRoomStatus(roomCode, false)}
                disabled={isRefreshingRoom}
              >
                {isRefreshingRoom ? (
                  <ActivityIndicator size="small" color="#1d4ed8" />
                ) : (
                  <Text style={styles.refreshBtnText}>↻ Refresh</Text>
                )}
              </TouchableOpacity>
            )}
          </View>

          {roomCode && !isOfflineRoom && (
            <Text style={styles.bowlBreakdownText}>
              {remoteWordCount} remote ({remoteSubmissions}) • {hostWords.length} local •{' '}
              {spectatorCount} watching •{' '}
              {hostSocketStatus === 'connected' ? '● Live' : 'Syncing...'}
            </Text>
          )}
        </View>

        {hostAddedNotice && (
          <View style={styles.successBanner}>
            <Text style={styles.successBannerText}>{hostAddedNotice}</Text>
          </View>
        )}

        <View style={styles.hostWordsSection}>
          <TouchableOpacity
            style={styles.btnOutline}
            onPress={() => {
              setHostAddedNotice(null);
              setShowHostWordForm(true);
            }}
          >
            <Text style={styles.btnOutlineText}>
              {hostWords.length > 0
                ? `+ Add More Words (${hostWords.length} on this phone)`
                : '+ Add Words on This Phone'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.lobbyBottomActions}>
          <TouchableOpacity
            style={[styles.btnPrimary, styles.lobbyStartBtn, isStartingGame && { opacity: 0.7 }]}
            onPress={() => void startGame()}
            disabled={isStartingGame}
          >
            {isStartingGame ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={styles.btnText}>
                {totalLobbyWords >= MIN_BATCH_WORDS
                  ? `Start Game (${totalLobbyWords} Words)`
                  : 'Start Game (Checks Latest Words)'}
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.btnSecondary, styles.lobbyCancelBtn]}
            onPress={handleLeaveLobby}
            disabled={isStartingGame}
          >
            <Text style={styles.btnSecondaryText}>Cancel Room</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  };

  const renderTurnStart = () => (
    <View style={styles.gameScreenWrap}>
      {renderGameTopBar(false)}
      <View style={styles.centerContainer}>
        <Text style={styles.header}>Round {roundIndex + 1}</Text>
        <Text style={styles.subHeader}>{ROUNDS[roundIndex].name}</Text>
        <Text style={styles.text}>{ROUNDS[roundIndex].desc}</Text>

        <View style={styles.scoreBoard}>
          <Text style={styles.scoreText}>Team 1: {team1Score}</Text>
          <Text style={styles.scoreText}>Team 2: {team2Score}</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Team {currentTeam}&apos;s Turn</Text>
          <Text style={styles.cardSub}>Words remaining: {activeWords.length}</Text>
        </View>

        <TouchableOpacity style={styles.btnPrimary} onPress={startTurn}>
          <Text style={styles.btnText}>Begin</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderGameplay = () => (
    <View style={styles.gameScreenWrap}>
      {renderGameTopBar(false)}
      <View style={styles.centerContainer}>
        <Text style={styles.timerLabel}>TIME LEFT</Text>
        <Text style={[styles.timer, { color: timeLeft <= 10 ? '#dc2626' : '#1f2937' }]}>
          {timeLeft}
        </Text>

        <Text style={[styles.words, { color: '#374151' }]}>
          Words Remaining: {activeWords.length}
        </Text>

        <View style={styles.wordCard}>
          <Text style={styles.wordText}>{currentWord}</Text>
        </View>

        <TouchableOpacity
          style={[styles.btnPrimary, { backgroundColor: '#22c55e', height: 68 }]}
          onPress={handleCorrect}
        >
          <Text style={[styles.btnText, { fontSize: 22 }]}>Correct!</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderTimesUp = () => (
    <View style={[styles.gameScreenWrap, { backgroundColor: '#ef4444' }]}>
      {renderGameTopBar(true)}
      <View style={styles.centerContainer}>
        <Text style={[styles.header, { color: 'white', fontSize: 50 }]}>Time&apos;s Up!</Text>
        <TouchableOpacity style={styles.btnSecondary} onPress={handleSkipOrTimeUp}>
          <Text style={styles.btnText}>Pass Device to Next Team</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderRoundOver = () => (
    <View style={[styles.gameScreenWrap, { backgroundColor: '#22c55e' }]}>
      {renderGameTopBar(true)}
      <View style={styles.centerContainer}>
        <Text style={[styles.header, { color: 'white' }]}>Round Complete!</Text>
        <TouchableOpacity style={styles.btnSecondary} onPress={nextRound}>
          <Text style={styles.btnText}>Continue</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderGameOver = () => {
    let winner = "It's a Tie!";
    if (team1Score > team2Score) winner = 'Team 1 Wins!';
    if (team2Score > team1Score) winner = 'Team 2 Wins!';

    return (
      <View style={styles.gameScreenWrap}>
        <View style={styles.gameTopBar}>
          <View />
          <View style={styles.gameTopBarRight}>
            <TouchableOpacity
              style={[styles.gameAudioBtn, !announcerEnabled && styles.gameAudioBtnMuted]}
              onPress={handleToggleAnnouncer}
              accessibilityRole="switch"
              accessibilityState={{ checked: announcerEnabled }}
              accessibilityLabel={announcerEnabled ? 'Mute voice announcer' : 'Enable voice announcer'}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <AnnouncerMicIcon
                enabled={announcerEnabled}
                size={15}
                color={announcerEnabled ? '#1d4ed8' : '#64748b'}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.gameAudioBtn, !sfxEnabled && styles.gameAudioBtnMuted]}
              onPress={handleToggleSfx}
              accessibilityRole="switch"
              accessibilityState={{ checked: sfxEnabled }}
              accessibilityLabel={sfxEnabled ? 'Mute sound effects' : 'Enable sound effects'}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            >
              <MaterialIcons
                name={sfxEnabled ? 'volume-up' : 'volume-off'}
                size={16}
                color={sfxEnabled ? '#1d4ed8' : '#64748b'}
              />
            </TouchableOpacity>
          </View>
        </View>
        <View style={styles.centerContainer}>
          <Text style={[styles.header, { color: '#ef4444' }]}>{winner}</Text>
          <View style={styles.scoreBoard}>
            <Text style={[styles.scoreText, { fontSize: 24 }]}>Team 1: {team1Score}</Text>
            <Text style={[styles.scoreText, { fontSize: 24 }]}>Team 2: {team2Score}</Text>
          </View>
          <TouchableOpacity style={styles.btnPrimary} onPress={resetGame}>
            <Text style={styles.btnText}>Play Again</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  if (!appIsReady) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#3b82f6" />
        <Text style={styles.loadingText}>Loading...</Text>
      </View>
    );
  }

  if (guestRoomCode !== null) {
    return (
      <View style={styles.container}>
        <StatusBar style="dark" />
        {renderGuestView()}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      {screen === 'HOME' && renderHome()}
      {screen === 'LOBBY' && renderLobby()}
      {screen === 'TURN_START' && renderTurnStart()}
      {screen === 'GAMEPLAY' && renderGameplay()}
      {screen === 'TIMES_UP' && renderTimesUp()}
      {screen === 'ROUND_OVER' && renderRoundOver()}
      {screen === 'GAME_OVER' && renderGameOver()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  gameScreenWrap: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  gameTopBar: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  gameTopBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  gameAudioBtn: {
    width: 34,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#eff6ff',
    borderWidth: 1,
    borderColor: '#bfdbfe',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gameAudioBtnMuted: {
    backgroundColor: '#f1f5f9',
    borderColor: '#cbd5e1',
  },
  gameAudioBtnOnColor: {
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
    borderColor: 'rgba(255, 255, 255, 0.45)',
  },
  prefsBar: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 340,
    gap: 8,
    marginTop: 10,
  },
  prefPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 20,
    borderWidth: 1,
  },
  prefPillActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
  },
  prefPillMuted: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  prefPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  prefPillTextActive: {
    color: '#1d4ed8',
  },
  prefPillTextMuted: {
    color: '#64748b',
  },
  lobbyHeaderRow: {
    width: '100%',
    maxWidth: 380,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  lobbyToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 16,
    borderWidth: 1,
  },
  compactToggleText: {
    fontSize: 11,
    fontWeight: '700',
  },
  gameRoomBadge: {
    flexShrink: 1,
    minWidth: 0,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 20,
    backgroundColor: '#f1f5f9',
  },
  gameRoomBadgeOnColor: {
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
  },
  gameRoomBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  gameRoomBadgeTextOnColor: {
    color: '#ffffff',
  },
  quitGameBtn: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 20,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
  },
  quitGameBtnOnColor: {
    backgroundColor: 'rgba(0, 0, 0, 0.22)',
    borderColor: 'rgba(255, 255, 255, 0.45)',
  },
  quitGameBtnText: {
    color: '#dc2626',
    fontSize: 13,
    fontWeight: '700',
  },
  quitGameBtnTextOnColor: {
    color: '#ffffff',
  },
  resumeCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#f0fdf4',
    borderWidth: 1.5,
    borderColor: '#86efac',
    borderRadius: 14,
    padding: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  resumeBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803d',
    letterSpacing: 1,
    marginBottom: 2,
  },
  resumeSummary: {
    fontSize: 14,
    fontWeight: '700',
    color: '#14532d',
    textAlign: 'center',
  },
  resumeMeta: {
    fontSize: 12,
    color: '#166534',
    marginTop: 1,
    marginBottom: 10,
    textAlign: 'center',
  },
  resumeActionRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 8,
  },
  resumeBtn: {
    flex: 1,
    backgroundColor: '#16a34a',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  removeGameBtn: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeGameBtnText: {
    color: '#dc2626',
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 8,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
    marginBottom: 8,
  },
  modalMessage: {
    fontSize: 15,
    color: '#4b5563',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
  },
  modalActions: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#f3f4f6',
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    color: '#374151',
    fontSize: 15,
    fontWeight: '700',
  },
  modalDeleteBtn: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#dc2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalDeleteText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 14,
  },
  scrollCenterContainer: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  fullWidthSection: {
    width: '100%',
    maxWidth: 420,
  },
  brandHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginBottom: 14,
  },
  brandIcon: {
    width: 56,
    height: 56,
    borderRadius: 14,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
  },
  brandTextCol: {
    alignItems: 'flex-start',
  },
  title: {
    fontSize: 34,
    fontWeight: 'bold',
    lineHeight: 38,
    marginBottom: 0,
    color: '#111827',
  },
  header: {
    fontSize: 26,
    fontWeight: 'bold',
    marginBottom: 8,
    textAlign: 'center',
    color: '#111827',
  },
  lobbyHeader: {
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 8,
    textAlign: 'center',
    color: '#111827',
  },
  subHeader: {
    fontSize: 20,
    fontWeight: '600',
    color: '#2563eb',
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    color: '#6b7280',
    marginBottom: 0,
  },
  text: {
    fontSize: 15,
    textAlign: 'center',
    marginBottom: 12,
    paddingHorizontal: 10,
    color: '#374151',
  },
  helperNote: {
    fontSize: 13,
    color: '#6b7280',
    textAlign: 'center',
    lineHeight: 18,
  },
  // Home Join Card
  joinDividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 340,
    marginVertical: 12,
  },
  joinDividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#e5e7eb',
  },
  joinDividerLabel: {
    marginHorizontal: 10,
    fontSize: 11,
    fontWeight: '700',
    color: '#9ca3af',
    letterSpacing: 0.8,
  },
  joinCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#f9fafb',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignItems: 'center',
    overflow: 'hidden',
  },
  joinCardLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#374151',
    marginBottom: 6,
  },
  joinInputFullWrap: {
    width: '100%',
    marginBottom: 8,
  },
  joinCodeInput: {
    width: '100%',
    minWidth: 0,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderColor: '#d1d5db',
    borderRadius: 10,
    paddingVertical: 8,
    paddingLeft: 16,
    paddingRight: 10,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 6,
    textAlign: 'center',
    color: '#111827',
  },
  joinActionRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 8,
  },
  joinActionBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinWordsBtn: {
    backgroundColor: '#2563eb',
  },
  joinSpectateBtn: {
    backgroundColor: '#4f46e5',
  },
  joinBtnDisabled: {
    backgroundColor: '#9ca3af',
  },
  joinBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  // Role Picker & Guest Switching
  rolePickBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1d4ed8',
    backgroundColor: '#dbeafe',
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 6,
    overflow: 'hidden',
    letterSpacing: 1,
  },
  roleOptionHint: {
    fontSize: 12,
    color: '#6b7280',
    textAlign: 'center',
    marginTop: 3,
    paddingHorizontal: 4,
  },
  switchSpectateBanner: {
    width: '100%',
    backgroundColor: '#eef2ff',
    borderColor: '#c7d2fe',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 8,
    alignItems: 'center',
  },
  switchSpectateBannerText: {
    color: '#4338ca',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  btnSpectate: {
    backgroundColor: '#4f46e5',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  exitDoneBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  // QR Lobby Card (Compact Horizontal Layout)
  qrLobbyCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#f8fafc',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 8,
  },
  qrLobbyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qrLobbyInfo: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  roomCodeLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748b',
    letterSpacing: 1,
  },
  roomCodeDigits: {
    fontSize: 28,
    fontWeight: '800',
    color: '#0f172a',
    letterSpacing: 2,
    marginTop: 2,
  },
  scanHint: {
    fontSize: 12,
    color: '#475569',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 8,
    lineHeight: 16,
  },
  copyLinkBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: '#e0f2fe',
  },
  copyLinkText: {
    color: '#0369a1',
    fontSize: 13,
    fontWeight: '600',
  },
  offlineBanner: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#fef3c7',
    borderColor: '#fde68a',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 8,
    alignItems: 'center',
  },
  offlineBannerTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#92400e',
    marginBottom: 2,
  },
  offlineBannerSub: {
    fontSize: 12,
    color: '#92400e',
    textAlign: 'center',
  },
  // Bowl Status Card
  bowlCountCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#eff6ff',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    marginBottom: 8,
  },
  bowlCountHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bowlCountInline: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    minWidth: 0,
    marginRight: 8,
  },
  bowlCountNumber: {
    fontSize: 26,
    fontWeight: '800',
    color: '#1e3a8a',
  },
  bowlCountLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#1e40af',
  },
  refreshBtn: {
    backgroundColor: '#dbeafe',
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 8,
    minWidth: 84,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshBtnText: {
    color: '#1d4ed8',
    fontSize: 13,
    fontWeight: '700',
  },
  bowlBreakdownText: {
    fontSize: 11,
    color: '#3b82f6',
    marginTop: 4,
    lineHeight: 15,
  },
  successBanner: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#dcfce7',
    borderColor: '#86efac',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 12,
    marginBottom: 8,
    alignItems: 'center',
  },
  successBannerText: {
    color: '#166534',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  hostWordsSection: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    marginBottom: 8,
  },
  lobbyBottomActions: {
    width: '100%',
    maxWidth: 380,
    alignItems: 'center',
    marginTop: 2,
  },
  lobbyStartBtn: {
    backgroundColor: '#22c55e',
    maxWidth: 380,
    marginVertical: 4,
  },
  lobbyCancelBtn: {
    backgroundColor: '#ef4444',
    maxWidth: 380,
    marginVertical: 4,
    paddingVertical: 10,
  },
  // Guest Top Row
  roomTopRow: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  roomTopTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
  roomPill: {
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
    borderWidth: 1,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  roomPillText: {
    color: '#1d4ed8',
    fontWeight: '700',
    fontSize: 12,
    letterSpacing: 0.6,
  },
  exitLinkBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  exitLinkText: {
    color: '#6b7280',
    fontSize: 13,
    fontWeight: '600',
  },
  statusBox: {
    padding: 24,
    alignItems: 'center',
  },
  // Shared Buttons
  btnPrimary: {
    backgroundColor: '#3b82f6',
    paddingVertical: 12,
    paddingHorizontal: 22,
    borderRadius: 26,
    marginVertical: 5,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSecondary: {
    backgroundColor: '#6b7280',
    paddingVertical: 10,
    paddingHorizontal: 22,
    borderRadius: 26,
    marginVertical: 5,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnOutline: {
    borderWidth: 1.5,
    borderColor: '#3b82f6',
    backgroundColor: '#ffffff',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnOutlineText: {
    color: '#2563eb',
    fontSize: 14,
    fontWeight: '700',
  },
  btnText: {
    color: 'white',
    fontSize: 16,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  btnSecondaryText: {
    color: 'white',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  // Gameplay Cards & Text
  card: {
    backgroundColor: '#f3f4f6',
    padding: 16,
    borderRadius: 16,
    alignItems: 'center',
    marginVertical: 10,
    width: '100%',
    maxWidth: 380,
  },
  cardTitle: {
    fontSize: 21,
    fontWeight: 'bold',
    marginBottom: 6,
    color: '#111827',
    textAlign: 'center',
  },
  cardSub: {
    fontSize: 14,
    color: '#4b5563',
    textAlign: 'center',
    lineHeight: 20,
  },
  wordCard: {
    backgroundColor: '#fef3c7',
    borderWidth: 2,
    borderColor: '#f59e0b',
    paddingVertical: 26,
    paddingHorizontal: 20,
    borderRadius: 18,
    marginVertical: 16,
    width: '92%',
    maxWidth: 400,
    alignItems: 'center',
  },
  wordText: {
    fontSize: 28,
    fontWeight: 'bold',
    textAlign: 'center',
    color: '#1f2937',
  },
  timerLabel: {
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.2,
    color: '#6b7280',
  },
  timer: {
    textAlign: 'center',
    fontSize: 48,
    fontWeight: '900',
    lineHeight: 54,
  },
  words: {
    marginTop: 8,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
  },
  scoreBoard: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 380,
    marginBottom: 10,
  },
  scoreText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#111827',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#ffffff',
  },
  loadingText: {
    marginTop: 10,
    fontSize: 16,
    color: '#6b7280',
  },
  btnTvHost: {
    backgroundColor: '#eef2ff',
    borderWidth: 1.5,
    borderColor: '#a5b4fc',
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: 26,
    marginTop: 4,
    marginBottom: 3,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnTvHostInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btnTvHostText: {
    color: '#3730a3',
    fontSize: 15,
    fontWeight: '700',
    textAlign: 'center',
  },
  tvHostHint: {
    fontSize: 11.5,
    color: '#64748b',
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 16,
    marginBottom: 2,
  },
  rolePickBadgeHostNeeded: {
    color: '#92400e',
    backgroundColor: '#fef3c7',
  },
  btnClaimHostPrimary: {
    backgroundColor: '#16a34a',
  },
});

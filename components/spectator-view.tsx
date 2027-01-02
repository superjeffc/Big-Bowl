import { AnnouncerMicIcon } from '@/components/announcer-toggle';
import { QRCodeMatrix } from '@/components/qr-code';
import { CheckIcon, CopyLinkIcon, ExpandIcon, QrCodeIcon } from '@/components/ui/room-icons';
import {
  announceGameOver,
  announceRoundComplete,
  announceRoundStart,
  announceTeamTurn,
  announceTimesUp,
  preloadRoundTransitionClips,
  setAnnouncerBlocked,
  setSpectatorAnnouncerEnabled,
  stopAnnouncer,
  unlockAnnouncerAudio,
} from '@/utils/announcer';
import { hapticTap } from '@/utils/haptics';
import { SocketConnectionStatus } from '@/utils/room-socket';
import {
  playCountdownTick,
  playSound,
  playToggleConfirm,
  setSpectatorSfxEnabled,
  stopAllSounds,
} from '@/utils/sound';
import { loadAudioPrefs, subscribeAudioPrefs } from '@/utils/storage';
import { GamePhase, PublicGameSnapshot, ROUNDS } from '@/utils/types';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';

interface SpectatorViewProps {
  roomCode: string;
  joinUrl: string;
  snapshot: PublicGameSnapshot | null;
  connectionStatus: SocketConnectionStatus;
  onExit: () => void;
  onSwitchToAddWords?: () => void;
  onClaimHost?: () => void;
  isClaimingHost?: boolean;
  onOpenNewTvRoom?: () => void;
  isCreatingTvRoom?: boolean;
}

export function SpectatorView({
  roomCode,
  joinUrl,
  snapshot,
  connectionStatus,
  onExit,
  onSwitchToAddWords,
  onClaimHost,
  isClaimingHost = false,
  onOpenNewTvRoom,
  isCreatingTvRoom = false,
}: SpectatorViewProps) {
  const { width: viewportWidth } = useWindowDimensions();
  const isWide = viewportWidth >= 860;

  const [liveSeconds, setLiveSeconds] = useState<number>(60);
  const [showQrModal, setShowQrModal] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [tvSoundOn, setTvSoundOn] = useState<boolean>(
    () => loadAudioPrefs().spectatorSfxEnabled
  );
  const [announcerOn, setAnnouncerOn] = useState<boolean>(
    () => loadAudioPrefs().spectatorAnnouncerEnabled
  );

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tvSoundOnRef = useRef<boolean>(tvSoundOn);
  const announcerOnRef = useRef<boolean>(announcerOn);
  const prevPhaseRef = useRef<GamePhase | null>(null);
  const prevRoundIndexRef = useRef<number | null>(null);
  const prevCurrentTeamRef = useRef<1 | 2 | null>(null);
  const prevTotalScoreRef = useRef<number | null>(null);
  const prevTurnEndsAtRef = useRef<number | null>(null);
  const lastTickSecondRef = useRef<number | null>(null);
  const prevConnectionStatusRef = useRef<SocketConnectionStatus>(connectionStatus);
  const wasDisconnectedRef = useRef<boolean>(false);

  useEffect(() => {
    tvSoundOnRef.current = tvSoundOn;
  }, [tvSoundOn]);

  useEffect(() => {
    announcerOnRef.current = announcerOn;
  }, [announcerOn]);

  useEffect(() => {
    return subscribeAudioPrefs((prefs) => {
      setTvSoundOn(prefs.spectatorSfxEnabled);
      setAnnouncerOn(prefs.spectatorAnnouncerEnabled);
    });
  }, []);

  // Stop any active spectator sounds/voice when leaving SpectatorView
  useEffect(() => {
    return () => {
      stopAllSounds('spectator');
      setAnnouncerBlocked(true);
    };
  }, []);

  useEffect(() => {
    if (connectionStatus === 'expired') {
      setAnnouncerBlocked(true);
    }
  }, [connectionStatus]);

  // Reset transition refs if roomCode changes
  useEffect(() => {
    prevPhaseRef.current = null;
    prevRoundIndexRef.current = null;
    prevCurrentTeamRef.current = null;
    prevTotalScoreRef.current = null;
    prevTurnEndsAtRef.current = null;
    lastTickSecondRef.current = null;
    wasDisconnectedRef.current = false;
  }, [roomCode]);

  useEffect(() => {
    if (
      announcerOn &&
      snapshot &&
      snapshot.phase !== 'GAMEPLAY' &&
      snapshot.phase !== 'GAME_OVER'
    ) {
      preloadRoundTransitionClips(snapshot.roundIndex);
    }
  }, [announcerOn, snapshot]);

  // Suppress spurious replay sounds on the first resync snapshot after a WebSocket disconnect
  useEffect(() => {
    const prevStatus = prevConnectionStatusRef.current;
    prevConnectionStatusRef.current = connectionStatus;

    if (
      prevPhaseRef.current !== null &&
      prevStatus === 'connected' &&
      (connectionStatus === 'reconnecting' || connectionStatus === 'connecting')
    ) {
      wasDisconnectedRef.current = true;
    }
  }, [connectionStatus]);

  // Track phase & score transitions from live snapshots
  useEffect(() => {
    if (!snapshot) return;

    const totalScore = snapshot.team1Score + snapshot.team2Score;
    const prevPhase = prevPhaseRef.current;
    const prevRoundIndex = prevRoundIndexRef.current;
    const prevCurrentTeam = prevCurrentTeamRef.current;
    const prevScore = prevTotalScoreRef.current;
    const prevTurnEndsAt = prevTurnEndsAtRef.current;

    if (snapshot.phase !== 'GAMEPLAY' || !snapshot.turnEndsAt) {
      lastTickSecondRef.current = null;
    } else if (prevPhase !== 'GAMEPLAY' || prevTurnEndsAt !== snapshot.turnEndsAt) {
      lastTickSecondRef.current = Math.max(
        0,
        Math.ceil((snapshot.turnEndsAt - Date.now()) / 1000)
      );
    }

    prevPhaseRef.current = snapshot.phase;
    prevRoundIndexRef.current = snapshot.roundIndex;
    prevCurrentTeamRef.current = snapshot.currentTeam;
    prevTotalScoreRef.current = totalScore;
    prevTurnEndsAtRef.current = snapshot.turnEndsAt;

    // Never allow announcer speech during gameplay, pause, or lobby
    if (
      snapshot.phase === 'GAMEPLAY' ||
      snapshot.phase === 'PAUSED' ||
      snapshot.phase === 'LOBBY'
    ) {
      setAnnouncerBlocked(true);
    }

    // Never fire sounds on initial snapshot load
    if (prevPhase === null || prevScore === null) {
      return;
    }

    // Never fire spurious sounds on the first snapshot received after a reconnect
    if (wasDisconnectedRef.current) {
      wasDisconnectedRef.current = false;
      return;
    }

    const phaseChanged = snapshot.phase !== prevPhase;
    const stepAdvanced =
      phaseChanged ||
      prevRoundIndex !== snapshot.roundIndex ||
      prevCurrentTeam !== snapshot.currentTeam;

    if (stepAdvanced) {
      // Immediately cut off any announcer clip from a prior step
      stopAnnouncer();
    }

    // Optional opt-in Spectator Voice Announcer (OFF by default; transitions only, never gameplay)
    if (announcerOnRef.current) {
      if (snapshot.phase === 'TURN_START' && stepAdvanced) {
        setAnnouncerBlocked(false);
        if (
          prevPhase === 'LOBBY' ||
          prevPhase === 'ROUND_OVER' ||
          prevRoundIndex !== snapshot.roundIndex
        ) {
          announceRoundStart(snapshot.roundIndex, snapshot.currentTeam);
        } else if (prevPhase === 'TIMES_UP' || prevCurrentTeam !== snapshot.currentTeam) {
          announceTeamTurn(snapshot.currentTeam, tvSoundOnRef.current ? 180 : 0);
        }
      } else if (phaseChanged && snapshot.phase === 'TIMES_UP') {
        setAnnouncerBlocked(false);
        const nextTeam: 1 | 2 = snapshot.currentTeam === 1 ? 2 : 1;
        announceTimesUp(nextTeam, tvSoundOnRef.current ? 380 : 0);
      } else if (phaseChanged && snapshot.phase === 'ROUND_OVER') {
        setAnnouncerBlocked(false);
        announceRoundComplete(snapshot.roundIndex, tvSoundOnRef.current ? 380 : 0);
      } else if (phaseChanged && snapshot.phase === 'GAME_OVER') {
        setAnnouncerBlocked(false);
        const winner: 1 | 2 | 'tie' =
          snapshot.team1Score > snapshot.team2Score
            ? 1
            : snapshot.team2Score > snapshot.team1Score
              ? 2
              : 'tie';
        announceGameOver(winner, tvSoundOnRef.current ? 450 : 0);
      }
    }

    if (!tvSoundOnRef.current) return;

    if (phaseChanged) {
      if (snapshot.phase === 'TIMES_UP') {
        playSound('timesUp', { channel: 'spectator' });
        return;
      }
      if (snapshot.phase === 'ROUND_OVER') {
        playSound('roundOver', { channel: 'spectator' });
        return;
      }
      if (snapshot.phase === 'GAME_OVER') {
        playSound('gameOver', { channel: 'spectator' });
        return;
      }
    }

    if (snapshot.phase === 'GAMEPLAY' && totalScore > prevScore) {
      playSound('correct', { channel: 'spectator' });
    }
  }, [snapshot]);

  const gameplayTurnEndsAt =
    snapshot && snapshot.phase === 'GAMEPLAY' ? snapshot.turnEndsAt : null;

  useEffect(() => {
    if (!gameplayTurnEndsAt) {
      return;
    }

    const update = () => {
      const remaining = Math.max(0, Math.ceil((gameplayTurnEndsAt - Date.now()) / 1000));
      setLiveSeconds(remaining);

      if (!tvSoundOnRef.current) {
        lastTickSecondRef.current = remaining;
        return;
      }

      const prevSecond = lastTickSecondRef.current;
      if (prevSecond === null) {
        lastTickSecondRef.current = remaining;
        return;
      }

      if (remaining < prevSecond) {
        lastTickSecondRef.current = remaining;
        if (remaining === 10) {
          playSound('warning10s', { channel: 'spectator' });
        } else if (remaining >= 1 && remaining <= 5) {
          playCountdownTick(remaining, { channel: 'spectator' });
        }
      }
    };

    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [gameplayTurnEndsAt]);

  const handleToggleTvSound = useCallback(() => {
    const next = !tvSoundOn;
    tvSoundOnRef.current = next;
    setTvSoundOn(next);
    setSpectatorSfxEnabled(next);

    if (next) {
      // Sync refs to current state so enabling audio mid-game only fires future transitions
      if (snapshot) {
        prevPhaseRef.current = snapshot.phase;
        prevRoundIndexRef.current = snapshot.roundIndex;
        prevCurrentTeamRef.current = snapshot.currentTeam;
        prevTotalScoreRef.current = snapshot.team1Score + snapshot.team2Score;
        prevTurnEndsAtRef.current = snapshot.turnEndsAt;
        lastTickSecondRef.current =
          snapshot.phase === 'GAMEPLAY' && snapshot.turnEndsAt
            ? Math.max(0, Math.ceil((snapshot.turnEndsAt - Date.now()) / 1000))
            : null;
      }
      playToggleConfirm('spectator');
    }
    hapticTap();
  }, [tvSoundOn, snapshot]);

  const handleToggleAnnouncer = useCallback(() => {
    const next = !announcerOn;
    announcerOnRef.current = next;
    setAnnouncerOn(next);
    setSpectatorAnnouncerEnabled(next);

    if (next) {
      unlockAnnouncerAudio();
      if (snapshot) {
        prevPhaseRef.current = snapshot.phase;
        prevRoundIndexRef.current = snapshot.roundIndex;
        prevCurrentTeamRef.current = snapshot.currentTeam;
      }
    } else {
      stopAnnouncer();
    }
    hapticTap();
  }, [announcerOn, snapshot]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setShowQrModal(false);
    setCopiedLink(false);
  }, [roomCode]);

  useEffect(() => {
    if (connectionStatus === 'expired') {
      setShowQrModal(false);
    }
  }, [connectionStatus]);

  const handleCopyJoinLink = useCallback(async () => {
    hapticTap();
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(joinUrl);
        setCopiedLink(true);
        if (copiedTimerRef.current) {
          clearTimeout(copiedTimerRef.current);
        }
        copiedTimerRef.current = setTimeout(() => {
          setCopiedLink(false);
          copiedTimerRef.current = null;
        }, 2000);
        return;
      }
    } catch {
      // Fallback alert below
    }

    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.alert(`Join Link\n\n${joinUrl}`);
    } else {
      Alert.alert('Join Link', joinUrl);
    }
  }, [joinUrl]);

  const openQrModal = useCallback(() => {
    if (connectionStatus === 'expired') return;
    hapticTap();
    setShowQrModal(true);
  }, [connectionStatus]);

  const statusColor =
    connectionStatus === 'connected'
      ? '#16a34a'
      : connectionStatus === 'expired'
        ? '#dc2626'
        : '#d97706';

  const statusLabel =
    connectionStatus === 'connected'
      ? 'Live'
      : connectionStatus === 'expired'
        ? 'Expired'
        : 'Reconnecting...';

  const round = snapshot ? (ROUNDS[snapshot.roundIndex] ?? ROUNDS[0]) : ROUNDS[0];
  const progressPct =
    snapshot && snapshot.totalWords > 0
      ? Math.max(0, Math.min(100, Math.round((snapshot.wordsRemaining / snapshot.totalWords) * 100)))
      : 0;

  const isWaitingForHost = Boolean(
    snapshot && snapshot.phase === 'LOBBY' && snapshot.hostClaimed === false
  );
  const spacedRoomCode = roomCode.split('').join(' ');
  const displayJoinUrl = joinUrl.replace(/^https?:\/\//, '');
  const contentMaxWidth = isWide ? 860 : 440;
  const lobbyQrSize = isWide ? 196 : 120;
  const modalQrSize = isWide ? 256 : 204;

  const qrShareSubtitle = isWaitingForHost
    ? 'First player to scan becomes Host • Others add words'
    : snapshot?.phase === 'LOBBY'
      ? 'Scan to add 5+ words or watch live'
      : 'Scan to watch live timer & scoreboard';

  const completedWords = snapshot?.turnCompletedWords ?? [];
  const lastCompletedWord =
    completedWords.length > 0 ? completedWords[completedWords.length - 1] : null;
  const earlierCompletedWords =
    completedWords.length > 1
      ? completedWords
          .slice(0, -1)
          .map((word, idx) => ({ word, num: idx + 1 }))
          .reverse()
      : [];
  const completedWordsTeam =
    snapshot?.turnCompletedWordsTeam ??
    (snapshot?.phase === 'TURN_START'
      ? snapshot.currentTeam === 1
        ? 2
        : 1
      : (snapshot?.currentTeam ?? 1));
  const showCompletedWordsCard =
    Boolean(snapshot) &&
    snapshot!.phase !== 'LOBBY' &&
    snapshot!.phase !== 'GAME_OVER' &&
    completedWords.length > 0;
  const completedWordsHeading =
    snapshot?.phase === 'TURN_START'
      ? `LAST 60S TURN • TEAM ${completedWordsTeam}`
      : snapshot?.phase === 'TIMES_UP' || snapshot?.phase === 'ROUND_OVER'
        ? `TEAM ${completedWordsTeam} COMPLETED`
        : `COMPLETED THIS TURN • TEAM ${completedWordsTeam}`;

  return (
    <>
      <ScrollView contentContainerStyle={styles.container}>
        {/* Top Room & Live Indicator Row */}
        <View style={[styles.topBar, { maxWidth: contentMaxWidth }]}>
          <View style={styles.topLeft}>
            <TouchableOpacity
              onPress={openQrModal}
              disabled={connectionStatus === 'expired'}
              style={styles.roomPill}
              accessibilityRole="button"
              accessibilityLabel={`Show QR code for Room ${roomCode}`}
            >
              <Text style={styles.roomPillText}>ROOM {roomCode}</Text>
            </TouchableOpacity>
            <View style={styles.liveBadge}>
              <View style={[styles.liveDot, { backgroundColor: statusColor }]} />
              <Text style={[styles.liveText, { color: statusColor }]}>{statusLabel}</Text>
            </View>
          </View>

          <View style={styles.topRight}>
            {connectionStatus !== 'expired' && (
              <TouchableOpacity
                onPress={openQrModal}
                style={styles.qrTopPill}
                accessibilityRole="button"
                accessibilityLabel="Show room QR code"
              >
                <QrCodeIcon size={13} color="#1d4ed8" />
                <Text style={styles.qrTopPillText}>QR</Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={handleToggleAnnouncer}
              style={[
                styles.soundPill,
                announcerOn ? styles.soundPillActive : styles.soundPillMuted,
              ]}
              accessibilityRole="switch"
              accessibilityState={{ checked: announcerOn }}
              accessibilityLabel={
                announcerOn ? 'Mute spectator voice announcer' : 'Enable spectator voice announcer'
              }
            >
              <AnnouncerMicIcon
                enabled={announcerOn}
                size={13}
                color={announcerOn ? '#15803d' : '#64748b'}
              />
              <Text
                style={[
                  styles.soundPillText,
                  announcerOn ? styles.soundPillTextActive : styles.soundPillTextMuted,
                ]}
              >
                {announcerOn ? 'Voice On' : 'Voice Off'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleToggleTvSound}
              style={[styles.soundPill, tvSoundOn ? styles.soundPillActive : styles.soundPillMuted]}
              accessibilityRole="switch"
              accessibilityState={{ checked: tvSoundOn }}
              accessibilityLabel={tvSoundOn ? 'Mute TV spectator sound' : 'Enable TV spectator sound'}
            >
              <MaterialIcons
                name={tvSoundOn ? 'volume-up' : 'volume-off'}
                size={14}
                color={tvSoundOn ? '#15803d' : '#64748b'}
              />
              <Text
                style={[
                  styles.soundPillText,
                  tvSoundOn ? styles.soundPillTextActive : styles.soundPillTextMuted,
                ]}
              >
                {tvSoundOn ? 'SFX On' : 'SFX Off'}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={onExit} style={styles.exitBtn}>
              <Text style={styles.exitBtnText}>Exit</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View
          style={[
            styles.roleTag,
            { maxWidth: contentMaxWidth },
            isWaitingForHost && styles.roleTagWaitingHost,
          ]}
        >
          <Text
            style={[styles.roleTagText, isWaitingForHost && styles.roleTagTextWaitingHost]}
          >
            {isWaitingForHost
              ? 'TV ROOM OPEN • FIRST PLAYER TO JOIN BECOMES HOST'
              : 'SPECTATOR VIEW • ACTIVE WORD HIDDEN'}
            {snapshot && snapshot.spectatorCount > 0
              ? ` • ${snapshot.spectatorCount} WATCHING`
              : ''}
          </Text>
        </View>

        {connectionStatus === 'expired' ? (
          <View style={styles.card}>
            <Text style={[styles.cardTitle, { color: '#dc2626' }]}>Room Closed or Expired</Text>
            <Text style={styles.cardSub}>
              Room {roomCode} has ended. Head back to Home or open a new TV room to start again!
            </Text>
            {onOpenNewTvRoom && (
              <TouchableOpacity
                style={[styles.primaryBtn, { marginBottom: 8 }]}
                onPress={onOpenNewTvRoom}
                disabled={isCreatingTvRoom}
              >
                {isCreatingTvRoom ? (
                  <ActivityIndicator color="#ffffff" />
                ) : (
                  <Text style={styles.primaryBtnText}>Open New TV Room</Text>
                )}
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={onOpenNewTvRoom ? styles.outlineBtn : styles.primaryBtn}
              onPress={onExit}
            >
              <Text style={onOpenNewTvRoom ? styles.outlineBtnText : styles.primaryBtnText}>
                Back to Home
              </Text>
            </TouchableOpacity>
          </View>
        ) : !snapshot ? (
          <View style={styles.loadingBox}>
            <ActivityIndicator size="large" color="#3b82f6" />
            <Text style={styles.loadingText}>Connecting to Room {roomCode}...</Text>
          </View>
        ) : snapshot.phase === 'LOBBY' ? (
          <View style={[styles.section, { maxWidth: contentMaxWidth }]}>
            <Text style={[styles.pageTitle, isWide && styles.pageTitleWide]}>
              {isWaitingForHost ? 'Scan to Join as Host' : 'Waiting in Lobby'}
            </Text>
            <Text style={[styles.subtitle, isWide && styles.subtitleWide]}>
              {isWaitingForHost
                ? `First player to scan the QR code or enter ${roomCode} becomes Host.`
                : 'Host connected — scan to toss words into the bowl before the game starts.'}
            </Text>

            <View style={[styles.lobbyContentWrap, isWide && styles.lobbyContentWrapWide]}>
              {/* Prominent Scannable QR Card */}
              <View style={[styles.qrShareCard, isWide && styles.qrShareCardWide]}>
                <View style={isWide ? styles.qrShareColWide : styles.qrShareRowCompact}>
                  <TouchableOpacity
                    onPress={openQrModal}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel="Enlarge room QR code"
                  >
                    <QRCodeMatrix value={joinUrl} size={lobbyQrSize} />
                  </TouchableOpacity>

                  <View style={isWide ? styles.qrShareInfoWide : styles.qrShareInfoCompact}>
                    <Text style={styles.qrCodeLabel}>ROOM CODE</Text>
                    <Text
                      style={[styles.qrCodeDigits, isWide && styles.qrCodeDigitsWide]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                    >
                      {spacedRoomCode}
                    </Text>
                    <Text style={styles.qrScanHint}>{qrShareSubtitle}</Text>
                    <View style={styles.qrBtnRow}>
                      <TouchableOpacity
                        style={styles.qrActionBtn}
                        onPress={() => void handleCopyJoinLink()}
                      >
                        {copiedLink ? (
                          <CheckIcon size={12} color="#15803d" />
                        ) : (
                          <CopyLinkIcon size={12} color="#0369a1" />
                        )}
                        <Text
                          style={[
                            styles.qrActionBtnText,
                            copiedLink && styles.qrActionBtnTextCopied,
                          ]}
                        >
                          {copiedLink ? 'Copied!' : 'Copy Link'}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.qrActionBtnMuted} onPress={openQrModal}>
                        <ExpandIcon size={12} color="#475569" />
                        <Text style={styles.qrActionBtnMutedText}>Enlarge</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              </View>

              {/* Live Bowl Status & Host Connection Status */}
              <View style={[styles.lobbyStatsCol, isWide && styles.lobbyStatsColWide]}>
                <View
                  style={[
                    styles.hostStatusPill,
                    isWaitingForHost
                      ? styles.hostStatusPillWaiting
                      : styles.hostStatusPillConnected,
                  ]}
                >
                  <View
                    style={[
                      styles.hostStatusDot,
                      { backgroundColor: isWaitingForHost ? '#d97706' : '#16a34a' },
                    ]}
                  />
                  <Text
                    style={[
                      styles.hostStatusText,
                      isWaitingForHost
                        ? styles.hostStatusTextWaiting
                        : styles.hostStatusTextConnected,
                    ]}
                  >
                    {isWaitingForHost ? 'Waiting for Host to scan...' : 'Host Connected'}
                  </Text>
                </View>

                <View style={[styles.bigStatCard, isWide && styles.bigStatCardWide]}>
                  <Text style={[styles.bigStatNumber, isWide && styles.bigStatNumberWide]}>
                    {snapshot.totalWords}
                  </Text>
                  <Text style={styles.bigStatLabel}>Words in the Bowl</Text>
                  <Text style={styles.statBreakdown}>
                    {snapshot.remoteWordCount} from {snapshot.submissions}{' '}
                    {snapshot.submissions === 1 ? 'submission' : 'submissions'}
                    {snapshot.hostWordCount > 0 ? ` • ${snapshot.hostWordCount} added by host` : ''}
                  </Text>
                </View>

                {onSwitchToAddWords && (
                  <TouchableOpacity style={styles.outlineBtn} onPress={onSwitchToAddWords}>
                    <Text style={styles.outlineBtnText}>+ Toss 5+ Words into Bowl</Text>
                  </TouchableOpacity>
                )}

                {isWaitingForHost && onClaimHost && (
                  <TouchableOpacity
                    style={[styles.claimHostBtn, isClaimingHost && { opacity: 0.7 }]}
                    onPress={onClaimHost}
                    disabled={isClaimingHost}
                  >
                    {isClaimingHost ? (
                      <ActivityIndicator size="small" color="#4338ca" />
                    ) : (
                      <Text style={styles.claimHostBtnText}>Claim Host on This Device</Text>
                    )}
                  </TouchableOpacity>
                )}
              </View>
            </View>
          </View>
        ) : (
          <View style={[styles.section, { maxWidth: contentMaxWidth }]}>
            <View
              style={[
                styles.gameLayoutWrap,
                isWide && snapshot.phase !== 'GAME_OVER' && styles.gameLayoutWrapWide,
              ]}
            >
              <View style={styles.gameMainCol}>
                {/* Round Header */}
                <Text style={[styles.roundTitle, isWide && styles.roundTitleWide]}>
                  Round {snapshot.roundIndex + 1}: {round.name}
                </Text>
                <Text style={[styles.roundDesc, isWide && styles.roundDescWide]}>{round.desc}</Text>

                {/* Live Scoreboard */}
                <View style={styles.scoreRow}>
                  <View
                    style={[
                      styles.teamCard,
                      snapshot.phase !== 'GAME_OVER' &&
                        snapshot.currentTeam === 1 &&
                        styles.teamCardActive,
                    ]}
                  >
                    <Text style={styles.teamLabel}>TEAM 1</Text>
                    <Text style={[styles.teamScore, isWide && styles.teamScoreWide]}>
                      {snapshot.team1Score}
                    </Text>
                    {snapshot.phase !== 'GAME_OVER' && snapshot.currentTeam === 1 && (
                      <Text style={styles.activeTurnPill}>ACTIVE TURN</Text>
                    )}
                  </View>

                  <View
                    style={[
                      styles.teamCard,
                      snapshot.phase !== 'GAME_OVER' &&
                        snapshot.currentTeam === 2 &&
                        styles.teamCardActive,
                    ]}
                  >
                    <Text style={styles.teamLabel}>TEAM 2</Text>
                    <Text style={[styles.teamScore, isWide && styles.teamScoreWide]}>
                      {snapshot.team2Score}
                    </Text>
                    {snapshot.phase !== 'GAME_OVER' && snapshot.currentTeam === 2 && (
                      <Text style={styles.activeTurnPill}>ACTIVE TURN</Text>
                    )}
                  </View>
                </View>

                {/* Phase-Specific Timer / Status Banner */}
                {snapshot.phase === 'GAMEPLAY' && (
                  <View
                    style={[styles.timerCard, liveSeconds <= 10 && styles.timerCardUrgent]}
                  >
                    <Text style={styles.timerLabel}>TEAM {snapshot.currentTeam} TIME LEFT</Text>
                    <Text
                      style={[
                        styles.timerDigits,
                        isWide && styles.timerDigitsWide,
                        liveSeconds <= 10 && styles.timerDigitsUrgent,
                      ]}
                    >
                      {liveSeconds}s
                    </Text>
                  </View>
                )}

                {snapshot.phase === 'TURN_START' && (
                  <View style={styles.statusBannerBlue}>
                    <Text style={styles.statusBannerTitle}>
                      Team {snapshot.currentTeam}&apos;s Turn
                    </Text>
                    <Text style={styles.statusBannerSub}>
                      Waiting for clue-giver to tap Begin on the host phone...
                    </Text>
                  </View>
                )}

                {snapshot.phase === 'TIMES_UP' && (
                  <View style={styles.statusBannerRed}>
                    <Text style={[styles.statusBannerTitle, { color: '#ffffff' }]}>
                      Time&apos;s Up!
                    </Text>
                    <Text style={[styles.statusBannerSub, { color: '#fee2e2' }]}>
                      Passing the host phone to the next team...
                    </Text>
                  </View>
                )}

                {snapshot.phase === 'ROUND_OVER' && (
                  <View style={styles.statusBannerGreen}>
                    <Text style={[styles.statusBannerTitle, { color: '#ffffff' }]}>
                      Round Complete!
                    </Text>
                    <Text style={[styles.statusBannerSub, { color: '#dcfce7' }]}>
                      Getting ready for the next round...
                    </Text>
                  </View>
                )}

                {snapshot.phase === 'PAUSED' && (
                  <View style={styles.statusBannerAmber}>
                    <Text style={[styles.statusBannerTitle, { color: '#92400e' }]}>
                      Game Paused
                    </Text>
                    <Text style={[styles.statusBannerSub, { color: '#92400e' }]}>
                      The host paused the game
                      {snapshot.pausedTimeLeft ? ` (${snapshot.pausedTimeLeft}s left on clock)` : ''}.
                    </Text>
                  </View>
                )}

                {snapshot.phase === 'GAME_OVER' && (
                  <View style={styles.statusBannerWinner}>
                    <Text style={styles.winnerTitle}>
                      {snapshot.team1Score > snapshot.team2Score
                        ? 'Team 1 Wins!'
                        : snapshot.team2Score > snapshot.team1Score
                          ? 'Team 2 Wins!'
                          : "It's a Tie!"}
                    </Text>
                    <Text style={styles.winnerSub}>Final Score • Thanks for playing!</Text>
                    <View style={styles.gameOverActions}>
                      {onOpenNewTvRoom && (
                        <TouchableOpacity
                          style={[styles.primaryBtn, { marginTop: 12 }]}
                          onPress={onOpenNewTvRoom}
                          disabled={isCreatingTvRoom}
                        >
                          {isCreatingTvRoom ? (
                            <ActivityIndicator color="#ffffff" />
                          ) : (
                            <Text style={styles.primaryBtnText}>Open New TV Room</Text>
                          )}
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={[
                          onOpenNewTvRoom ? styles.outlineBtn : styles.primaryBtn,
                          { marginTop: onOpenNewTvRoom ? 8 : 14 },
                        ]}
                        onPress={onExit}
                      >
                        <Text
                          style={onOpenNewTvRoom ? styles.outlineBtnText : styles.primaryBtnText}
                        >
                          Back to Home
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {/* Completed Words in This 60s Turn (with clear Last Word highlight) */}
                {showCompletedWordsCard && lastCompletedWord && (
                  <View style={styles.completedWordsCard}>
                    <View style={styles.completedWordsHeader}>
                      <Text style={styles.completedWordsHeading}>{completedWordsHeading}</Text>
                      <View style={styles.completedWordsCountPill}>
                        <Text style={styles.completedWordsCountText}>
                          {completedWords.length}{' '}
                          {completedWords.length === 1 ? 'WORD' : 'WORDS'}
                        </Text>
                      </View>
                    </View>

                    <View style={[styles.lastWordBox, isWide && styles.lastWordBoxWide]}>
                      <View style={styles.lastWordMetaRow}>
                        <View style={styles.lastWordBadge}>
                          <CheckIcon size={12} color="#ffffff" />
                          <Text style={styles.lastWordBadgeText}>LAST WORD</Text>
                        </View>
                        <Text style={styles.lastWordOrderText}>#{completedWords.length}</Text>
                      </View>
                      <Text
                        style={[styles.lastWordText, isWide && styles.lastWordTextWide]}
                        numberOfLines={2}
                        adjustsFontSizeToFit
                      >
                        {lastCompletedWord}
                      </Text>
                    </View>

                    {earlierCompletedWords.length > 0 && (
                      <View style={styles.earlierWordsSection}>
                        <Text style={styles.earlierWordsLabel}>EARLIER THIS TURN</Text>
                        <View style={styles.earlierWordsWrap}>
                          {earlierCompletedWords.map((item) => (
                            <View
                              key={`${item.num}-${item.word}`}
                              style={styles.earlierWordChip}
                            >
                              <View style={styles.earlierWordNumBadge}>
                                <Text style={styles.earlierWordNumText}>{item.num}</Text>
                              </View>
                              <Text
                                style={[
                                  styles.earlierWordText,
                                  isWide && styles.earlierWordTextWide,
                                ]}
                              >
                                {item.word}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}
                  </View>
                )}

                {/* Bowl Remaining Progress Card */}
                <View style={styles.bowlProgressCard}>
                  <View style={styles.bowlProgressHeader}>
                    <Text style={styles.bowlProgressLabel}>Words Remaining in Bowl</Text>
                    <Text style={styles.bowlProgressNumbers}>
                      {snapshot.wordsRemaining} / {snapshot.totalWords}
                    </Text>
                  </View>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${progressPct}%` }]} />
                  </View>
                </View>
              </View>

              {/* TV Side QR Panel during active rounds */}
              {isWide && snapshot.phase !== 'GAME_OVER' && (
                <View style={styles.tvSideQrCard}>
                  <Text style={styles.tvSideQrBadge}>SHARE ROOM</Text>
                  <TouchableOpacity
                    onPress={openQrModal}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel="Enlarge room QR code"
                  >
                    <QRCodeMatrix value={joinUrl} size={156} />
                  </TouchableOpacity>
                  <Text style={styles.tvSideRoomCode}>{spacedRoomCode}</Text>
                  <Text style={styles.tvSideQrHint}>Scan to watch live scoreboard</Text>
                  <View style={styles.qrBtnRow}>
                    <TouchableOpacity
                      style={styles.qrActionBtn}
                      onPress={() => void handleCopyJoinLink()}
                    >
                      {copiedLink ? (
                        <CheckIcon size={12} color="#15803d" />
                      ) : (
                        <CopyLinkIcon size={12} color="#0369a1" />
                      )}
                      <Text
                        style={[
                          styles.qrActionBtnText,
                          copiedLink && styles.qrActionBtnTextCopied,
                        ]}
                      >
                        {copiedLink ? 'Copied!' : 'Copy'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.qrActionBtnMuted} onPress={openQrModal}>
                      <ExpandIcon size={12} color="#475569" />
                      <Text style={styles.qrActionBtnMutedText}>Zoom</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Enlarged QR Code Modal for TV & Room Sharing */}
      {showQrModal && connectionStatus !== 'expired' && (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setShowQrModal(false)}
        >
          <View style={styles.modalOverlay}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => setShowQrModal(false)}
              accessibilityRole="button"
              accessibilityLabel="Close QR code dialog"
            />
            <View style={styles.qrModalCard} accessibilityViewIsModal>
              <Text style={styles.qrModalBadge}>
                {isWaitingForHost ? 'JOIN AS HOST' : 'JOIN ROOM'}
              </Text>
              <Text style={styles.qrModalTitle}>Room {spacedRoomCode}</Text>
              <Text style={styles.qrModalSub}>{qrShareSubtitle}</Text>

              <View style={styles.qrModalMatrixWrap}>
                <QRCodeMatrix value={joinUrl} size={modalQrSize} />
              </View>

              <Text style={styles.qrModalUrl} numberOfLines={1} ellipsizeMode="middle">
                {displayJoinUrl}
              </Text>

              <View style={styles.qrModalActions}>
                <TouchableOpacity
                  style={styles.qrModalCopyBtn}
                  onPress={() => void handleCopyJoinLink()}
                >
                  {copiedLink ? (
                    <CheckIcon size={14} color="#15803d" />
                  ) : (
                    <CopyLinkIcon size={14} color="#0369a1" />
                  )}
                  <Text
                    style={[
                      styles.qrModalCopyText,
                      copiedLink && styles.qrActionBtnTextCopied,
                    ]}
                  >
                    {copiedLink ? 'Copied!' : 'Copy Link'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.qrModalCloseBtn}
                  onPress={() => setShowQrModal(false)}
                >
                  <Text style={styles.qrModalCloseText}>Done</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    backgroundColor: '#ffffff',
  },
  topBar: {
    width: '100%',
    maxWidth: 440,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  soundPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 16,
    borderWidth: 1,
  },
  soundPillActive: {
    backgroundColor: '#f0fdf4',
    borderColor: '#86efac',
  },
  soundPillMuted: {
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
  },
  soundPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  soundPillTextActive: {
    color: '#15803d',
  },
  soundPillTextMuted: {
    color: '#64748b',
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
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f9fafb',
    borderColor: '#e5e7eb',
    borderWidth: 1,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 16,
    gap: 5,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  liveText: {
    fontSize: 11,
    fontWeight: '700',
  },
  exitBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  exitBtnText: {
    color: '#6b7280',
    fontSize: 13,
    fontWeight: '600',
  },
  roleTag: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    paddingVertical: 5,
    paddingHorizontal: 10,
    marginBottom: 10,
    alignItems: 'center',
  },
  roleTagText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  section: {
    width: '100%',
    maxWidth: 440,
    alignItems: 'center',
  },
  loadingBox: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 10,
    fontSize: 14,
    color: '#6b7280',
  },
  pageTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 4,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: '#6b7280',
    marginBottom: 12,
    textAlign: 'center',
  },
  bigStatCard: {
    width: '100%',
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
    borderWidth: 1.5,
    borderRadius: 14,
    paddingVertical: 18,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  bigStatNumber: {
    fontSize: 44,
    fontWeight: '900',
    color: '#1e3a8a',
  },
  bigStatLabel: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1e40af',
    marginTop: 2,
  },
  statBreakdown: {
    fontSize: 12,
    color: '#3b82f6',
    marginTop: 6,
    textAlign: 'center',
  },
  roundTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
  },
  roundDesc: {
    fontSize: 13,
    color: '#4b5563',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 10,
  },
  scoreRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
    marginBottom: 10,
  },
  teamCard: {
    flex: 1,
    backgroundColor: '#f9fafb',
    borderColor: '#e5e7eb',
    borderWidth: 1.5,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  teamCardActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#3b82f6',
  },
  teamLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#6b7280',
    letterSpacing: 1,
  },
  teamScore: {
    fontSize: 32,
    fontWeight: '900',
    color: '#111827',
    marginVertical: 1,
  },
  activeTurnPill: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1d4ed8',
    backgroundColor: '#dbeafe',
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 10,
    marginTop: 2,
    overflow: 'hidden',
  },
  timerCard: {
    width: '100%',
    backgroundColor: '#f8fafc',
    borderColor: '#cbd5e1',
    borderWidth: 2,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  timerCardUrgent: {
    backgroundColor: '#fef2f2',
    borderColor: '#ef4444',
  },
  timerLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 1,
  },
  timerDigits: {
    fontSize: 52,
    fontWeight: '900',
    color: '#0f172a',
    marginTop: 2,
  },
  timerDigitsUrgent: {
    color: '#dc2626',
  },
  statusBannerBlue: {
    width: '100%',
    backgroundColor: '#eff6ff',
    borderColor: '#93c5fd',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  statusBannerRed: {
    width: '100%',
    backgroundColor: '#ef4444',
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  statusBannerGreen: {
    width: '100%',
    backgroundColor: '#22c55e',
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  statusBannerAmber: {
    width: '100%',
    backgroundColor: '#fef3c7',
    borderColor: '#fcd34d',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  statusBannerWinner: {
    width: '100%',
    backgroundColor: '#f0fdf4',
    borderColor: '#86efac',
    borderWidth: 2,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    marginBottom: 10,
  },
  statusBannerTitle: {
    fontSize: 21,
    fontWeight: '800',
    color: '#1e3a8a',
    textAlign: 'center',
  },
  statusBannerSub: {
    fontSize: 13,
    color: '#3b82f6',
    marginTop: 4,
    textAlign: 'center',
  },
  winnerTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: '#15803d',
    textAlign: 'center',
  },
  winnerSub: {
    fontSize: 14,
    color: '#166534',
    marginTop: 2,
  },
  bowlProgressCard: {
    width: '100%',
    backgroundColor: '#f9fafb',
    borderColor: '#e5e7eb',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  bowlProgressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  bowlProgressLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#374151',
  },
  bowlProgressNumbers: {
    fontSize: 15,
    fontWeight: '800',
    color: '#1d4ed8',
  },
  progressTrack: {
    width: '100%',
    height: 8,
    backgroundColor: '#e5e7eb',
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#3b82f6',
    borderRadius: 4,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#f3f4f6',
    borderRadius: 16,
    padding: 18,
    alignItems: 'center',
  },
  cardTitle: {
    fontSize: 20,
    fontWeight: '800',
    marginBottom: 6,
    textAlign: 'center',
  },
  cardSub: {
    fontSize: 14,
    color: '#4b5563',
    textAlign: 'center',
    marginBottom: 14,
    lineHeight: 20,
  },
  primaryBtn: {
    backgroundColor: '#3b82f6',
    paddingVertical: 11,
    paddingHorizontal: 22,
    borderRadius: 24,
    width: '100%',
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  outlineBtn: {
    borderWidth: 1.5,
    borderColor: '#3b82f6',
    backgroundColor: '#ffffff',
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
  },
  outlineBtnText: {
    color: '#2563eb',
    fontSize: 14,
    fontWeight: '700',
  },
  qrTopPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: '#eff6ff',
    borderColor: '#93c5fd',
  },
  qrTopPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#1d4ed8',
  },
  roleTagWaitingHost: {
    backgroundColor: '#fef3c7',
    borderWidth: 1,
    borderColor: '#fde68a',
  },
  roleTagTextWaitingHost: {
    color: '#92400e',
  },
  pageTitleWide: {
    fontSize: 32,
  },
  subtitleWide: {
    fontSize: 16,
    marginBottom: 16,
  },
  lobbyContentWrap: {
    width: '100%',
    gap: 10,
  },
  lobbyContentWrapWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 18,
  },
  qrShareCard: {
    width: '100%',
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 12,
  },
  qrShareCardWide: {
    flex: 1.15,
    padding: 20,
    justifyContent: 'center',
  },
  qrShareRowCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  qrShareColWide: {
    alignItems: 'center',
    gap: 12,
  },
  qrShareInfoCompact: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  qrShareInfoWide: {
    width: '100%',
    alignItems: 'center',
  },
  qrCodeLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 1.1,
  },
  qrCodeDigits: {
    fontSize: 28,
    fontWeight: '900',
    color: '#0f172a',
    letterSpacing: 2,
    marginTop: 2,
  },
  qrCodeDigitsWide: {
    fontSize: 38,
    letterSpacing: 4,
    marginTop: 4,
  },
  qrScanHint: {
    fontSize: 12,
    color: '#475569',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 8,
    lineHeight: 16,
  },
  qrBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  qrActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: '#e0f2fe',
  },
  qrActionBtnText: {
    color: '#0369a1',
    fontSize: 12,
    fontWeight: '700',
  },
  qrActionBtnTextCopied: {
    color: '#15803d',
  },
  qrActionBtnMuted: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  qrActionBtnMutedText: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '700',
  },
  lobbyStatsCol: {
    width: '100%',
    alignItems: 'center',
  },
  lobbyStatsColWide: {
    flex: 1,
    justifyContent: 'center',
  },
  hostStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    width: '100%',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 8,
  },
  hostStatusPillWaiting: {
    backgroundColor: '#fffbeb',
    borderColor: '#fde68a',
  },
  hostStatusPillConnected: {
    backgroundColor: '#f0fdf4',
    borderColor: '#86efac',
  },
  hostStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  hostStatusText: {
    fontSize: 13,
    fontWeight: '700',
  },
  hostStatusTextWaiting: {
    color: '#92400e',
  },
  hostStatusTextConnected: {
    color: '#15803d',
  },
  bigStatCardWide: {
    paddingVertical: 24,
  },
  bigStatNumberWide: {
    fontSize: 56,
  },
  claimHostBtn: {
    marginTop: 8,
    width: '100%',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#eef2ff',
    borderWidth: 1,
    borderColor: '#c7d2fe',
    alignItems: 'center',
    justifyContent: 'center',
  },
  claimHostBtnText: {
    color: '#4338ca',
    fontSize: 13,
    fontWeight: '700',
  },
  gameLayoutWrap: {
    width: '100%',
    alignItems: 'center',
  },
  gameLayoutWrapWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 18,
  },
  gameMainCol: {
    width: '100%',
    flex: 1,
    alignItems: 'center',
  },
  roundTitleWide: {
    fontSize: 30,
  },
  roundDescWide: {
    fontSize: 15,
    marginBottom: 14,
  },
  teamScoreWide: {
    fontSize: 44,
  },
  timerDigitsWide: {
    fontSize: 72,
  },
  gameOverActions: {
    width: '100%',
    alignItems: 'center',
  },
  tvSideQrCard: {
    width: 224,
    backgroundColor: '#f8fafc',
    borderColor: '#e2e8f0',
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
    alignItems: 'center',
    marginTop: 6,
  },
  tvSideQrBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1d4ed8',
    backgroundColor: '#dbeafe',
    paddingVertical: 3,
    paddingHorizontal: 9,
    borderRadius: 10,
    marginBottom: 10,
    letterSpacing: 0.9,
    overflow: 'hidden',
  },
  tvSideRoomCode: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0f172a',
    letterSpacing: 2,
    marginTop: 10,
  },
  tvSideQrHint: {
    fontSize: 12,
    color: '#64748b',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 10,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  qrModalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#ffffff',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 18,
    elevation: 8,
  },
  qrModalBadge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1d4ed8',
    backgroundColor: '#dbeafe',
    paddingVertical: 3,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 6,
    letterSpacing: 1,
    overflow: 'hidden',
  },
  qrModalTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: '#0f172a',
    letterSpacing: 2,
    textAlign: 'center',
  },
  qrModalSub: {
    fontSize: 13,
    color: '#475569',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 14,
  },
  qrModalMatrixWrap: {
    marginBottom: 12,
  },
  qrModalUrl: {
    fontSize: 12,
    color: '#64748b',
    marginBottom: 16,
    maxWidth: '100%',
    textAlign: 'center',
  },
  qrModalActions: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  qrModalCopyBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#e0f2fe',
  },
  qrModalCopyText: {
    color: '#0369a1',
    fontSize: 14,
    fontWeight: '700',
  },
  qrModalCloseBtn: {
    flex: 1,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#3b82f6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrModalCloseText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  completedWordsCard: {
    width: '100%',
    backgroundColor: '#f8fafc',
    borderColor: '#cbd5e1',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 12,
    marginBottom: 10,
  },
  completedWordsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  completedWordsHeading: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.8,
    flexShrink: 1,
  },
  completedWordsCountPill: {
    backgroundColor: '#dcfce7',
    borderColor: '#86efac',
    borderWidth: 1,
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  completedWordsCountText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#15803d',
    letterSpacing: 0.6,
  },
  lastWordBox: {
    width: '100%',
    backgroundColor: '#ecfdf5',
    borderColor: '#22c55e',
    borderWidth: 2,
    borderRadius: 12,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  lastWordBoxWide: {
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  lastWordMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 4,
  },
  lastWordBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#16a34a',
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  lastWordBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  lastWordOrderText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#15803d',
  },
  lastWordText: {
    fontSize: 22,
    fontWeight: '900',
    color: '#064e3b',
    textAlign: 'center',
  },
  lastWordTextWide: {
    fontSize: 30,
  },
  earlierWordsSection: {
    width: '100%',
    marginTop: 9,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    alignItems: 'center',
  },
  earlierWordsLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  earlierWordsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
    width: '100%',
  },
  earlierWordChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ffffff',
    borderColor: '#cbd5e1',
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 4,
    paddingLeft: 5,
    paddingRight: 10,
  },
  earlierWordNumBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  earlierWordNumText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#475569',
  },
  earlierWordText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1e293b',
  },
  earlierWordTextWide: {
    fontSize: 14,
  },
});

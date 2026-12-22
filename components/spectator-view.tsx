import { SocketConnectionStatus } from '@/utils/room-socket';
import { PublicGameSnapshot, ROUNDS } from '@/utils/types';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

interface SpectatorViewProps {
  roomCode: string;
  snapshot: PublicGameSnapshot | null;
  connectionStatus: SocketConnectionStatus;
  onExit: () => void;
  onSwitchToAddWords?: () => void;
}

export function SpectatorView({
  roomCode,
  snapshot,
  connectionStatus,
  onExit,
  onSwitchToAddWords,
}: SpectatorViewProps) {
  const [liveSeconds, setLiveSeconds] = useState<number>(60);

  useEffect(() => {
    if (!snapshot || snapshot.phase !== 'GAMEPLAY' || !snapshot.turnEndsAt) {
      return;
    }

    const targetEnd = snapshot.turnEndsAt;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((targetEnd - Date.now()) / 1000));
      setLiveSeconds(remaining);
    };

    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [snapshot]);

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

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Top Room & Live Indicator Row */}
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <View style={styles.roomPill}>
            <Text style={styles.roomPillText}>ROOM {roomCode}</Text>
          </View>
          <View style={styles.liveBadge}>
            <View style={[styles.liveDot, { backgroundColor: statusColor }]} />
            <Text style={[styles.liveText, { color: statusColor }]}>{statusLabel}</Text>
          </View>
        </View>

        <TouchableOpacity onPress={onExit} style={styles.exitBtn}>
          <Text style={styles.exitBtnText}>Exit</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.roleTag}>
        <Text style={styles.roleTagText}>
          SPECTATOR VIEW • WORDS HIDDEN
          {snapshot && snapshot.spectatorCount > 0
            ? ` • ${snapshot.spectatorCount} WATCHING`
            : ''}
        </Text>
      </View>

      {connectionStatus === 'expired' ? (
        <View style={styles.card}>
          <Text style={[styles.cardTitle, { color: '#dc2626' }]}>Room Closed or Expired</Text>
          <Text style={styles.cardSub}>
            Room {roomCode} has ended. Head back to Home to join or host a new game!
          </Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={onExit}>
            <Text style={styles.primaryBtnText}>Back to Home</Text>
          </TouchableOpacity>
        </View>
      ) : !snapshot ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color="#3b82f6" />
          <Text style={styles.loadingText}>Connecting to Room {roomCode}...</Text>
        </View>
      ) : snapshot.phase === 'LOBBY' ? (
        <View style={styles.section}>
          <Text style={styles.pageTitle}>Waiting in Lobby</Text>
          <Text style={styles.subtitle}>The host hasn&apos;t started the game yet.</Text>

          <View style={styles.bigStatCard}>
            <Text style={styles.bigStatNumber}>{snapshot.totalWords}</Text>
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
        </View>
      ) : (
        <View style={styles.section}>
          {/* Round Header */}
          <Text style={styles.roundTitle}>
            Round {snapshot.roundIndex + 1}: {round.name}
          </Text>
          <Text style={styles.roundDesc}>{round.desc}</Text>

          {/* Live Scoreboard */}
          <View style={styles.scoreRow}>
            <View
              style={[
                styles.teamCard,
                snapshot.phase !== 'GAME_OVER' && snapshot.currentTeam === 1 && styles.teamCardActive,
              ]}
            >
              <Text style={styles.teamLabel}>TEAM 1</Text>
              <Text style={styles.teamScore}>{snapshot.team1Score}</Text>
              {snapshot.phase !== 'GAME_OVER' && snapshot.currentTeam === 1 && (
                <Text style={styles.activeTurnPill}>ACTIVE TURN</Text>
              )}
            </View>

            <View
              style={[
                styles.teamCard,
                snapshot.phase !== 'GAME_OVER' && snapshot.currentTeam === 2 && styles.teamCardActive,
              ]}
            >
              <Text style={styles.teamLabel}>TEAM 2</Text>
              <Text style={styles.teamScore}>{snapshot.team2Score}</Text>
              {snapshot.phase !== 'GAME_OVER' && snapshot.currentTeam === 2 && (
                <Text style={styles.activeTurnPill}>ACTIVE TURN</Text>
              )}
            </View>
          </View>

          {/* Phase-Specific Timer / Status Banner */}
          {snapshot.phase === 'GAMEPLAY' && (
            <View
              style={[
                styles.timerCard,
                liveSeconds <= 10 && styles.timerCardUrgent,
              ]}
            >
              <Text style={styles.timerLabel}>TEAM {snapshot.currentTeam} TIME LEFT</Text>
              <Text style={[styles.timerDigits, liveSeconds <= 10 && styles.timerDigitsUrgent]}>
                {liveSeconds}s
              </Text>
            </View>
          )}

          {snapshot.phase === 'TURN_START' && (
            <View style={styles.statusBannerBlue}>
              <Text style={styles.statusBannerTitle}>Team {snapshot.currentTeam}&apos;s Turn</Text>
              <Text style={styles.statusBannerSub}>
                Waiting for clue-giver to tap Begin on the host phone...
              </Text>
            </View>
          )}

          {snapshot.phase === 'TIMES_UP' && (
            <View style={styles.statusBannerRed}>
              <Text style={[styles.statusBannerTitle, { color: '#ffffff' }]}>Time&apos;s Up!</Text>
              <Text style={[styles.statusBannerSub, { color: '#fee2e2' }]}>
                Passing the host phone to the next team...
              </Text>
            </View>
          )}

          {snapshot.phase === 'ROUND_OVER' && (
            <View style={styles.statusBannerGreen}>
              <Text style={[styles.statusBannerTitle, { color: '#ffffff' }]}>Round Complete!</Text>
              <Text style={[styles.statusBannerSub, { color: '#dcfce7' }]}>
                Getting ready for the next round...
              </Text>
            </View>
          )}

          {snapshot.phase === 'PAUSED' && (
            <View style={styles.statusBannerAmber}>
              <Text style={[styles.statusBannerTitle, { color: '#92400e' }]}>Game Paused</Text>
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
              <TouchableOpacity style={[styles.primaryBtn, { marginTop: 14 }]} onPress={onExit}>
                <Text style={styles.primaryBtnText}>Back to Home</Text>
              </TouchableOpacity>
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
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    alignItems: 'center',
    paddingVertical: 20,
    paddingHorizontal: 20,
    backgroundColor: '#ffffff',
  },
  topBar: {
    width: '100%',
    maxWidth: 440,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  topLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  roomPill: {
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
    borderWidth: 1,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
  },
  roomPillText: {
    color: '#1d4ed8',
    fontWeight: '700',
    fontSize: 13,
    letterSpacing: 0.8,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#f9fafb',
    borderColor: '#e5e7eb',
    borderWidth: 1,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 20,
    gap: 6,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  liveText: {
    fontSize: 12,
    fontWeight: '700',
  },
  exitBtn: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  exitBtnText: {
    color: '#6b7280',
    fontSize: 14,
    fontWeight: '600',
  },
  roleTag: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#f1f5f9',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 12,
    marginBottom: 18,
    alignItems: 'center',
  },
  roleTagText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.9,
  },
  section: {
    width: '100%',
    maxWidth: 440,
    alignItems: 'center',
  },
  loadingBox: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 15,
    color: '#6b7280',
  },
  pageTitle: {
    fontSize: 28,
    fontWeight: '800',
    color: '#111827',
    marginBottom: 6,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 15,
    color: '#6b7280',
    marginBottom: 20,
    textAlign: 'center',
  },
  bigStatCard: {
    width: '100%',
    backgroundColor: '#eff6ff',
    borderColor: '#bfdbfe',
    borderWidth: 1.5,
    borderRadius: 18,
    paddingVertical: 28,
    paddingHorizontal: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  bigStatNumber: {
    fontSize: 54,
    fontWeight: '900',
    color: '#1e3a8a',
  },
  bigStatLabel: {
    fontSize: 17,
    fontWeight: '700',
    color: '#1e40af',
    marginTop: 2,
  },
  statBreakdown: {
    fontSize: 13,
    color: '#3b82f6',
    marginTop: 8,
    textAlign: 'center',
  },
  roundTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#111827',
    textAlign: 'center',
  },
  roundDesc: {
    fontSize: 14,
    color: '#4b5563',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 18,
  },
  scoreRow: {
    flexDirection: 'row',
    width: '100%',
    gap: 12,
    marginBottom: 16,
  },
  teamCard: {
    flex: 1,
    backgroundColor: '#f9fafb',
    borderColor: '#e5e7eb',
    borderWidth: 1.5,
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  teamCardActive: {
    backgroundColor: '#eff6ff',
    borderColor: '#3b82f6',
  },
  teamLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#6b7280',
    letterSpacing: 1,
  },
  teamScore: {
    fontSize: 40,
    fontWeight: '900',
    color: '#111827',
    marginVertical: 2,
  },
  activeTurnPill: {
    fontSize: 10,
    fontWeight: '800',
    color: '#1d4ed8',
    backgroundColor: '#dbeafe',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 10,
    marginTop: 4,
    overflow: 'hidden',
  },
  timerCard: {
    width: '100%',
    backgroundColor: '#f8fafc',
    borderColor: '#cbd5e1',
    borderWidth: 2,
    borderRadius: 18,
    paddingVertical: 24,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginBottom: 16,
  },
  timerCardUrgent: {
    backgroundColor: '#fef2f2',
    borderColor: '#ef4444',
  },
  timerLabel: {
    fontSize: 12,
    fontWeight: '800',
    color: '#64748b',
    letterSpacing: 1,
  },
  timerDigits: {
    fontSize: 64,
    fontWeight: '900',
    color: '#0f172a',
    marginTop: 4,
  },
  timerDigitsUrgent: {
    color: '#dc2626',
  },
  statusBannerBlue: {
    width: '100%',
    backgroundColor: '#eff6ff',
    borderColor: '#93c5fd',
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  statusBannerRed: {
    width: '100%',
    backgroundColor: '#ef4444',
    borderRadius: 16,
    padding: 22,
    alignItems: 'center',
    marginBottom: 16,
  },
  statusBannerGreen: {
    width: '100%',
    backgroundColor: '#22c55e',
    borderRadius: 16,
    padding: 22,
    alignItems: 'center',
    marginBottom: 16,
  },
  statusBannerAmber: {
    width: '100%',
    backgroundColor: '#fef3c7',
    borderColor: '#fcd34d',
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
  },
  statusBannerWinner: {
    width: '100%',
    backgroundColor: '#f0fdf4',
    borderColor: '#86efac',
    borderWidth: 2,
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    marginBottom: 16,
  },
  statusBannerTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#1e3a8a',
    textAlign: 'center',
  },
  statusBannerSub: {
    fontSize: 14,
    color: '#3b82f6',
    marginTop: 6,
    textAlign: 'center',
  },
  winnerTitle: {
    fontSize: 32,
    fontWeight: '900',
    color: '#15803d',
    textAlign: 'center',
  },
  winnerSub: {
    fontSize: 15,
    color: '#166534',
    marginTop: 4,
  },
  bowlProgressCard: {
    width: '100%',
    backgroundColor: '#f9fafb',
    borderColor: '#e5e7eb',
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
  },
  bowlProgressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  bowlProgressLabel: {
    fontSize: 14,
    fontWeight: '700',
    color: '#374151',
  },
  bowlProgressNumbers: {
    fontSize: 16,
    fontWeight: '800',
    color: '#1d4ed8',
  },
  progressTrack: {
    width: '100%',
    height: 10,
    backgroundColor: '#e5e7eb',
    borderRadius: 5,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: '#3b82f6',
    borderRadius: 5,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#f3f4f6',
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
  },
  cardTitle: {
    fontSize: 22,
    fontWeight: '800',
    marginBottom: 8,
    textAlign: 'center',
  },
  cardSub: {
    fontSize: 15,
    color: '#4b5563',
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 22,
  },
  primaryBtn: {
    backgroundColor: '#3b82f6',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 28,
    width: '100%',
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
  outlineBtn: {
    borderWidth: 1.5,
    borderColor: '#3b82f6',
    backgroundColor: '#ffffff',
    paddingVertical: 13,
    paddingHorizontal: 22,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
  },
  outlineBtnText: {
    color: '#2563eb',
    fontSize: 15,
    fontWeight: '700',
  },
});

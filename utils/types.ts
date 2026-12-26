export const ROUNDS = [
  { id: 1, name: 'TABOO', desc: 'Use phrases/sentences. No saying the word!' },
  { id: 2, name: 'CHARADES', desc: 'Gestures only. No talking!' },
  { id: 3, name: 'PASSWORD', desc: 'One word clue only!' },
] as const;

export type GamePhase =
  | 'LOBBY'
  | 'TURN_START'
  | 'GAMEPLAY'
  | 'TIMES_UP'
  | 'ROUND_OVER'
  | 'GAME_OVER'
  | 'PAUSED';

export interface PublicGameSnapshot {
  code: string;
  phase: GamePhase;
  hostClaimed: boolean;
  createdAt: number;
  expiresAt: number;
  submissions: number;
  remoteWordCount: number;
  hostWordCount: number;
  totalWords: number;
  wordsRemaining: number;
  roundIndex: number;
  team1Score: number;
  team2Score: number;
  currentTeam: 1 | 2;
  turnEndsAt: number | null;
  pausedTimeLeft: number | null;
  turnCompletedWords: string[];
  turnCompletedWordsTeam: 1 | 2 | null;
  spectatorCount: number;
  updatedAt: number;
}

export interface HostStateUpdate {
  phase: GamePhase;
  hostWordCount: number;
  totalWords: number;
  wordsRemaining: number;
  roundIndex: number;
  team1Score: number;
  team2Score: number;
  currentTeam: 1 | 2;
  turnEndsAt: number | null;
  pausedTimeLeft: number | null;
  turnCompletedWords: string[];
  turnCompletedWordsTeam: 1 | 2 | null;
}

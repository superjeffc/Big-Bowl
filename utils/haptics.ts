import { loadAudioPrefs, saveAudioPrefs, subscribeAudioPrefs } from '@/utils/storage';
import * as Haptics from 'expo-haptics';
import { Platform, Vibration } from 'react-native';

let hapticsEnabledCache: boolean | null = null;
let celebrationTimer: ReturnType<typeof setTimeout> | null = null;

function ensureInitialized(): boolean {
  if (hapticsEnabledCache === null) {
    hapticsEnabledCache = loadAudioPrefs().hapticsEnabled;
    subscribeAudioPrefs((prefs) => {
      hapticsEnabledCache = prefs.hapticsEnabled;
      if (!prefs.hapticsEnabled && celebrationTimer) {
        clearTimeout(celebrationTimer);
        celebrationTimer = null;
      }
    });
  }
  return hapticsEnabledCache;
}

export function isHapticsEnabled(): boolean {
  return ensureInitialized();
}

export function setHapticsEnabled(enabled: boolean): void {
  hapticsEnabledCache = enabled;
  if (!enabled && celebrationTimer) {
    clearTimeout(celebrationTimer);
    celebrationTimer = null;
  }
  saveAudioPrefs({ hapticsEnabled: enabled });
}

function isNative(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

type NavigatorWithActivation = Navigator & {
  userActivation?: {
    hasBeenActive?: boolean;
  };
};

function canVibrateWeb(requirePriorActivation: boolean): boolean {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return false;
  if (typeof navigator.vibrate !== 'function') return false;

  if (requirePriorActivation) {
    const nav = navigator as NavigatorWithActivation;
    if (nav.userActivation && nav.userActivation.hasBeenActive === false) {
      return false;
    }
  }

  return true;
}

function vibrateWeb(pattern: number | number[], requirePriorActivation = false): void {
  if (!canVibrateWeb(requirePriorActivation)) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Gracefully ignore unsupported browser vibration errors
  }
}

function safeImpact(style: Haptics.ImpactFeedbackStyle): void {
  try {
    void Haptics.impactAsync(style).catch(() => {});
  } catch {
    // Gracefully no-op on unsupported runtimes
  }
}

function safeNotification(type: Haptics.NotificationFeedbackType): void {
  try {
    void Haptics.notificationAsync(type).catch(() => {});
  } catch {
    // Gracefully no-op on unsupported runtimes
  }
}

/**
 * Light tactile feedback for UI actions, starting a turn, or tossing words.
 */
export function hapticTap(): void {
  if (!ensureInitialized()) return;
  if (isNative()) {
    safeImpact(Haptics.ImpactFeedbackStyle.Light);
  } else {
    // Android Chrome motors need ~30-40ms to spin up perceptibly via navigator.vibrate
    vibrateWeb(35);
  }
}

/**
 * Crisp success feedback when scoring a word on "Correct!" / "Got It".
 */
export function hapticCorrect(): void {
  if (!ensureInitialized()) return;
  if (isNative()) {
    safeNotification(Haptics.NotificationFeedbackType.Success);
  } else {
    vibrateWeb([45, 50, 65]);
  }
}

/**
 * Medium impact feedback for skipping / passing / ending a turn.
 */
export function hapticPass(): void {
  if (!ensureInitialized()) return;
  if (isNative()) {
    safeImpact(Haptics.ImpactFeedbackStyle.Medium);
  } else {
    vibrateWeb(60);
  }
}

/**
 * Subtle countdown pulse for the 10-second warning and final 5..1 seconds.
 */
export function hapticCountdownTick(): void {
  if (!ensureInitialized()) return;
  if (isNative()) {
    safeImpact(Haptics.ImpactFeedbackStyle.Light);
  } else {
    vibrateWeb(40, true);
  }
}

/**
 * Unmistakable Time's Up buzz:
 * - iOS/native: NotificationFeedbackType.Error
 * - Android: NotificationFeedbackType.Error + Vibration.vibrate([0, 400, 140, 400])
 * - Supporting mobile browsers: vibrate pattern [400, 140, 400] (no-op on desktop web)
 */
export function hapticTimesUp(): void {
  if (!ensureInitialized()) return;

  if (Platform.OS === 'ios') {
    safeNotification(Haptics.NotificationFeedbackType.Error);
    return;
  }

  if (Platform.OS === 'android') {
    safeNotification(Haptics.NotificationFeedbackType.Error);
    try {
      Vibration.vibrate([0, 400, 140, 400]);
    } catch {
      // Ignore vibration errors
    }
    return;
  }

  // Web: use Web Vibration API [vibrate, pause, vibrate] on supporting mobile browsers
  vibrateWeb([400, 140, 400], true);
}

/**
 * Crisp double-pulse celebration pattern for ROUND_OVER and GAME_OVER.
 */
export function hapticCelebration(): void {
  if (!ensureInitialized()) return;

  if (celebrationTimer) {
    clearTimeout(celebrationTimer);
    celebrationTimer = null;
  }

  if (isNative()) {
    safeNotification(Haptics.NotificationFeedbackType.Success);
    celebrationTimer = setTimeout(() => {
      celebrationTimer = null;
      if (!ensureInitialized()) return;
      safeNotification(Haptics.NotificationFeedbackType.Success);
    }, 150);
    return;
  }

  vibrateWeb([70, 80, 110, 80, 160], true);
}

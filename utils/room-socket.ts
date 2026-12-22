import { HostStateUpdate, PublicGameSnapshot } from '@/utils/types';
import { AppState, Platform } from 'react-native';

export type SocketConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'expired';

export interface RoomSocketOptions {
  roomCode: string;
  role: 'host' | 'spectator';
  hostToken?: string | null;
  onSnapshot: (snapshot: PublicGameSnapshot) => void;
  onStatusChange?: (status: SocketConnectionStatus) => void;
  onExpired?: () => void;
}

export interface RoomSocketHandle {
  sendState: (state: HostStateUpdate) => boolean;
  requestRefresh: () => void;
  close: () => void;
}

function buildWsUrl(roomCode: string, role: 'host' | 'spectator', hostToken?: string | null): string {
  const params = new URLSearchParams({ role });
  if (role === 'host' && hostToken) {
    params.set('token', hostToken);
  }

  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.host) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/api/rooms/${roomCode}/ws?${params.toString()}`;
  }
  return `wss://bigbowl.superjeffc.com/api/rooms/${roomCode}/ws?${params.toString()}`;
}

export function createRoomSocket(options: RoomSocketOptions): RoomSocketHandle {
  const { roomCode, role, hostToken, onSnapshot, onStatusChange, onExpired } = options;

  let ws: WebSocket | null = null;
  let closedByCaller = false;
  let expired = false;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;

  const setStatus = (status: SocketConnectionStatus) => {
    onStatusChange?.(status);
  };

  const clearTimers = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (closedByCaller || expired) return;
    if (reconnectTimer) return;
    const delay = Math.min(8000, 1000 * Math.pow(2, reconnectAttempts));
    reconnectAttempts = Math.min(reconnectAttempts + 1, 4);
    setStatus('reconnecting');
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  const connect = () => {
    if (closedByCaller || expired) return;
    clearTimers();
    setStatus(reconnectAttempts === 0 ? 'connecting' : 'reconnecting');

    try {
      const socket = new WebSocket(buildWsUrl(roomCode, role, hostToken));
      ws = socket;

      socket.onopen = () => {
        if (closedByCaller || ws !== socket) {
          socket.close(1000, 'Stale');
          return;
        }
        reconnectAttempts = 0;
        setStatus('connected');

        // Edge-handled auto-response keepalive (zero DO compute duration)
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send('ping');
            } catch {
              // Ignore
            }
          }
        }, 25_000);
      };

      socket.onmessage = (event) => {
        if (typeof event.data !== 'string' || event.data === 'pong') return;
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
            data?: PublicGameSnapshot;
          };
          if (parsed.type === 'snapshot' && parsed.data) {
            onSnapshot(parsed.data);
          } else if (parsed.type === 'expired') {
            expired = true;
            clearTimers();
            setStatus('expired');
            onExpired?.();
          }
        } catch {
          // Ignore malformed messages
        }
      };

      socket.onerror = () => {
        // onclose handles reconnect
      };

      socket.onclose = (event) => {
        if (ws === socket) {
          ws = null;
        }
        clearTimers();
        if (closedByCaller || expired) return;
        if (event.reason === 'Room expired') {
          expired = true;
          setStatus('expired');
          onExpired?.();
          return;
        }
        scheduleReconnect();
      };
    } catch {
      scheduleReconnect();
    }
  };

  const handleForeground = () => {
    if (closedByCaller || expired) return;
    const isVisible =
      Platform.OS === 'web' && typeof document !== 'undefined'
        ? document.visibilityState !== 'hidden'
        : AppState.currentState === 'active';
    if (!isVisible) return;

    if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
      reconnectAttempts = 0;
      connect();
    } else if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'refresh' }));
      } catch {
        // Ignore
      }
    }
  };

  let appStateSub: { remove: () => void } | null = null;
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleForeground);
  } else {
    appStateSub = AppState.addEventListener('change', handleForeground);
  }

  connect();

  return {
    sendState: (state: HostStateUpdate) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'state', state }));
          return true;
        } catch {
          return false;
        }
      }
      return false;
    },
    requestRefresh: () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'refresh' }));
        } catch {
          // Ignore
        }
      }
    },
    close: () => {
      closedByCaller = true;
      clearTimers();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleForeground);
      }
      appStateSub?.remove();
      if (ws) {
        try {
          ws.close(1000, 'Client closed');
        } catch {
          // Ignore
        }
        ws = null;
      }
    },
  };
}

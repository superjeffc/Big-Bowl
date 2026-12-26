// eslint-disable-next-line import/no-unresolved
import { DurableObject } from "cloudflare:workers";

export interface Env {
  BOWL_ROOM: DurableObjectNamespace<BowlRoom>;
  ASSETS: Fetcher;
}

export type GamePhase =
  | "LOBBY"
  | "TURN_START"
  | "GAMEPLAY"
  | "TIMES_UP"
  | "ROUND_OVER"
  | "GAME_OVER"
  | "PAUSED";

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

interface StoredRoomState {
  phase: GamePhase;
  hostClaimed?: boolean;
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
  turnCompletedWords?: string[];
  turnCompletedWordsTeam?: 1 | 2 | null;
  updatedAt: number;
}

type RoomMetaRow = {
  code: string;
  host_token: string;
  created_at: number;
  expires_at: number;
  state_json: string;
};

const ROOM_LOBBY_TTL_MS = 60 * 60 * 1000; // 1 hour for lobby word collection
const ROOM_GAMEPLAY_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours for live scoreboard once started
const MIN_WORDS_PER_SUBMISSION = 5;
const MAX_WORDS_PER_SUBMISSION = 50;
const MAX_WORD_LENGTH = 40;

const ROOM_CODE_RE = /^[1-9]\d{3}$/;
const SUBMISSION_ID_RE = /^[a-zA-Z0-9_-]{6,64}$/;
const VALID_PHASES: ReadonlySet<GamePhase> = new Set([
  "LOBBY",
  "TURN_START",
  "GAMEPLAY",
  "TIMES_UP",
  "ROUND_OVER",
  "GAME_OVER",
  "PAUSED",
]);

const JSON_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: JSON_HEADERS,
  });
}

function generateRoomCode(): string {
  const buf = new Uint32Array(1);
  const range = 9000; // 1000..9999 (4 digits, no leading zero, no letters)
  const limit = Math.floor(0x100000000 / range) * range;
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return String(1000 + (val % range));
}

function tokensEqual(a: string | null | undefined, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function clampNonNegInt(val: unknown, fallback: number, max = 10000): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(val)));
}

export class BowlRoom extends DurableObject<Env> {
  private schemaInitialized = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Keepalive pings handled at edge with zero DO duration cost
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private ensureSchema(): void {
    if (this.schemaInitialized) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS room_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        code TEXT NOT NULL,
        host_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        state_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS submissions (
        sub_id TEXT PRIMARY KEY,
        words_json TEXT NOT NULL,
        word_count INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    this.schemaInitialized = true;
  }

  private getActiveMeta(): RoomMetaRow | null {
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec<RoomMetaRow>(
        "SELECT code, host_token, created_at, expires_at, state_json FROM room_meta WHERE id = 1"
      )
      .toArray();
    if (rows.length === 0) return null;

    const meta = rows[0];
    if (Date.now() >= meta.expires_at) {
      this.expireNow();
      return null;
    }
    return meta;
  }

  private expireNow(): void {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify({ type: "expired", error: "Room expired." }));
        ws.close(1000, "Room expired");
      } catch {
        // Ignore already-closed sockets
      }
    }
    this.ctx.storage.sql.exec("DELETE FROM submissions; DELETE FROM room_meta;");
  }

  private countSpectators(exclude?: WebSocket): number {
    let count = 0;
    for (const ws of this.ctx.getWebSockets("spectator")) {
      if (ws === exclude) continue;
      if (ws.readyState === WebSocket.OPEN) {
        count++;
      }
    }
    return count;
  }

  private buildSnapshot(meta: RoomMetaRow, excludeSocket?: WebSocket): PublicGameSnapshot {
    const parsed = JSON.parse(meta.state_json) as StoredRoomState;
    const hostClaimed =
      typeof parsed.hostClaimed === "boolean" ? parsed.hostClaimed : meta.host_token.length > 0;
    const turnCompletedWords = Array.isArray(parsed.turnCompletedWords)
      ? parsed.turnCompletedWords.filter((w): w is string => typeof w === "string" && w.length > 0)
      : [];
    const turnCompletedWordsTeam: 1 | 2 | null =
      turnCompletedWords.length > 0 &&
      (parsed.turnCompletedWordsTeam === 1 || parsed.turnCompletedWordsTeam === 2)
        ? parsed.turnCompletedWordsTeam
        : null;

    return {
      code: meta.code,
      phase: parsed.phase,
      hostClaimed,
      createdAt: meta.created_at,
      expiresAt: meta.expires_at,
      submissions: parsed.submissions,
      remoteWordCount: parsed.remoteWordCount,
      hostWordCount: parsed.hostWordCount,
      totalWords: parsed.totalWords,
      wordsRemaining: parsed.wordsRemaining,
      roundIndex: parsed.roundIndex,
      team1Score: parsed.team1Score,
      team2Score: parsed.team2Score,
      currentTeam: parsed.currentTeam,
      turnEndsAt: parsed.turnEndsAt,
      pausedTimeLeft: parsed.pausedTimeLeft,
      turnCompletedWords,
      turnCompletedWordsTeam,
      spectatorCount: this.countSpectators(excludeSocket),
      updatedAt: parsed.updatedAt,
    };
  }

  private broadcastSnapshot(meta: RoomMetaRow, excludeSocket?: WebSocket): PublicGameSnapshot {
    const snapshot = this.buildSnapshot(meta, excludeSocket);
    const payload = JSON.stringify({ type: "snapshot", data: snapshot });

    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeSocket) continue;
      if (ws.readyState !== WebSocket.OPEN) continue;
      try {
        ws.send(payload);
      } catch {
        // Drop broken socket silently
      }
    }
    return snapshot;
  }

  private async applyHostStatePatch(
    meta: RoomMetaRow,
    patch: Record<string, unknown>
  ): Promise<PublicGameSnapshot> {
    const prev = JSON.parse(meta.state_json) as StoredRoomState;
    const now = Date.now();

    const nextPhase: GamePhase =
      typeof patch.phase === "string" && VALID_PHASES.has(patch.phase as GamePhase)
        ? (patch.phase as GamePhase)
        : prev.phase;

    const hostWordCount = clampNonNegInt(patch.hostWordCount, prev.hostWordCount, 2000);
    const totalWords =
      nextPhase === "LOBBY"
        ? prev.remoteWordCount + hostWordCount
        : clampNonNegInt(patch.totalWords, Math.max(prev.totalWords, prev.remoteWordCount + hostWordCount), 5000);

    const wordsRemaining =
      nextPhase === "LOBBY"
        ? totalWords
        : clampNonNegInt(patch.wordsRemaining, prev.wordsRemaining, totalWords);

    const roundIndex = clampNonNegInt(patch.roundIndex, prev.roundIndex, 2);
    const team1Score = clampNonNegInt(patch.team1Score, prev.team1Score, 5000);
    const team2Score = clampNonNegInt(patch.team2Score, prev.team2Score, 5000);
    const currentTeam: 1 | 2 = patch.currentTeam === 2 ? 2 : patch.currentTeam === 1 ? 1 : prev.currentTeam;

    let turnEndsAt: number | null = prev.turnEndsAt;
    if (patch.turnEndsAt === null) {
      turnEndsAt = null;
    } else if (typeof patch.turnEndsAt === "number" && Number.isFinite(patch.turnEndsAt)) {
      turnEndsAt = Math.floor(patch.turnEndsAt);
    }
    if (nextPhase !== "GAMEPLAY") {
      turnEndsAt = null;
    }

    let pausedTimeLeft: number | null = prev.pausedTimeLeft;
    if (patch.pausedTimeLeft === null) {
      pausedTimeLeft = null;
    } else if (typeof patch.pausedTimeLeft === "number" && Number.isFinite(patch.pausedTimeLeft)) {
      pausedTimeLeft = clampNonNegInt(patch.pausedTimeLeft, 0, 600);
    }
    if (nextPhase !== "PAUSED") {
      pausedTimeLeft = null;
    }

    let turnCompletedWords: string[] = Array.isArray(prev.turnCompletedWords)
      ? prev.turnCompletedWords
      : [];
    if (nextPhase === "LOBBY" || nextPhase === "GAME_OVER") {
      turnCompletedWords = [];
    } else if (Array.isArray(patch.turnCompletedWords)) {
      const cleanedWords: string[] = [];
      for (const item of patch.turnCompletedWords) {
        if (typeof item !== "string") continue;
        const cleaned = item.trim().replace(/\s+/g, " ").slice(0, MAX_WORD_LENGTH);
        if (cleaned.length > 0) {
          cleanedWords.push(cleaned);
          if (cleanedWords.length >= 100) break;
        }
      }
      turnCompletedWords = cleanedWords;
    }

    let turnCompletedWordsTeam: 1 | 2 | null =
      prev.turnCompletedWordsTeam === 1 || prev.turnCompletedWordsTeam === 2
        ? prev.turnCompletedWordsTeam
        : null;
    if (turnCompletedWords.length === 0) {
      turnCompletedWordsTeam = null;
    } else if (patch.turnCompletedWordsTeam === 1 || patch.turnCompletedWordsTeam === 2) {
      turnCompletedWordsTeam = patch.turnCompletedWordsTeam;
    } else if (patch.turnCompletedWordsTeam === null) {
      turnCompletedWordsTeam = null;
    }

    const nextState: StoredRoomState = {
      phase: nextPhase,
      hostClaimed: true,
      submissions: prev.submissions,
      remoteWordCount: prev.remoteWordCount,
      hostWordCount,
      totalWords,
      wordsRemaining,
      roundIndex,
      team1Score,
      team2Score,
      currentTeam,
      turnEndsAt,
      pausedTimeLeft,
      turnCompletedWords,
      turnCompletedWordsTeam,
      updatedAt: now,
    };

    let nextExpiresAt = meta.expires_at;
    // Once gameplay starts, remove lobby word rows from server storage and extend public scoreboard TTL
    if (nextPhase !== "LOBBY") {
      this.ctx.storage.sql.exec("DELETE FROM submissions");
      const gameplayExpiry = now + ROOM_GAMEPLAY_TTL_MS;
      if (gameplayExpiry > nextExpiresAt) {
        nextExpiresAt = gameplayExpiry;
        await this.ctx.storage.setAlarm(nextExpiresAt);
      }
    }

    const nextStateJson = JSON.stringify(nextState);
    this.ctx.storage.sql.exec(
      "UPDATE room_meta SET state_json = ?, expires_at = ? WHERE id = 1",
      nextStateJson,
      nextExpiresAt
    );

    const updatedMeta: RoomMetaRow = {
      ...meta,
      expires_at: nextExpiresAt,
      state_json: nextStateJson,
    };

    return this.broadcastSnapshot(updatedMeta);
  }

  async alarm(): Promise<void> {
    this.ensureSchema();
    this.expireNow();
    await this.ctx.storage.deleteAll();
    this.schemaInitialized = false;
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    const meta = this.getActiveMeta();
    if (!meta) {
      try {
        ws.send(JSON.stringify({ type: "expired", error: "Room expired." }));
        ws.close(1000, "Room expired");
      } catch {
        // Ignore
      }
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(message);
    } catch {
      return;
    }

    if (typeof parsed !== "object" || parsed === null) return;
    const msg = parsed as { type?: unknown; state?: unknown };

    if (msg.type === "refresh") {
      try {
        ws.send(JSON.stringify({ type: "snapshot", data: this.buildSnapshot(meta) }));
      } catch {
        // Ignore
      }
      return;
    }

    // Only authenticated host sockets can push game state updates
    if (msg.type === "state" && this.ctx.getTags(ws).includes("host")) {
      if (typeof msg.state === "object" && msg.state !== null) {
        await this.applyHostStatePatch(meta, msg.state as Record<string, unknown>);
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const isSpectator = this.ctx.getTags(ws).includes("spectator");
    try {
      ws.close(1000, "Closed");
    } catch {
      // Already closed
    }
    if (isSpectator) {
      const meta = this.getActiveMeta();
      if (meta) {
        this.broadcastSnapshot(meta, ws);
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Internal initialization endpoint called by Worker router on POST /api/rooms
    if (pathname === "/init" && request.method === "POST") {
      const existing = this.getActiveMeta();
      if (existing) {
        return jsonResponse({ error: "Room code already in use." }, 409);
      }

      const body = (await request.json().catch(() => ({}))) as {
        code?: string;
        unclaimed?: boolean;
      };
      const code = typeof body.code === "string" ? body.code : "";
      if (!ROOM_CODE_RE.test(code)) {
        return jsonResponse({ error: "Invalid room code." }, 400);
      }

      const unclaimed = body.unclaimed === true;

      this.ensureSchema();
      const now = Date.now();
      const expiresAt = now + ROOM_LOBBY_TTL_MS;
      const hostToken = unclaimed ? "" : crypto.randomUUID();
      const initialState: StoredRoomState = {
        phase: "LOBBY",
        hostClaimed: !unclaimed,
        submissions: 0,
        remoteWordCount: 0,
        hostWordCount: 0,
        totalWords: 0,
        wordsRemaining: 0,
        roundIndex: 0,
        team1Score: 0,
        team2Score: 0,
        currentTeam: 1,
        turnEndsAt: null,
        pausedTimeLeft: null,
        turnCompletedWords: [],
        turnCompletedWordsTeam: null,
        updatedAt: now,
      };

      this.ctx.storage.sql.exec("DELETE FROM submissions; DELETE FROM room_meta;");
      this.ctx.storage.sql.exec(
        "INSERT INTO room_meta (id, code, host_token, created_at, expires_at, state_json) VALUES (1, ?, ?, ?, ?, ?)",
        code,
        hostToken,
        now,
        expiresAt,
        JSON.stringify(initialState)
      );
      await this.ctx.storage.setAlarm(expiresAt);

      if (unclaimed) {
        return jsonResponse({ code, createdAt: now, expiresAt, hostClaimed: false }, 201);
      }
      return jsonResponse({ code, hostToken, createdAt: now, expiresAt, hostClaimed: true }, 201);
    }

    const meta = this.getActiveMeta();
    if (!meta) {
      return jsonResponse({ exists: false, error: "Room not found or expired." }, 404);
    }

    // Live WebSocket upgrade (Host or Spectator)
    if (pathname === "/ws" && request.method === "GET") {
      const upgradeHeader = request.headers.get("Upgrade");
      if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
        return jsonResponse({ error: "Expected WebSocket upgrade." }, 426);
      }

      const requestedRole = url.searchParams.get("role") === "host" ? "host" : "spectator";
      if (requestedRole === "host") {
        const token = url.searchParams.get("token");
        if (!tokensEqual(token, meta.host_token)) {
          return jsonResponse({ error: "Unauthorized host token." }, 403);
        }
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [requestedRole]);

      // Send full public snapshot immediately (never contains words)
      const snapshot = this.buildSnapshot(meta);
      // Include newly connected spectator if readyState hasn't flipped yet
      if (requestedRole === "spectator") {
        const alreadyCounted = this.ctx
          .getWebSockets("spectator")
          .some((s) => s === server && s.readyState === WebSocket.OPEN);
        if (!alreadyCounted) {
          snapshot.spectatorCount += 1;
        }
      }

      try {
        server.send(JSON.stringify({ type: "snapshot", data: snapshot }));
      } catch {
        // Ignore
      }

      if (requestedRole === "spectator") {
        const broadcastPayload = JSON.stringify({ type: "snapshot", data: snapshot });
        for (const ws of this.ctx.getWebSockets()) {
          if (ws === server || ws.readyState !== WebSocket.OPEN) continue;
          try {
            ws.send(broadcastPayload);
          } catch {
            // Ignore
          }
        }
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    // Check room exists + public phase/count preview
    if (pathname === "/exists" && request.method === "GET") {
      const snapshot = this.buildSnapshot(meta);
      return jsonResponse({
        exists: true,
        code: snapshot.code,
        phase: snapshot.phase,
        hostClaimed: snapshot.hostClaimed,
        createdAt: snapshot.createdAt,
        expiresAt: snapshot.expiresAt,
        submissions: snapshot.submissions,
        wordCount: snapshot.totalWords,
        remoteWordCount: snapshot.remoteWordCount,
        hostWordCount: snapshot.hostWordCount,
        spectatorCount: snapshot.spectatorCount,
      });
    }

    // Atomic first-player host claim for unclaimed TV rooms
    if (pathname === "/claim-host" && request.method === "POST") {
      const state = JSON.parse(meta.state_json) as StoredRoomState;
      const alreadyClaimed =
        typeof state.hostClaimed === "boolean" ? state.hostClaimed : meta.host_token.length > 0;

      if (alreadyClaimed || meta.host_token.length > 0) {
        return jsonResponse(
          {
            claimed: false,
            hostClaimed: true,
            error: "A host has already joined this room.",
          },
          409
        );
      }

      if (state.phase !== "LOBBY") {
        return jsonResponse(
          {
            claimed: false,
            hostClaimed: true,
            error: "This game has already started.",
          },
          409
        );
      }

      const now = Date.now();
      const hostToken = crypto.randomUUID();
      const nextState: StoredRoomState = {
        ...state,
        hostClaimed: true,
        updatedAt: now,
      };
      const nextStateJson = JSON.stringify(nextState);

      this.ctx.storage.sql.exec(
        "UPDATE room_meta SET host_token = ?, state_json = ? WHERE id = 1",
        hostToken,
        nextStateJson
      );

      const updatedMeta: RoomMetaRow = {
        ...meta,
        host_token: hostToken,
        state_json: nextStateJson,
      };
      const snapshot = this.broadcastSnapshot(updatedMeta);

      return jsonResponse({
        claimed: true,
        code: meta.code,
        hostToken,
        createdAt: meta.created_at,
        expiresAt: meta.expires_at,
        snapshot,
      });
    }

    // Public room status snapshot (no words ever exposed)
    if (pathname === "/status" && request.method === "GET") {
      const snapshot = this.buildSnapshot(meta);
      return jsonResponse({
        exists: true,
        ...snapshot,
        wordCount: snapshot.remoteWordCount,
      });
    }

    // Guest word submission (flexible 5..50 words, idempotent by submissionId)
    if (pathname === "/words" && request.method === "POST") {
      const state = JSON.parse(meta.state_json) as StoredRoomState;
      if (state.phase !== "LOBBY") {
        return jsonResponse(
          { error: "This game has already started! Switch to Spectator Mode to watch live." },
          409
        );
      }

      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON payload." }, 400);
      }

      if (typeof payload !== "object" || payload === null) {
        return jsonResponse({ error: "Request body must be an object." }, 400);
      }

      const { submissionId, words } = payload as {
        submissionId?: unknown;
        words?: unknown;
      };

      if (typeof submissionId !== "string" || !SUBMISSION_ID_RE.test(submissionId)) {
        return jsonResponse({ error: "Invalid submissionId." }, 400);
      }

      if (!Array.isArray(words)) {
        return jsonResponse({ error: "words must be an array of strings." }, 400);
      }

      const sanitized: string[] = [];
      for (const item of words) {
        if (typeof item !== "string") continue;
        const cleaned = item.trim().replace(/\s+/g, " ").slice(0, MAX_WORD_LENGTH);
        if (cleaned.length > 0) {
          sanitized.push(cleaned);
        }
      }

      if (sanitized.length < MIN_WORDS_PER_SUBMISSION) {
        return jsonResponse(
          { error: `Please enter at least ${MIN_WORDS_PER_SUBMISSION} words.` },
          400
        );
      }

      if (sanitized.length > MAX_WORDS_PER_SUBMISSION) {
        return jsonResponse(
          { error: `You can submit at most ${MAX_WORDS_PER_SUBMISSION} words at a time.` },
          400
        );
      }

      const now = Date.now();
      this.ctx.storage.sql.exec(
        "INSERT OR REPLACE INTO submissions (sub_id, words_json, word_count, created_at) VALUES (?, ?, ?, ?)",
        submissionId,
        JSON.stringify(sanitized),
        sanitized.length,
        now
      );

      const totals = this.ctx.storage.sql
        .exec<{ cnt: number; total: number }>(
          "SELECT COUNT(*) AS cnt, COALESCE(SUM(word_count), 0) AS total FROM submissions"
        )
        .one();

      const nextState: StoredRoomState = {
        ...state,
        submissions: Number(totals.cnt),
        remoteWordCount: Number(totals.total),
        totalWords: Number(totals.total) + state.hostWordCount,
        wordsRemaining: Number(totals.total) + state.hostWordCount,
        updatedAt: now,
      };
      const nextStateJson = JSON.stringify(nextState);
      this.ctx.storage.sql.exec("UPDATE room_meta SET state_json = ? WHERE id = 1", nextStateJson);

      const updatedMeta: RoomMetaRow = { ...meta, state_json: nextStateJson };
      this.broadcastSnapshot(updatedMeta);

      return jsonResponse({
        ok: true,
        code: meta.code,
        added: sanitized.length,
        totalWords: nextState.totalWords,
      });
    }

    // Host-only word download on Start Game (strictly authenticated via X-Host-Token)
    if (pathname === "/words" && request.method === "GET") {
      const hostToken = request.headers.get("X-Host-Token");
      if (!tokensEqual(hostToken, meta.host_token)) {
        return jsonResponse({ error: "Only the room host can fetch game words." }, 403);
      }

      const rows = this.ctx.storage.sql
        .exec<{ words_json: string }>(
          "SELECT words_json FROM submissions ORDER BY created_at ASC, sub_id ASC"
        )
        .toArray();

      const allWords: string[] = [];
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.words_json) as unknown;
          if (Array.isArray(parsed)) {
            for (const w of parsed) {
              if (typeof w === "string" && w.length > 0) {
                allWords.push(w);
              }
            }
          }
        } catch {
          // Ignore malformed rows
        }
      }

      return jsonResponse({
        exists: true,
        code: meta.code,
        submissions: rows.length,
        wordCount: allWords.length,
        words: allWords,
      });
    }

    // Host-only public state update (scores, timer, round, pause/resume)
    if (pathname === "/state" && request.method === "POST") {
      const hostToken = request.headers.get("X-Host-Token");
      if (!tokensEqual(hostToken, meta.host_token)) {
        return jsonResponse({ error: "Unauthorized host token." }, 403);
      }

      let payload: unknown;
      try {
        payload = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON payload." }, 400);
      }

      if (typeof payload !== "object" || payload === null) {
        return jsonResponse({ error: "Request body must be an object." }, 400);
      }

      const snapshot = await this.applyHostStatePatch(meta, payload as Record<string, unknown>);
      return jsonResponse({ ok: true, snapshot });
    }

    // Host-only explicit room close (when cancelling lobby or ending completely)
    if (pathname === "/close" && request.method === "POST") {
      const hostToken = request.headers.get("X-Host-Token");
      if (!tokensEqual(hostToken, meta.host_token)) {
        return jsonResponse({ error: "Unauthorized host token." }, 403);
      }
      this.expireNow();
      await this.ctx.storage.deleteAll();
      this.schemaInitialized = false;
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Not found." }, 404);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    try {
      // Create new 4-digit room (default host-claimed, or unclaimed TV spectator room)
      if (pathname === "/api/rooms" && request.method === "POST") {
        let unclaimed = false;
        const contentType = request.headers.get("Content-Type") ?? "";
        if (contentType.includes("application/json")) {
          const reqBody = (await request.json().catch(() => ({}))) as {
            mode?: unknown;
            unclaimed?: unknown;
          };
          unclaimed = reqBody.unclaimed === true || reqBody.mode === "tv";
        }

        for (let attempt = 0; attempt < 8; attempt++) {
          const code = generateRoomCode();
          const stub = env.BOWL_ROOM.get(env.BOWL_ROOM.idFromName(code));
          const res = await stub.fetch("https://room.internal/init", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code, unclaimed }),
          });
          if (res.status === 201) {
            return res;
          }
          if (res.status !== 409) {
            return res;
          }
        }
        return jsonResponse({ error: "Unable to allocate a room code. Please try again." }, 503);
      }

      const roomRouteMatch = pathname.match(
        /^\/api\/rooms\/(\d{4})(?:\/(exists|words|state|ws|close|claim-host))?$/
      );
      if (roomRouteMatch) {
        const code = roomRouteMatch[1];
        const subRoute = roomRouteMatch[2] ?? "status";

        if (!ROOM_CODE_RE.test(code)) {
          return jsonResponse({ exists: false, error: "Invalid room code." }, 400);
        }

        const stub = env.BOWL_ROOM.get(env.BOWL_ROOM.idFromName(code));
        const internalUrl = new URL(`https://room.internal/${subRoute}`);
        internalUrl.search = url.search;

        return await stub.fetch(new Request(internalUrl.toString(), request));
      }

      return jsonResponse({ error: "Not found." }, 404);
    } catch (err) {
      console.error("Worker API error:", err);
      return jsonResponse({ error: "Internal server error." }, 500);
    }
  },
};

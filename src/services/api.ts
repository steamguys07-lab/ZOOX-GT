import {
  CarChaosWirePacket,
  createCarChaosWireCache,
  decodeCarChaosWireSnapshot,
  encodeCompactInput,
  updateWireCacheFromSnapshot,
} from '../shared/carChaosNet.ts';
import {
  CarConfig,
  CarRarity,
  CharacterSkin,
  CosmeticCategory,
  FriendSearchResult,
  FriendsStateSnapshot,
  GameMode,
  LeaderboardEntry,
  LobbyInviteEntry,
  MatchSnapshot,
  PlayerInput,
  PlayerProfile,
  RoomState,
  RoomSummary,
  WorldId,
} from '../shared/types.ts';

const TOKEN_KEY = 'chained_chaos_token';
const CUSTOM_SERVER_URL_KEY = 'cc_server_url';

export function getConfiguredServerUrl(): string {
  try {
    const saved = localStorage.getItem(CUSTOM_SERVER_URL_KEY);
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      return saved.trim().replace(/\/$/, '');
    }
  } catch {
    // ignore
  }
  const envUrl = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_SERVER_URL;
  if (envUrl && /^https?:\/\//i.test(envUrl.trim())) {
    return envUrl.trim().replace(/\/$/, '');
  }
  return '';
}

export function setConfiguredServerUrl(url: string): void {
  const clean = url.trim().replace(/\/$/, '');
  try {
    if (!clean) {
      localStorage.removeItem(CUSTOM_SERVER_URL_KEY);
    } else {
      localStorage.setItem(CUSTOM_SERVER_URL_KEY, clean);
    }
  } catch {
    // ignore
  }
}

function getHttpBase(): string {
  return getConfiguredServerUrl();
}

function getWsUrl(): string {
  const base = getHttpBase();
  if (base) {
    return base.replace(/^http/i, 'ws') + '/ws';
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function getStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setStoredToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
}

export class ApiNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiNetworkError';
  }
}

export class ApiHttpError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiHttpError';
    this.status = status;
  }
}

export interface GuestRestorePayload {
  username?: string;
  level?: number;
  xp?: number;
  coins?: number;
  wins?: number;
  matchesPlayed?: number;
  revives?: number;
  bestTimes?: Partial<Record<WorldId, number>>;
  unlockedCosmetics?: string[];
  claimedPassTiers?: number[];
  equippedSkin?: Partial<CharacterSkin>;
  equippedCar?: Partial<CarConfig>;
}

export function isLocalNativeWithoutServer(): boolean {
  if (getHttpBase()) return false;
  if (typeof window === 'undefined') return false;
  const { protocol, hostname, port } = window.location;
  // Capacitor Android/iOS serves from https://localhost or capacitor://localhost without a port
  return (
    (protocol === 'capacitor:' || hostname === 'localhost') &&
    !port &&
    typeof (window as unknown as { Capacitor?: unknown }).Capacitor !== 'undefined'
  );
}

async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  if (isLocalNativeWithoutServer()) {
    throw new ApiNetworkError('Server remoto non configurato per APK.');
  }

  const { timeoutMs = 8000, ...fetchOpts } = opts;
  const token = getStoredToken();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${getHttpBase()}${path}`, {
      ...fetchOpts,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(fetchOpts.headers || {}),
      },
    });
  } catch (err) {
    window.clearTimeout(timer);
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiNetworkError('Timeout connessione al server.');
    }
    throw new ApiNetworkError('Impossibile contattare il server.');
  }
  window.clearTimeout(timer);

  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      throw new ApiNetworkError('Risposta non valida dal server.');
    }
  }

  if (!res.ok) {
    throw new ApiHttpError(
      res.status,
      typeof data.error === 'string' ? data.error : 'Errore di rete.',
    );
  }
  return data as T;
}

export const api = {
  createGuest: (
    username?: string,
    restoreProfile?: GuestRestorePayload,
    timeoutMs = 5000,
  ) =>
    apiFetch<{ profile: PlayerProfile; token: string }>('/api/auth/guest', {
      method: 'POST',
      body: JSON.stringify({ username, restoreProfile }),
      timeoutMs,
    }),
  syncGuestProfile: (restoreProfile: GuestRestorePayload, timeoutMs = 5000) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/guest-sync', {
      method: 'PUT',
      body: JSON.stringify(restoreProfile),
      timeoutMs,
    }),
  register: (username: string, password: string) =>
    apiFetch<{ profile: PlayerProfile; token: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    apiFetch<{ profile: PlayerProfile; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  getProfile: (timeoutMs = 5000) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile', { timeoutMs }),
  updateName: (username: string) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/name', {
      method: 'PUT',
      body: JSON.stringify({ username }),
    }),
  updateSkin: (skin: CharacterSkin) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/skin', {
      method: 'PUT',
      body: JSON.stringify({ skin }),
    }),
  updateCar: (car: CarConfig) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/car', {
      method: 'PUT',
      body: JSON.stringify({ car }),
    }),
  unlockCosmetic: (itemId: string) =>
    apiFetch<{ profile: PlayerProfile }>('/api/profile/unlock', {
      method: 'POST',
      body: JSON.stringify({ itemId }),
    }),
  claimBattlePass: (tier: number) =>
    apiFetch<{
      profile: PlayerProfile;
      rewardType: 'coins' | 'cosmetic' | 'mystery_box';
      coinsGranted: number;
      unlockedItemId?: string;
      unlockedSkinId?: string;
      rewardCategory?: CosmeticCategory;
      rarity: CarRarity;
      label: string;
    }>('/api/battlepass/claim', {
      method: 'POST',
      body: JSON.stringify({ tier }),
    }),
  completeTraining: (worldId: WorldId, mode: GameMode, finishTimeMs: number | null, won?: boolean) =>
    apiFetch<{ profile: PlayerProfile; xpEarned: number; coinsEarned: number; won: boolean }>('/api/training/complete', {
      method: 'POST',
      body: JSON.stringify({ worldId, mode, finishTimeMs, won }),
    }),
  getLeaderboards: (worldId?: WorldId) =>
    apiFetch<{ entries: LeaderboardEntry[] }>(
      worldId ? `/api/leaderboards?worldId=${encodeURIComponent(worldId)}` : '/api/leaderboards',
    ),
  getPublicRooms: () => apiFetch<{ rooms: RoomSummary[] }>('/api/rooms'),
  getFriends: () => apiFetch<FriendsStateSnapshot>('/api/friends'),
  searchFriends: (q: string) =>
    apiFetch<{ results: FriendSearchResult[] }>(`/api/friends/search?q=${encodeURIComponent(q)}`),
  sendFriendRequest: (targetPlayerId: string) =>
    apiFetch<{ status: 'requested' | 'accepted' | 'already_friends'; requestId?: string }>(
      '/api/friends/request',
      {
        method: 'POST',
        body: JSON.stringify({ targetPlayerId }),
      },
    ),
  respondFriendRequest: (requestId: string, accept: boolean) =>
    apiFetch<{ accepted: boolean }>('/api/friends/respond', {
      method: 'POST',
      body: JSON.stringify({ requestId, accept }),
    }),
  cancelFriendRequest: (requestId: string) =>
    apiFetch<{ cancelled: boolean }>('/api/friends/cancel', {
      method: 'POST',
      body: JSON.stringify({ requestId }),
    }),
  removeFriend: (friendId: string) =>
    apiFetch<{ removed: boolean }>(`/api/friends/${encodeURIComponent(friendId)}`, {
      method: 'DELETE',
    }),
};

export interface FriendPresenceEvent {
  playerId: string;
  online: boolean;
  inRoom?: boolean;
  username?: string;
  equippedSkin?: CharacterSkin;
  wins?: number;
  level?: number;
}

export interface SocketHandlers {
  onAuthed?: (playerId: string) => void;
  onRoomJoined?: (room: RoomState) => void;
  onRoomUpdate?: (room: RoomState) => void;
  onRoomLeft?: () => void;
  onMatchStarted?: (snapshot: MatchSnapshot) => void;
  onSnapshot?: (snapshot: MatchSnapshot) => void;
  onMatchRewards?: (data: { profile: PlayerProfile; won: boolean; xpEarned: number; coinsEarned: number }) => void;
  onFriendsState?: (state: FriendsStateSnapshot) => void;
  onFriendPresence?: (presence: FriendPresenceEvent) => void;
  onLobbyInvite?: (invite: LobbyInviteEntry) => void;
  onLobbyInvitesSync?: (invites: LobbyInviteEntry[]) => void;
  onLobbyInviteRemoved?: (inviteId: string) => void;
  onInfoNotice?: (message: string) => void;
  onError?: (message: string) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private handlers: SocketHandlers = {};
  private snapshotListeners = new Set<(snapshot: MatchSnapshot) => void>();
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private shouldReconnect = true;
  private reconnectAttempt = 0;
  private lastMsgAt = 0;
  private pingSeq = 0;
  public rttMs = 45;
  private carChaosWireCache = createCarChaosWireCache();

  public connect(handlers: SocketHandlers): void {
    this.handlers = handlers;
    this.shouldReconnect = true;
    this.reconnectAttempt = 0;
    this.openSocket();
  }

  public subscribeSnapshot(listener: (snapshot: MatchSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => {
      this.snapshotListeners.delete(listener);
    };
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect || this.reconnectTimer !== null) return;
    const delayMs = Math.min(2000, 250 * Math.pow(2, Math.min(3, this.reconnectAttempt)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs + Math.round(Math.random() * 120));
  }

  private openSocket(): void {
    if (isLocalNativeWithoutServer()) {
      this.handlers.onConnectionChange?.(false);
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(getWsUrl());
    } catch {
      this.handlers.onConnectionChange?.(false);
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.lastMsgAt = performance.now();

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.lastMsgAt = performance.now();
      this.handlers.onConnectionChange?.(true);
      const token = getStoredToken();
      if (token) {
        this.send({ type: 'auth', token });
      }
      if (this.pingTimer !== null) clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        const now = performance.now();
        // Proactively reset zombie half-open connections if server stops responding during active play
        const staleLimit = this.snapshotListeners.size > 0 ? 4500 : 12000;
        if (now - this.lastMsgAt > staleLimit) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        this.pingSeq += 1;
        this.send({ type: 'ping', t: now, seq: this.pingSeq, rttMs: Math.round(this.rttMs) });
      }, 1000);
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.lastMsgAt = performance.now();
      try {
        const msg = JSON.parse(ev.data);
        switch (msg.type) {
          case 'pong': {
            if (typeof msg.t === 'number') {
              const sample = Math.max(4, Math.min(600, performance.now() - msg.t));
              this.rttMs = this.rttMs * 0.75 + sample * 0.25;
            }
            break;
          }
          case 'authed':
            this.reconnectAttempt = 0;
            this.send({ type: 'ping', t: performance.now(), seq: ++this.pingSeq, rttMs: Math.round(this.rttMs) });
            this.handlers.onAuthed?.(msg.playerId);
            break;
          case 'room_joined':
            this.handlers.onRoomJoined?.(msg.room);
            break;
          case 'room_update':
            this.handlers.onRoomUpdate?.(msg.room);
            break;
          case 'room_left':
            this.handlers.onRoomLeft?.();
            break;
          case 'match_started':
            this.carChaosWireCache = createCarChaosWireCache();
            if (msg.snapshot?.carChaos) {
              updateWireCacheFromSnapshot(this.carChaosWireCache, msg.snapshot);
            }
            if (this.snapshotListeners.size > 0 && msg.snapshot) {
              this.snapshotListeners.forEach((fn) => fn(msg.snapshot));
            }
            this.handlers.onMatchStarted?.(msg.snapshot);
            break;
          case 'snapshot':
            if (msg.snapshot?.carChaos) {
              updateWireCacheFromSnapshot(this.carChaosWireCache, msg.snapshot);
            }
            this.snapshotListeners.forEach((fn) => fn(msg.snapshot));
            this.handlers.onSnapshot?.(msg.snapshot);
            break;
          case 'cs_snap': {
            if (msg.d && this.carChaosWireCache.roster.size > 0) {
              const snap = decodeCarChaosWireSnapshot(
                msg.d as CarChaosWirePacket,
                this.carChaosWireCache,
              );
              this.snapshotListeners.forEach((fn) => fn(snap));
              this.handlers.onSnapshot?.(snap);
            }
            break;
          }
          case 'match_rewards':
            this.handlers.onMatchRewards?.(msg);
            break;
          case 'friends_state':
            if (msg.state) this.handlers.onFriendsState?.(msg.state);
            break;
          case 'friend_presence':
            this.handlers.onFriendPresence?.({
              playerId: msg.playerId,
              online: Boolean(msg.online),
              inRoom: Boolean(msg.inRoom),
              username: msg.username,
              equippedSkin: msg.equippedSkin,
              wins: typeof msg.wins === 'number' ? msg.wins : undefined,
              level: typeof msg.level === 'number' ? msg.level : undefined,
            });
            break;
          case 'lobby_invite':
            if (msg.invite) this.handlers.onLobbyInvite?.(msg.invite);
            break;
          case 'lobby_invites_sync':
            if (Array.isArray(msg.invites)) this.handlers.onLobbyInvitesSync?.(msg.invites);
            break;
          case 'lobby_invite_removed':
            if (typeof msg.inviteId === 'string') this.handlers.onLobbyInviteRemoved?.(msg.inviteId);
            break;
          case 'invite_sent':
            this.handlers.onInfoNotice?.(
              `Invito inviato a ${msg.targetUsername || 'Amico'} (${msg.roomCode})!`,
            );
            break;
          case 'lobby_invite_declined':
            this.handlers.onInfoNotice?.(
              `${msg.targetUsername || 'Il giocatore'} ha rifiutato l'invito.`,
            );
            break;
          case 'error':
            this.handlers.onError?.(msg.message);
            break;
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws) return;
      try {
        ws.close();
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.pingTimer !== null) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.handlers.onConnectionChange?.(false);
      this.scheduleReconnect();
    };
  }

  public send(payload: unknown): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  public sendInput(input: PlayerInput): void {
    if (Array.isArray(input.steps) && input.steps.length > 0) {
      this.send({ type: 'cs_in', d: encodeCompactInput(input) });
    } else {
      this.send({ type: 'input', input });
    }
  }

  public disconnect(): void {
    this.shouldReconnect = false;
    this.clearTimers();
    const cur = this.ws;
    this.ws = null;
    cur?.close();
  }
}

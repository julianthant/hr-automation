import { randomBytes, randomUUID } from "node:crypto";

export type CaptureSessionState =
  | "open"
  | "finalizing"
  | "finalized"
  | "discarded"
  | "expired";

export interface CapturedPhoto {
  index: number;
  filename: string;
  sizeBytes: number;
  mime: string;
  uploadedAt: number;
  blurScore?: number;
  blurFlagged?: boolean;
}

export interface CapturedPhotoInput {
  filename: string;
  sizeBytes: number;
  mime: string;
  blurScore?: number;
  blurFlagged?: boolean;
}

export interface CaptureSession {
  sessionId: string;
  token: string;
  workflow: string;
  formType?: string;
  contextHint?: string;
  createdAt: number;
  expiresAt: number;
  state: CaptureSessionState;
  photos: CapturedPhoto[];
  onFinalize: (session: CaptureSession) => Promise<void>;
  pdfPath?: string;
  phoneConnectedAt?: number;
  phoneUserAgent?: string;
  phoneIp?: string;
}

export interface CaptureSessionEvent {
  ts: number;
  sessionId: string;
  type: string;
  payload: Record<string, unknown>;
}

const TERMINAL_STATES: ReadonlySet<CaptureSessionState> = new Set([
  "finalized",
  "discarded",
  "expired",
]);

const PRE_CONNECT_TTL_MS = 15 * 60 * 1_000;
const CONNECTED_IDLE_TTL_MS = 60 * 60 * 1_000;

export interface CreateSessionInput {
  workflow: string;
  contextHint?: string;
  onFinalize: CaptureSession["onFinalize"];
}

export interface CaptureSessionStore {
  create(input: CreateSessionInput): CaptureSession;
  getById(sessionId: string): CaptureSession | undefined;
  getByToken(token: string): CaptureSession | undefined;
  addPhoto(sessionId: string, input: CapturedPhotoInput): CapturedPhoto | undefined;
  removePhoto(sessionId: string, photoIndex: number): CapturedPhoto | undefined;
  replacePhoto(
    sessionId: string,
    photoIndex: number,
    input: CapturedPhotoInput,
  ): { old: CapturedPhoto; replaced: CapturedPhoto } | undefined;
  reorderPhotos(sessionId: string, fromIndex: number, toIndex: number): boolean;
  setState(sessionId: string, state: CaptureSessionState): void;
  setPdfPath(sessionId: string, path: string): void;
  markPhoneConnected(
    sessionId: string,
    info?: { userAgent?: string; ip?: string },
  ): boolean;
  sweepExpired(): number;
  listAll(): CaptureSession[];
  subscribe(fn: (event: CaptureSessionEvent) => void): () => void;
}

export interface CreateStoreOptions {
  now?: () => number;
}

function genToken(): string {
  return randomBytes(12).toString("base64url");
}

function ttlFor(s: CaptureSession): number {
  return s.phoneConnectedAt == null ? PRE_CONNECT_TTL_MS : CONNECTED_IDLE_TTL_MS;
}

function buildPhoto(
  index: number,
  input: CapturedPhotoInput,
  ts: number,
): CapturedPhoto {
  return {
    index,
    filename: input.filename,
    sizeBytes: input.sizeBytes,
    mime: input.mime,
    uploadedAt: ts,
    ...(typeof input.blurScore === "number" ? { blurScore: input.blurScore } : {}),
    ...(typeof input.blurFlagged === "boolean"
      ? { blurFlagged: input.blurFlagged }
      : {}),
  };
}

function createState(opts: CreateStoreOptions) {
  const now = opts.now ?? Date.now;
  const sessions = new Map<string, CaptureSession>();
  const tokenIndex = new Map<string, string>();
  const subscribers = new Set<(e: CaptureSessionEvent) => void>();
  const nextPhotoIndex = new Map<string, number>();

  function emit(
    sessionId: string,
    type: string,
    payload: Record<string, unknown>,
  ): void {
    const ev: CaptureSessionEvent = { ts: now(), sessionId, type, payload };
    for (const fn of subscribers) {
      try {
        fn(ev);
      } catch { continue }
    }
  }

  function bumpExpiry(s: CaptureSession): void {
    s.expiresAt = now() + ttlFor(s);
  }

  function expireIfDue(s: CaptureSession): void {
    if (s.state !== "open") return;
    if (now() < s.expiresAt) return;
    s.state = "expired";
    emit(s.sessionId, "expired", {});
  }

  return { now, sessions, tokenIndex, subscribers, nextPhotoIndex, emit, bumpExpiry, expireIfDue };
}

type StoreState = ReturnType<typeof createState>;

function sessionAccess({ now, sessions, tokenIndex, nextPhotoIndex, emit, expireIfDue }: StoreState): Pick<
  CaptureSessionStore, "create" | "getById" | "getByToken"
> {
  return {
    create({ workflow, contextHint, onFinalize }): CaptureSession {
      const sessionId = randomUUID();
      let token = genToken();
      while (tokenIndex.has(token)) token = genToken();
      const t = now();
      const session: CaptureSession = {
        sessionId,
        token,
        workflow,
        contextHint,
        createdAt: t,
        expiresAt: t + PRE_CONNECT_TTL_MS,
        state: "open",
        photos: [],
        onFinalize,
      };
      sessions.set(sessionId, session);
      tokenIndex.set(token, sessionId);
      nextPhotoIndex.set(sessionId, 0);
      emit(sessionId, "session_created", {
        workflow,
        contextHint,
        expiresAt: session.expiresAt,
      });
      return session;
    },

    getById(sessionId): CaptureSession | undefined {
      const s = sessions.get(sessionId);
      if (s) expireIfDue(s);
      return s;
    },

    getByToken(token): CaptureSession | undefined {
      const id = tokenIndex.get(token);
      if (!id) return undefined;
      const s = sessions.get(id);
      if (s) expireIfDue(s);
      return s;
    },
  };
}

function photoEdits({ now, sessions, nextPhotoIndex, emit, bumpExpiry, expireIfDue }: StoreState): Pick<
  CaptureSessionStore, "addPhoto" | "removePhoto"
> {
  return {
    addPhoto(sessionId, input): CapturedPhoto | undefined {
      const s = sessions.get(sessionId);
      if (s) expireIfDue(s);
      if (!s || TERMINAL_STATES.has(s.state)) return undefined;
      const idx = nextPhotoIndex.get(sessionId) ?? 0;
      nextPhotoIndex.set(sessionId, idx + 1);
      const photo = buildPhoto(idx, input, now());
      s.photos.push(photo);
      bumpExpiry(s);
      emit(sessionId, "photo_added", { ...photo });
      return photo;
    },

    removePhoto(sessionId, photoIndex): CapturedPhoto | undefined {
      const s = sessions.get(sessionId);
      if (s) expireIfDue(s);
      if (!s || TERMINAL_STATES.has(s.state)) return undefined;
      const arrIdx = s.photos.findIndex((p) => p.index === photoIndex);
      if (arrIdx < 0) return undefined;
      const [removed] = s.photos.splice(arrIdx, 1);
      emit(sessionId, "photo_removed", { photoIndex, source: "phone" });
      return removed;
    },
  };
}

function photoOrder({ now, sessions, emit, bumpExpiry, expireIfDue }: StoreState): Pick<
  CaptureSessionStore, "replacePhoto" | "reorderPhotos"
> {
  return {
    replacePhoto(sessionId, photoIndex, input):
      | { old: CapturedPhoto; replaced: CapturedPhoto }
      | undefined {
      const s = sessions.get(sessionId);
      if (s) expireIfDue(s);
      if (!s || TERMINAL_STATES.has(s.state)) return undefined;
      const arrIdx = s.photos.findIndex((p) => p.index === photoIndex);
      if (arrIdx < 0) return undefined;
      const old = s.photos[arrIdx];
      const replaced = buildPhoto(old.index, input, now());
      s.photos[arrIdx] = replaced;
      bumpExpiry(s);
      emit(sessionId, "photo_replaced", {
        photoIndex,
        oldFilename: old.filename,
        newFilename: replaced.filename,
        ...(typeof replaced.blurScore === "number"
          ? { blurScore: replaced.blurScore }
          : {}),
        ...(typeof replaced.blurFlagged === "boolean"
          ? { blurFlagged: replaced.blurFlagged }
          : {}),
      });
      return { old, replaced };
    },

    reorderPhotos(sessionId, fromIndex, toIndex): boolean {
      const s = sessions.get(sessionId);
      if (s) expireIfDue(s);
      if (!s || TERMINAL_STATES.has(s.state)) return false;
      const len = s.photos.length;
      if (
        !Number.isInteger(fromIndex) ||
        !Number.isInteger(toIndex) ||
        fromIndex < 0 ||
        fromIndex >= len ||
        toIndex < 0 ||
        toIndex >= len
      ) {
        return false;
      }
      if (fromIndex === toIndex) return true;
      const [moved] = s.photos.splice(fromIndex, 1);
      s.photos.splice(toIndex, 0, moved);
      bumpExpiry(s);
      emit(sessionId, "photos_reordered", {
        fromIndex,
        toIndex,
        order: s.photos.map((p) => p.index),
      });
      return true;
    },
  };
}

function sessionUpdates({ sessions, emit }: StoreState): Pick<
  CaptureSessionStore, "setState" | "setPdfPath"
> {
  return {
    setState(sessionId, state): void {
      const s = sessions.get(sessionId);
      if (!s) return;
      if (TERMINAL_STATES.has(s.state)) return;
      const prev = s.state;
      s.state = state;
      switch (state) {
        case "finalizing":
          emit(sessionId, "finalize_requested", {
            photoCount: s.photos.length,
          });
          break;
        case "finalized":
          emit(sessionId, "finalized", {
            pdfPath: s.pdfPath,
            finalizeHandlerOk: true,
          });
          break;
        case "discarded":
          emit(sessionId, "discarded", { source: "system" });
          break;
        case "expired":
          emit(sessionId, "expired", {});
          break;
        default:
          emit(sessionId, "state_changed", { from: prev, to: state });
      }
    },

    setPdfPath(sessionId, p): void {
      const s = sessions.get(sessionId);
      if (!s) return;
      s.pdfPath = p;
      emit(sessionId, "pdf_built", { pdfPath: p });
    },
  };
}

function phoneActivity({ now, sessions, emit, subscribers, expireIfDue, bumpExpiry }: StoreState): Pick<
  CaptureSessionStore, "markPhoneConnected" | "sweepExpired" | "listAll" | "subscribe"
> {
  return {
    markPhoneConnected(sessionId, info): boolean {
      const s = sessions.get(sessionId);
      if (!s) return false;
      expireIfDue(s);
      if (TERMINAL_STATES.has(s.state)) return false;
      if (s.phoneConnectedAt != null) return true;
      s.phoneConnectedAt = now();
      if (info?.userAgent) s.phoneUserAgent = info.userAgent;
      if (info?.ip) s.phoneIp = info.ip;
      if (s.state === "open") bumpExpiry(s);
      emit(sessionId, "phone_connected", {
        userAgent: info?.userAgent,
        ip: info?.ip,
        expiresAt: s.expiresAt,
      });
      return true;
    },

    sweepExpired(): number {
      const t = now();
      let count = 0;
      for (const s of sessions.values()) {
        if (s.state !== "open" || TERMINAL_STATES.has(s.state)) continue;
        if (t >= s.expiresAt) {
          s.state = "expired";
          emit(s.sessionId, "expired", {});
          count += 1;
        }
      }
      return count;
    },

    listAll(): CaptureSession[] {
      for (const s of sessions.values()) expireIfDue(s);
      return [...sessions.values()].sort((a, b) => b.createdAt - a.createdAt);
    },

    subscribe(fn): () => void {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
  };
}

export function createSessionStore(opts: CreateStoreOptions = {}): CaptureSessionStore {
  const state = createState(opts);
  return {
    ...sessionAccess(state),
    ...photoEdits(state),
    ...photoOrder(state),
    ...sessionUpdates(state),
    ...phoneActivity(state),
  };
}

/**
 * Habit Engine v2 — additive Firebase / cache adapter.
 *
 * Does NOT replace the legacy Google OAuth + Firestore progress sync in
 * index.html. That path still owns `users/{uid}` document fields:
 *   progressJson, weight, floorWeight, clientUpdatedAt, schema, updatedAt,
 *   email, restoreNonce, and the unused legacy `progress` map.
 *
 * This module:
 *   - attaches a second Auth listener (Firebase allows many)
 *   - also listens for the `mnn:auth` CustomEvent dispatched by index.html
 *   - reads/writes ONLY namespaced habit subcollections
 *   - caches habit payloads in localStorage keys prefixed `mnn-habit-v1:`
 *     (never `mnn-study-v1` / `:bak` / `:savedAt`)
 *
 * Live Firestore rules (until the additive block in firestore.rules is
 * published to the Firebase console) allow only the user document. Habit
 * writes are therefore best-effort: permission-denied is swallowed and the
 * optimistic cache remains the source of truth until rules go live.
 */

const PROJECT_ID = "japanese-study-83926";
const LS_PREFIX = "mnn-habit-v1:";
const AUTH_EVENT = "mnn:auth";

/** Default for users/{uid}/habit_meta/config — spec §4. */
export const DEFAULT_HABIT_CONFIG = Object.freeze({
  currentLesson: 43,
  cyclePhase: "p1_mechanics",
  nextSessionIso: "",
  consolidationMode: false,
  dailyNewCardCap: 7,
  desiredRetention: 0.89,
  currentStreak: 0,
  shieldDaysUsedThisMonth: 0,
  furiganaDefault: "smart_hide",
  soundEffectsEnabled: true,
  anchorLesson: 43,
  anchorStartDate: "",
  sprintOffsetDays: 0,
  sprintLessons: Object.freeze([]),
  scheduleAnchor: Object.freeze({
    anchorLesson: 43,
    anchorStartDate: "",
    sprintLessons: Object.freeze([]),
    updatedAt: 0
  }),
  tutorialState: Object.freeze({
    version: 1,
    mutedAll: false,
    seen: Object.freeze({}),
    updatedAt: 0
  }),
  naoWatchlist: Object.freeze([]),
  questSave: Object.freeze({ version: 2 }),
  cycleDay: 1,
  frozenLesson: null,
  frozenCycleDay: null
});

export const FIRESTORE_PATHS = Object.freeze({
  projectId: PROJECT_ID,
  database: "(default)",
  userDoc: uid => `users/${uid}`,
  /* Legacy document — DO NOT mutate these field keys from this module. */
  legacyFields: Object.freeze([
    "progressJson", "weight", "floorWeight", "clientUpdatedAt",
    "schema", "updatedAt", "email", "restoreNonce", "progress"
  ]),
  habitConfig: uid => `users/${uid}/habit_meta/config`,
  fsrsCard: (uid, cardId) => `users/${uid}/fsrs_cards/${cardId}`,
  lessonMastery: (uid, lessonId) => `users/${uid}/lesson_mastery/${lessonId}`,
  tutorCycle: (uid, lessonId) => `users/${uid}/tutor_cycles/${lessonId}`,
  dailyLog: (uid, dateKey) => `users/${uid}/daily_logs/${dateKey}`,
  collections: Object.freeze({
    habitMeta: "habit_meta",
    fsrsCards: "fsrs_cards",
    lessonMastery: "lesson_mastery",
    tutorCycles: "tutor_cycles",
    dailyLogs: "daily_logs"
  })
});

const authListeners = new Set();
const writeQueue = [];
let currentUser = null;
let authBound = false;
let firebaseWaiter = null;

function lsGet(key, fallback = null) {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

export function cacheGet(key, fallback = null) {
  return lsGet(key, fallback);
}

export function cacheSet(key, value) {
  return lsSet(key, value);
}

export function getCachedSessionQueue() {
  return lsGet("sessionQueue", null);
}

export function setCachedSessionQueue(queue) {
  return lsSet("sessionQueue", {
    queue: queue || [],
    cachedAtIso: new Date().toISOString()
  });
}

function emitAuth(user) {
  currentUser = user || null;
  if (currentUser) {
    try { lsSet("authUid", { uid: currentUser.uid, email: currentUser.email || "" }); }
    catch (e) {}
  }
  authListeners.forEach(fn => {
    try { fn(currentUser); } catch (e) { console.warn("[habit-store] auth listener", e); }
  });
}

function userFromEvent(ev) {
  return (ev && ev.detail && ev.detail.user) || null;
}

function bindAuthEvent() {
  window.addEventListener(AUTH_EVENT, ev => emitAuth(userFromEvent(ev)));
}

function firebaseAuth() {
  const bridge = window.MNN_LEGACY;
  if (bridge && typeof bridge.getAuth === "function") {
    const a = bridge.getAuth();
    if (a) return a;
  }
  if (typeof window.firebase !== "undefined" && window.firebase.auth) {
    try { return window.firebase.auth(); } catch (e) { return null; }
  }
  return null;
}

function firebaseDb() {
  const bridge = window.MNN_LEGACY;
  if (bridge && typeof bridge.getDb === "function") {
    const db = bridge.getDb();
    if (db) return db;
  }
  if (typeof window.firebase !== "undefined" && window.firebase.firestore) {
    try { return window.firebase.firestore(); } catch (e) { return null; }
  }
  return null;
}

export function waitForFirebase(timeoutMs = 20000) {
  if (firebaseWaiter) return firebaseWaiter;
  firebaseWaiter = new Promise(resolve => {
    const start = Date.now();
    const tick = () => {
      const auth = firebaseAuth();
      const db = firebaseDb();
      if (auth && db) {
        resolve({ auth, db, firebase: window.firebase });
        return;
      }
      if (Date.now() - start > timeoutMs) {
        resolve(null);
        return;
      }
      setTimeout(tick, 120);
    };
    tick();
  });
  return firebaseWaiter;
}

function bindFirebaseAuthListener() {
  if (authBound) return;
  const auth = firebaseAuth();
  if (!auth || typeof auth.onAuthStateChanged !== "function") return;
  authBound = true;
  auth.onAuthStateChanged(user => emitAuth(user || null));
}

/**
 * Subscribe to Google auth. Fires immediately with the current user (or null).
 * This is the Wave 1 auth hook later workers must use — do not add a third
 * initializeApp / signInWithPopup path.
 */
export function onAuthStateChanged(callback) {
  if (typeof callback !== "function") return () => {};
  authListeners.add(callback);
  try { callback(currentUser); } catch (e) {}
  return () => authListeners.delete(callback);
}

export function getCurrentUser() {
  if (currentUser) return currentUser;
  const bridge = window.MNN_LEGACY;
  if (bridge && typeof bridge.getUser === "function") {
    const u = bridge.getUser();
    if (u) {
      currentUser = u;
      return u;
    }
  }
  const auth = firebaseAuth();
  if (auth && auth.currentUser) {
    currentUser = auth.currentUser;
    return currentUser;
  }
  return null;
}

export function getUid() {
  const u = getCurrentUser();
  return u ? u.uid : null;
}

function userDoc(uid) {
  const db = firebaseDb();
  if (!db || !uid) return null;
  return db.collection("users").doc(uid);
}

function col(uid, name) {
  const parent = userDoc(uid);
  return parent ? parent.collection(name) : null;
}

function isPermissionDenied(err) {
  const code = err && err.code ? String(err.code) : "";
  const msg = err && err.message ? String(err.message) : String(err || "");
  return code === "permission-denied" || /PERMISSION_DENIED|insufficient permissions/i.test(msg);
}

async function safeSet(ref, data, merge) {
  if (!ref) return { ok: false, reason: "no-ref" };
  try {
    if (merge) await ref.set(data, { merge: true });
    else await ref.set(data);
    return { ok: true };
  } catch (err) {
    if (isPermissionDenied(err)) return { ok: false, reason: "permission-denied" };
    console.warn("[habit-store] write failed", err);
    return { ok: false, reason: (err && err.message) || "write-failed" };
  }
}

async function safeGet(ref) {
  if (!ref) return null;
  try {
    const snap = await ref.get();
    return snap && snap.exists ? snap.data() : null;
  } catch (err) {
    if (!isPermissionDenied(err)) console.warn("[habit-store] read failed", err);
    return null;
  }
}

function withHabitDefaults(stored) {
  return { ...DEFAULT_HABIT_CONFIG, ...(stored && typeof stored === "object" ? stored : {}) };
}

export async function ensureHabitConfig() {
  const uid = getUid();
  const cached = withHabitDefaults(cacheGet("config", null));
  if (!uid) return cached;
  const ref = col(uid, FIRESTORE_PATHS.collections.habitMeta);
  if (!ref) return cached;
  const existing = await safeGet(ref.doc("config"));
  if (existing && typeof existing.currentLesson === "number") {
    cacheSet("config", existing);
    return withHabitDefaults(existing);
  }
  const fresh = withHabitDefaults(cached);
  const written = await safeSet(ref.doc("config"), fresh, true);
  if (written.ok) cacheSet("config", fresh);
  return fresh;
}

export async function getHabitConfig() {
  const uid = getUid();
  const cached = withHabitDefaults(cacheGet("config", null));
  if (!uid) return cached;
  const ref = col(uid, FIRESTORE_PATHS.collections.habitMeta);
  if (!ref) return cached;
  const data = await safeGet(ref.doc("config"));
  if (data) {
    cacheSet("config", data);
    return withHabitDefaults(data);
  }
  return cached;
}

export async function setHabitConfig(patch) {
  const uid = getUid();
  const next = withHabitDefaults({ ...(cacheGet("config", null) || {}), ...(patch || {}) });
  cacheSet("config", next);
  if (!uid) return next;
  const ref = col(uid, FIRESTORE_PATHS.collections.habitMeta);
  if (!ref) return next;
  await safeSet(ref.doc("config"), next, true);
  return next;
}

export async function upsertFsrsCard(cardId, doc) {
  const uid = getUid();
  const payload = { ...(doc || {}), cardId };
  cacheSet("card:" + cardId, payload);
  if (!uid) return { ok: false, reason: "signed-out", cached: true };
  const ref = col(uid, FIRESTORE_PATHS.collections.fsrsCards);
  if (!ref) return { ok: false, reason: "no-db", cached: true };
  return safeSet(ref.doc(cardId), payload, true);
}

export async function getFsrsCard(cardId) {
  const cached = cacheGet("card:" + cardId, null);
  const uid = getUid();
  if (!uid) return cached;
  const ref = col(uid, FIRESTORE_PATHS.collections.fsrsCards);
  if (!ref) return cached;
  const data = await safeGet(ref.doc(cardId));
  if (data) cacheSet("card:" + cardId, data);
  return data || cached;
}

export function enqueueWrite(op) {
  writeQueue.push({ op, at: Date.now() });
}

export async function flushPendingWrites() {
  if (!writeQueue.length) return { flushed: 0 };
  const db = firebaseDb();
  const uid = getUid();
  if (!db || !uid || typeof db.batch !== "function") {
    return { flushed: 0, reason: uid ? "no-db" : "signed-out" };
  }
  const batch = db.batch();
  const pending = writeQueue.splice(0, writeQueue.length);
  pending.forEach(item => {
    const op = item.op || {};
    const parent = userDoc(uid);
    if (!parent || !op.collection || !op.id) return;
    const ref = parent.collection(op.collection).doc(op.id);
    batch.set(ref, op.data || {}, { merge: op.merge !== false });
  });
  try {
    await batch.commit();
    return { flushed: pending.length };
  } catch (err) {
    pending.forEach(p => writeQueue.unshift(p));
    if (!isPermissionDenied(err)) console.warn("[habit-store] batch flush", err);
    return { flushed: 0, reason: isPermissionDenied(err) ? "permission-denied" : "commit-failed" };
  }
}

/**
 * Read-only view of legacy progress (Leitner boxes, kanji streaks, verb pills).
 * Habit workers must not write these keys.
 */
export function getLegacyProgress() {
  const bridge = window.MNN_LEGACY;
  if (bridge && typeof bridge.getProgress === "function") {
    try { return bridge.getProgress(); } catch (e) { return null; }
  }
  return null;
}

export async function initFirebaseStore() {
  bindAuthEvent();
  const ready = await waitForFirebase();
  bindFirebaseAuthListener();
  const user = getCurrentUser();
  if (user) emitAuth(user);
  else if (!currentUser) emitAuth(null);
  if (user) {
    try { await ensureHabitConfig(); } catch (e) {}
  }
  return { ready: !!ready, uid: getUid() };
}

bindAuthEvent();

/**
 * EncounterDirector — 8–14 tile steps between fights.
 * Bucket mix: 15% bounty (Nao watchlist) / 45% active lesson / 40% due FSRS.
 */

export const STEP_MIN = 8;
export const STEP_MAX = 14;
export const BUCKET_WEIGHTS = Object.freeze({
  bounty: 0.15,
  active: 0.45,
  due: 0.40
});

export function mulberry32(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return function rng() {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function nextEncounterSteps(rng) {
  const r = typeof rng === "function" ? rng() : Math.random();
  return STEP_MIN + Math.floor(r * (STEP_MAX - STEP_MIN + 1));
}

export function pickBucket(rng) {
  const r = typeof rng === "function" ? rng() : Math.random();
  if (r < BUCKET_WEIGHTS.bounty) return "bounty";
  if (r < BUCKET_WEIGHTS.bounty + BUCKET_WEIGHTS.active) return "active";
  return "due";
}

function pickFrom(list, rng) {
  if (!list || !list.length) return null;
  const r = typeof rng === "function" ? rng() : Math.random();
  return list[Math.floor(r * list.length)];
}

/**
 * @param {object} pools { bounty, active, due } arrays of prompt/card objects
 * @param {function} [rng]
 */
export function pickEncounterCard(pools, rng) {
  const order = [pickBucket(rng)];
  if (order[0] !== "active") order.push("active");
  if (order[0] !== "due") order.push("due");
  if (order[0] !== "bounty") order.push("bounty");
  for (const key of order) {
    const card = pickFrom(pools && pools[key], rng);
    if (card) return { bucket: key, card };
  }
  return { bucket: "active", card: null };
}

export function createEncounterDirector(opts = {}) {
  const rng = opts.rng || mulberry32(opts.seed || Date.now());
  let remaining = nextEncounterSteps(rng);
  let last = null;

  return {
    remaining() { return remaining; },
    noteStep() {
      remaining -= 1;
      if (remaining > 0) return null;
      remaining = nextEncounterSteps(rng);
      last = pickEncounterCard(opts.pools || {}, rng);
      return last;
    },
    force(pools) {
      last = pickEncounterCard(pools || opts.pools || {}, rng);
      remaining = nextEncounterSteps(rng);
      return last;
    },
    last() { return last; },
    setPools(pools) { opts.pools = pools; }
  };
}

export default {
  STEP_MIN,
  STEP_MAX,
  BUCKET_WEIGHTS,
  mulberry32,
  nextEncounterSteps,
  pickBucket,
  pickEncounterCard,
  createEncounterDirector
};

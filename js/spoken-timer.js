/**
 * 8-second spoken tension ring (Master Spec §4.1).
 * Pause/resume for the Tactical Field Guide; jade freeze on Reveal.
 */

export const RING_CIRCUMFERENCE = 175.93; // 2 * Math.PI * 28

export const SpokenTimer = {
  rafId: null,
  t0: 0,
  elapsedBeforePause: 0,
  paused: false,
  frozenLatencyMs: null,

  start() {
    this.cancel();
    this.t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.elapsedBeforePause = 0;
    this.paused = false;
    this.frozenLatencyMs = null;
    this.tick();
  },

  pause() {
    if (this.paused || this.frozenLatencyMs !== null) return;
    this.paused = true;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (this.t0) this.elapsedBeforePause += now - this.t0;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    const wrap = typeof document !== "undefined" ? document.querySelector(".tension-wrap") : null;
    const label = typeof document !== "undefined" ? document.getElementById("spoken-timer-label") : null;
    if (wrap) wrap.dataset.ringState = "paused";
    if (label) label.textContent = "HOLD";
  },

  resume() {
    if (!this.paused || this.frozenLatencyMs !== null) return;
    this.paused = false;
    this.t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.tick();
  },

  freezeOnReveal() {
    if (this.frozenLatencyMs !== null) return this.frozenLatencyMs;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const activeDelta = this.paused ? 0 : (now - this.t0);
    this.frozenLatencyMs = Math.max(0, Math.round(this.elapsedBeforePause + activeDelta));
    this.paused = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    const wrap = typeof document !== "undefined" ? document.querySelector(".tension-wrap") : null;
    const label = typeof document !== "undefined" ? document.getElementById("spoken-timer-label") : null;
    if (wrap) wrap.dataset.ringState = "frozen";
    if (label) {
      const sec = Math.min(15, this.frozenLatencyMs / 1000).toFixed(1);
      label.textContent = `${sec}s`;
    }
    return this.frozenLatencyMs;
  },

  elapsedMs() {
    if (this.frozenLatencyMs !== null) return this.frozenLatencyMs;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const activeDelta = this.paused ? 0 : (now - this.t0);
    return Math.max(0, this.elapsedBeforePause + activeDelta);
  },

  tick() {
    if (this.paused || this.frozenLatencyMs !== null) return;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const elapsedMs = this.elapsedBeforePause + (now - this.t0);
    const sec = elapsedMs / 1000;
    const wrap = typeof document !== "undefined" ? document.querySelector(".tension-wrap") : null;
    const ring = typeof document !== "undefined" ? document.getElementById("spoken-tension-ring") : null;
    const label = typeof document !== "undefined" ? document.getElementById("spoken-timer-label") : null;

    if (wrap) {
      wrap.dataset.ringState = sec < 5 ? "calm" : (sec < 8 ? "warn" : "overtime");
    }
    if (ring) {
      const progress = Math.min(1, sec / 8);
      ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));
    }
    if (label) {
      label.textContent = sec >= 15 ? "15.0s+" : `${sec.toFixed(1)}s`;
    }
    if (typeof requestAnimationFrame === "function") {
      this.rafId = requestAnimationFrame(() => this.tick());
    }
  },

  cancel() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.paused = false;
    this.frozenLatencyMs = null;
    this.elapsedBeforePause = 0;
  }
};

if (typeof window !== "undefined") window.SpokenTimer = SpokenTimer;
export default SpokenTimer;

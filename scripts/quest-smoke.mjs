#!/usr/bin/env node
/**
 * Headless Chrome smoke for #/quest at 1120×760.
 * Usage: node scripts/quest-smoke.mjs [baseUrl]
 */
import { spawn } from "node:child_process";
import http from "node:http";
import { createReadStream, statSync, existsSync } from "node:fs";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8765;
const BASE = process.argv[2] || `http://127.0.0.1:${PORT}`;
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".woff2": "font/woff2"
};

function startStatic() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent((req.url || "/").split("?")[0].split("#")[0]);
      if (p.endsWith("/")) p += "index.html";
      const file = join(root, p);
      if (!file.startsWith(root) || !existsSync(file)) {
        res.writeHead(404); res.end("no"); return;
      }
      try {
        const st = statSync(file);
        if (st.isDirectory()) {
          res.writeHead(302, { Location: p + "/" }); res.end(); return;
        }
        res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
        createReadStream(file).pipe(res);
      } catch (e) {
        res.writeHead(500); res.end(String(e));
      }
    });
    srv.listen(PORT, "127.0.0.1", () => resolve(srv));
  });
}

async function waitJson(url, n = 40) {
  for (let i = 0; i < n; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch (e) { /* retry */ }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error("cdp not ready " + url);
}

function cdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pend = new Map();
    ws.addEventListener("open", () => resolve({
      send(method, params) {
        const n = ++id;
        return new Promise((res, rej) => {
          pend.set(n, { res, rej });
          ws.send(JSON.stringify({ id: n, method, params }));
        });
      },
      close() { ws.close(); }
    }));
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pend.has(msg.id)) {
        const { res, rej } = pend.get(msg.id);
        pend.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
    ws.addEventListener("error", reject);
  });
}

const chrome = spawn("google-chrome", [
  "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
  "--window-size=1120,760", "--remote-debugging-port=9223",
  "about:blank"
], { stdio: "ignore" });

let srv;
let failed = 0;
function ok(label, cond) {
  if (!cond) { failed += 1; console.error("FAIL", label); }
  else console.log("ok  ", label);
}

try {
  srv = await startStatic();
  const list = await waitJson("http://127.0.0.1:9223/json/list");
  const page = list.find(p => p.type === "page") || list[0];
  const client = await cdp(page.webSocketDebuggerUrl);
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 1120, height: 760, deviceScaleFactor: 1, mobile: false
  });
  await client.send("Page.navigate", { url: `${BASE}/index.html#/quest` });
  await new Promise(r => setTimeout(r, 6000));
  const evalFn = async expr => {
    const r = await client.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || "eval");
    return r.result.value;
  };
  const info = await evalFn(`(async () => {
    await new Promise(r => setTimeout(r, 800));
    const q = document.getElementById("habit-quest");
    const nav = document.getElementById("habit-nav");
    const canvas = document.getElementById("quest-pixel-canvas");
    const rula = document.getElementById("quest-rula-btn");
    const portal = document.getElementById("quest-portal-card");
    const btns = [...document.querySelectorAll(".quest-cmd button")];
    const minH = btns.reduce((m, b) => Math.min(m, b.getBoundingClientRect().height || 99), 99);
    const scroll = document.documentElement.scrollHeight - window.innerHeight;
    const bodyScroll = document.body.scrollHeight - window.innerHeight;
    const dpad = document.getElementById("quest-dpad");
    const aInDpad = !!(dpad && dpad.querySelector('[data-pad="a"]'));
    const aBtn = document.querySelector(".quest-btn-a");
    const bBtn = document.querySelector(".quest-btn-b");
    const comps = [...document.querySelectorAll(".quest-comp")];
    const minComp = comps.reduce((m, el) => Math.min(m, el.getBoundingClientRect().height || 99), comps.length ? 99 : 44);
    const log = document.getElementById("quest-log");
    const logH = log ? log.getBoundingClientRect().height : 0;
    const titles = document.querySelectorAll(".quest-title, .quest-console-grid > h1, .quest-console-grid > h2");
    let colors = 0;
    let stick = 0;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const set = new Set();
      for (let i = 0; i < data.length; i += 16) {
        if (data[i + 3] < 10) continue;
        const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
        set.add(key);
        if (key === 0xf2c14e || key === 0x3d7a3a) stick += 1;
      }
      colors = set.size;
    }
    const dockText = document.getElementById("quest-overworld-cmd")?.innerText || "";
    return {
      hash: location.hash,
      tab: document.getElementById("habit-root")?.getAttribute("data-habit-tab"),
      questKids: q ? q.children.length : 0,
      canvas: !!(canvas && canvas.getBoundingClientRect().width),
      canvasId: canvas && canvas.id,
      rula: !!rula,
      portal: !!portal,
      navTabs: nav ? nav.querySelectorAll("[data-habit-tab]").length : 0,
      minBtn: minH,
      pageScroll: Math.max(0, scroll, bodyScroll),
      map: document.getElementById("quest-map-name")?.textContent || "",
      innerW: window.innerWidth,
      innerH: window.innerHeight,
      scrollH: document.documentElement.scrollHeight,
      aInDpad,
      aH: aBtn ? aBtn.getBoundingClientRect().height : 0,
      bH: bBtn ? bBtn.getBoundingClientRect().height : 0,
      minComp,
      logH,
      titleCount: titles.length,
      colors,
      stick,
      cartridge: document.body.classList.contains("quest-cartridge-mode"),
      dockText,
      exit: !!document.getElementById("quest-exit-pill")
    };
  })()`);
  console.log(JSON.stringify(info, null, 2));
  ok("hash quest", info.hash.startsWith("#/quest"));
  ok("tab quest", info.tab === "quest");
  ok("pixel canvas", info.canvas && info.canvasId === "quest-pixel-canvas");
  ok("rula", info.rula);
  ok("5 nav tabs", info.navTabs === 5);
  ok("1120 wide", info.innerW === 1120);
  ok("page scroll ~0", info.pageScroll <= 2);
  ok("scrollHeight<=innerHeight", info.scrollH <= info.innerH + 1);
  ok("dock buttons 48+", info.minBtn >= 47);
  ok("no fillRect stick-blocks", info.colors >= 20 && info.stick < 80);
  ok("no ほこら shortcut", !/ほこら/.test(info.dockText));
  ok("no どうじょう shortcut", !/どうじょう/.test(info.dockText));
  ok("no duplicate title", info.titleCount === 0);
  ok("companions 44+", info.minComp >= 44);
  ok("A off D-pad center", info.aInDpad === false && info.aH >= 58);
  ok("B 46px", info.bH >= 44 && info.bH <= 50);
  ok("log 112px", info.logH >= 100 && info.logH <= 130);
  ok("cartridge mode", info.cartridge);
  ok("EXIT pill", info.exit);
  ok("L43 label", /きざしの見張り台/.test(info.map));

  await evalFn(`document.getElementById("quest-rula-btn")?.click()`);
  await new Promise(r => setTimeout(r, 400));
  await evalFn(`document.querySelector('[data-waypoint="wp_l01"]')?.click()`);
  await new Promise(r => setTimeout(r, 500));
  const after = await evalFn(`document.getElementById("quest-map-name")?.textContent || ""`);
  ok("rula to L1", /名刺/.test(after));
  await evalFn(`document.getElementById("quest-rula-btn")?.click()`);
  await new Promise(r => setTimeout(r, 300));
  await evalFn(`document.querySelector('[data-waypoint="wp_l43"]')?.click()`);
  await new Promise(r => setTimeout(r, 500));
  const back = await evalFn(`document.getElementById("quest-map-name")?.textContent || ""`);
  ok("rula back L43", /きざしの見張り台/.test(back));

  const battle = await evalFn(`(async () => {
    if (window.__questDebug && typeof window.__questDebug.openDojo === "function") {
      await window.__questDebug.openDojo();
    }
    await new Promise(r => setTimeout(r, 300));
    document.querySelector("[data-dojo-bounty]")?.click();
    await new Promise(r => setTimeout(r, 500));
    const menu = document.getElementById("quest-battle-menu");
    const cmds = [...(menu ? menu.querySelectorAll("button") : [])];
    const min = cmds.reduce((m, b) => Math.min(m, b.getBoundingClientRect().height || 99), 99);
    cmds[0]?.click();
    await new Promise(r => setTimeout(r, 500));
    const ring = document.getElementById("quest-spoken-ring") || document.querySelector(".tension-wrap");
    if (window.TutorialEngine) window.TutorialEngine.open("tut_quest_bounty", true);
    await new Promise(r => setTimeout(r, 250));
    const hold = document.getElementById("spoken-timer-label")?.textContent || "";
    const tutOn = !!window.TutorialEngine?.activeId;
    document.querySelector("[data-tut-action=got-it]")?.click();
    await new Promise(r => setTimeout(r, 200));
    const holdAfter = document.getElementById("spoken-timer-label")?.textContent || "";
    const inputs = document.querySelectorAll("#habit-quest input, .quest-battle input");
    await new Promise(r => setTimeout(r, 8200));
    const pad = document.querySelector(".conj-pad, .cloze-pills, .ad-pills");
    const firstPad = pad && pad.querySelector("button:not([disabled])");
    if (firstPad) firstPad.click();
    await new Promise(r => setTimeout(r, 500));
    const keys = Object.keys(localStorage).filter(k => k.includes("mnn-habit-v1:card"));
    const watch = JSON.parse(localStorage.getItem("mnn-habit-v1:config") || "{}");
    return {
      menu: !!menu,
      cmdCount: cmds.length,
      minCmd: min,
      ring: !!ring,
      inputs: inputs.length,
      hold,
      tutOn,
      holdAfter,
      fsrsKeys: keys.length,
      watchlist: Array.isArray(watch.naoWatchlist) ? watch.naoWatchlist.length : 0,
      save: !!localStorage.getItem("player_save_v2")
    };
  })()`);
  console.log("battle", JSON.stringify(battle));
  ok("battle menu", battle.menu && battle.cmdCount === 5);
  ok("battle buttons 48+", battle.minCmd >= 47);
  ok("spoken ring", battle.ring);
  ok("no combat input", battle.inputs === 0);
  ok("tutorial HOLD", battle.hold === "HOLD" || battle.tutOn);
  ok("resume after HOLD", battle.holdAfter !== "HOLD");
  ok("player_save_v2", battle.save);
  ok("fsrs card write", battle.fsrsKeys > 0);
  ok("8s+ watchlist", battle.watchlist > 0);

  client.close();
} catch (e) {
  failed += 1;
  console.error("FAIL smoke", e);
} finally {
  try { chrome.kill(); } catch (e) {}
  if (srv) srv.close();
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nSMOKE PASS");

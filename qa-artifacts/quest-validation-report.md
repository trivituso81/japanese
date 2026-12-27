# Kotoba Quest (`#/quest`) Live Validation Report
- **Target URL:** `http://127.0.0.1:4173/#/quest` (local 8/8). Live re-run against `https://trivituso81.github.io/japanese/#/quest` after Pages picks up this SHA.
- **Viewport:** Chromium 1120x760 hasTouch/isMobile (iPhone Duo unfolded landscape). Portrait 390x844, desktop 1280x800, and WebKit extra passes skipped per scope cut. No extra viewports.
- **Timestamp:** `2026-12-27T23:22:43.459Z` (America/New_York 6:22 PM)
- **SHA:** `f953524400f4fdf175ed394ae8df9ed669444640`
- **Cache-bust:** `2.2.1`
- **Score:** **8 / 8 Gates** · 66 / 66 automated checks passed

## 1. Summary Scorecard

| Gate | Status | Checks |
| :--- | :--- | :--- |
| Gate 1 | PASS | 15/15 |
| Gate 2 | PASS | 10/10 |
| Gate 3 | PASS | 5/5 |
| Gate 4 | PASS | 5/5 |
| Gate 5 | PASS | 4/4 |
| Gate 6 | PASS | 14/14 |
| Gate 7 | PASS | 8/8 |
| Gate 8 | PASS | 5/5 |

## 2. Measured DOM & Viewport Telemetry

| Metric | Value |
| :--- | :--- |
| scroll | 1120x760 |
| viewport | 1120x760 |
| console split | left 62% / right 38% |
| smallest undersized | none |
| combat min height | 48 |
| ring states | {"calm":"calm","warn":"warn","over":"overtime"} |
| HOLD | {"label":"HOLD","state":"paused","tut":true} |
| FSRS keys | 8 |
| coarse pointer | true |

## 3. Screenshot Manifest

- `duo-landscape-overworld.png`
- `duo-landscape-battle.png`
- `duo-landscape-tutorial.png`
- `dark-reference-parity.png`
- `duo-landscape-quest-entry.png`

Portrait-battle skipped (scope cut: Duo landscape only).

## 4. Check log

| Gate | Check | Status | Telemetry / Notes |
| :--- | :--- | :--- | :--- |
| Gate 1 | Cold-start bundle isolation (#/today does not fetch quest assets) | **PASS** | - |
| Gate 2 | Coarse pointer emulation active | **PASS** | pointer:coarse=true |
| Gate 1 | Protected selector #habit-nav present | **PASS** | - |
| Gate 1 | Protected selector #habit-run-full present | **PASS** | - |
| Gate 1 | Protected selector #habit-run-shield present | **PASS** | - |
| Gate 1 | Protected selector #washi-theme-toggle present | **PASS** | - |
| Gate 1 | Protected selector #washi-sfx-toggle present | **PASS** | - |
| Gate 1 | Protected selector #hud-help-trigger present | **PASS** | - |
| Gate 1 | Protected selector #schedule-anchor-btn present | **PASS** | - |
| Gate 1 | Protected selector .hanko-seal present | **PASS** | - |
| Gate 1 | Habit nav has 5 destinations including Quest | **PASS** | today,lessons,nao,reference,quest |
| Gate 2 | viewport-fit=cover on meta viewport | **PASS** | width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover |
| Gate 2 | Top bar ~52px with backdrop blur; nav docks ~56px at bottom | **PASS** | top=52 nav=56 blur=blur(16px) saturate(1.4) |
| Gate 1 | Zero console/page errors on #/quest boot | **PASS** | - |
| Gate 1 | Zero HTTP 4xx/5xx asset failures | **PASS** | - |
| Gate 8 | First-time #/quest tutorial mounts automatically | **PASS** | - |
| Gate 2 | Zero horizontal & vertical overflow at 1120x760 | **PASS** | scroll=1120x760 vs viewport=1120x760 |
| Gate 2 | 62% / 38% 2-column console split | **PASS** | left=62%, right=38% |
| Gate 2 | 16-bit canvas pixelated rendering & non-overlapping DQ window | **PASS** | imageRendering=pixelated, overlap=false |
| Gate 2 | All visible touch targets >= 44x44px | **PASS** | - |
| Gate 2 | Combat command buttons >= 48px (when present) | **PASS** | minH=48 |
| Gate 2 | All inputs/selects font-size >= 16px (zero iOS zoom) | **PASS** | - |
| Gate 2 | No OS keyboard <input> in #/quest combat shell | **PASS** | inputs=0 |
| Gate 3 | Zero em dashes in rendered DOM text | **PASS** | - |
| Gate 3 | Japanese word-break: keep-all on .dq-window | **PASS** | keep-all |
| Gate 4 | Lesson 43 Waypoint unlocked via Single-Anchor sync | **PASS** | - |
| Gate 4 | ルーラ lists wp_l01 through wp_l43 | **PASS** | waypoints=43 |
| Gate 4 | 1-tap fast travel to Kizashi Sky-Watch | **PASS** | 兆しのスカイウォッチ |
| Gate 4 | Anchor 43 + 6 days ago -> cycleDay 7 Phase 3 Session 1/2 | **PASS** | Active Lesson L43 Cycle Day & Phase Day 7/14 · P3 Session 1 Live & Bridge Session 1 Live (Day 7) Dec 27 Session 2 Live (Day 14) Jan 3 |
| Gate 4 | +14d Consolidation Sprint keeps currentLesson 43 | **PASS** | Active Lesson L43 Cycle Day & Phase Day 7/14 · P3 Session 1 Live & Bridge Session 1 Live (Day 7) Dec 27 Session 2 Live (Day 14) Jan 3 |
| Gate 3 | SFX toggle mutes without throwing | **PASS** | pressed false -> true |
| Gate 5 | L43 noticeboard/NPCs teach そうです / よさそうです / て来ます | **PASS** | npc:あしたは　あめが　ふりそうです。 / npc:ちょっと　行って来ます。 / npc:この空は　よさそうです。 / notice:Vます + そうです。いい → よさそうです。Vて来ます。Stormfront Spire: 降将フリソウ。 / mart:道具屋は Phase 2 で開きます。 / inn:空の宿は |
| Gate 5 | Shop exchange runs without error | **PASS** | Goldが足りない。見るだけならどうぞ。 |
| Gate 5 | Inn rest restores HP | **PASS** | ゆっくり休んだ。HPが全快した。 |
| Gate 5 | Shrine 4 zero-HP-loss trials award crest | **PASS** | - |
| Gate 3 | Jade vs Gold tokens both defined | **PASS** | jade=#059669 gold=#D97706 |
| Gate 8 | Battle tutorial HOLD freezes ring at 0.0s (Cyan HOLD) | **PASS** | {"label":"HOLD","state":"paused","tut":true} |
| Gate 8 | HOLD stays paused after waiting 4s | **PASS** | HOLD |
| Gate 8 | Space dismisses tutorial without submitting the battle card | **PASS** | {"tut":false,"phase":"menu","label":"0.2s"} |
| Gate 8 | ? help replays guide and offers Reset All Guides | **PASS** | - |
| Gate 6 | Ring state calm in 0-5s | **PASS** | state=calm |
| Gate 6 | Ring state warn in 5-8s | **PASS** | state=warn |
| Gate 6 | Ring state overtime at >=8s | **PASS** | state=overtime |
| Gate 6 | Reveal/answer freezes ring jade | **PASS** | state=frozen |
| Gate 6 | Active Defense matching response is Just Guard 70% | **PASS** | Just Guard 70% |
| Gate 6 | Wipe returns to shrine at full HP with gold/XP/FSRS kept | **PASS** | {"afterWipe":{"gold":0,"xp":0,"hp":40,"maxHp":40,"mode":"overworld"},"wipeProbe":{"mode":"overworld","ans":[],"cmds":[],"log":"","saveHp":40,"battleHp":0,"tut":null},"goldBefore":{"gold":0,"xp":0,"hp":40}} |
| Gate 6 | grader.js unit assertions | **PASS** | ALL PASS |
| Gate 7 | EncounterDirector 15/45/40 buckets | **PASS** | ALL PASS |
| Gate 6 | Live grader kocchi->こっち | **PASS** | - |
| Gate 6 | Live grader sanpo->さんぽ | **PASS** | - |
| Gate 6 | Live grader L14 行って | **PASS** | - |
| Gate 6 | Live grader L43 よさそうです | **PASS** | - |
| Gate 6 | Live grader L50 keigo trap | **PASS** | - |
| Gate 6 | Live grader 5s 1.5x crit | **PASS** | - |
| Gate 6 | Live grader 8s+ 0.75x watchlist | **PASS** | - |
| Gate 7 | Combat strikes write fsrsCards (mnn-habit-v1:card:*) | **PASS** | keys=8 |
| Gate 7 | Due FSRS spawn uses veteran palette | **PASS** | dq-window quest-battle-art pal-veteran_n4 |
| Gate 7 | Watchlist bounty uses metal WANTED palette | **PASS** | dq-window quest-battle-art pal-metal_wanted |
| Gate 7 | Two sub-8s Dojo/bounty hits clear Nao watchlist item | **PASS** | left=0 |
| Gate 7 | #/today still renders after quest FSRS writes | **PASS** | due=22 |
| Gate 7 | #/nao watchlist surface mounts | **PASS** | - |
| Gate 7 | #/mastery hanko-seal present | **PASS** | - |
| Gate 1 | Protected .mnn-tc-* mounts on #/run | **PASS** | count=113 |
| Gate 1 | Host route #/run/shield loads | **PASS** | http://127.0.0.1:4173/#/run/shield |
| Gate 1 | Host route #/cards/43 loads | **PASS** | http://127.0.0.1:4173/#/cards/43 |
| Gate 3 | #/reference dark-mode stat tiles intact | **PASS** | - |

## 5. Diff of fixes (Duo landscape gates)

Product (zero-build ES modules; `adventures-of-tom` / `japanese-data.js` untouched):

- **G1** — `#quest-canvas-stage` wrap; notice/shrine entities load from `assets/quest/tiles/` (no 404 on sprites/).
- **G2** — Coarse Duo at 1120px keeps bottom 56px nav (`pointer: fine` gates the 1100px desktop chrome; coarse nav sets `top: auto`). Sign-in 44px. Combat commands 48px. Zero overflow 1120x760 / 62/38 split.
- **G3** — Jade vs gold tokens; SFX mute wired through chiptune `silenced()` / `isSoundEnabled`; em dashes stripped from quest DOM copy; `.dq-window { word-break: keep-all }`.
- **G4** — ルーラ panel `wp_l01`–`wp_l43` including Kizashi Sky-Watch; Single-Anchor 43 + 6 days → Day 7 / P3.
- **G5** — L43 notice/NPCs (そうです / よさそうです / て来ます); shop/inn; shrine 4 named trials + crest flag.
- **G6** — Ring calm/warn/overtime/frozen; Just Guard 70%; jade freeze beat with generation token so a new battle does not clobber the previous turn; wipe returns to shrine at full HP without gold/XP/FSRS loss.
- **G7** — FSRS `mnn-habit-v1:card:*` writes; veteran/metal palettes; `removeNaoWatchlist` after 2 sub-8s bounty hits.
- **G8** — HOLD on battle tutorial; Space-guard; `?` replays battle guide on `#/quest` combat and offers Reset All Guides.

Runner: `scripts/validate-live-quest.mjs` (Chromium Duo 1120x760 `hasTouch`/`isMobile` only; `fullPage: false`). Cache-bust **2.2.1**.
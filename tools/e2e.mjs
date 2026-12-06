// End-to-end check of the web app on the real data: starts its own server, drives headless Chrome, takes screenshots.
// Run from the project root after `./gradlew installDist`:  node tools/e2e.mjs
import { mkdir } from "node:fs/promises";
import { launch } from "./cdp.mjs";
import { startServer } from "./server.mjs";

const SHOTS = "build/shots";
await mkdir(SHOTS, { recursive: true });

let failures = 0, checks = 0;
const check = (ok, what, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? "  (" + detail + ")" : ""}`);
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
const server = await startServer(7980);
const BASE = server.base;
const b = await launch();
try {
  check(server.up, "server starts", server.log.trim().split("\n")[0]);
  const state = async () => JSON.parse(await b.evaluate("window.setpiece ? setpiece.state() : '{}'"));
  const until = async (pred, ms = 20000) => {
    const t0 = Date.now();
    let s = {};
    while (Date.now() - t0 < ms) { s = await state(); if (pred(s)) return s; await sleep(100); }
    return s;
  };

  // 1. With no team in the address, the page opens on Cloud9 by itself.
  const t0 = Date.now();
  await b.open(BASE);
  let s = await until(s => s.team === "79" && s.rounds > 0 && !s.loading);
  check(s.team === "79" && s.rounds > 0, "opens on Cloud9 with nothing typed", `${s.title}, ${s.rounds} rounds, ${Date.now() - t0} ms`);
  check(s.setups > 0 && s.report > 0, "Cloud9 view has setups and a report", `${s.setups} setups, ${s.report} findings`);
  const hash = await b.evaluate("location.hash");
  check(hash.includes("team=79") && hash.includes("map="), "address records the view", hash);
  await sleep(300);
  await b.shot(`${SHOTS}/e2e_01_open.png`);

  // 2. Hovering repaints only the markers: the outline sits on its own canvas underneath.
  const warm = await b.evaluate("setpiece.paintMs(40)");
  check(warm < 16, "a repaint fits in one frame", `${warm.toFixed(1)} ms per repaint (headless, no GPU)`);

  // 3. Side, phase and map buttons.
  const clickAndWait = async (selector, pred, what) => {
    await b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const t = Date.now();
    const st = await until(s => pred(s) && !s.busy);
    check(pred(st), what, `${st.title}, ${st.rounds} rounds, ${st.setups} setups, ${Date.now() - t} ms`);
    return st;
  };
  await clickAndWait('#sides [data-side="defense"]', s => s.side === "defense" && s.rounds > 0, "defense side");
  await clickAndWait('#phases [data-phase="Buy"]', s => s.phase === "Buy" && s.rounds > 0, "set-up phase");
  await clickAndWait('#phases [data-phase="All"]', s => s.phase === "All", "back to the whole round");
  const allGames = (await state()).games;
  s = await clickAndWait('#lasts [data-last="5"]', s => s.last === 5 && s.games === Math.min(5, allGames), "only the last 5 maps");
  await clickAndWait('#lasts [data-last="0"]', s => s.last === 0 && s.games === allGames, "all maps again");
  const before = (await state()).map;
  s = await clickAndWait("#maps button:not(.on)", s => s.map !== before && s.rounds > 0, "another map");
  await sleep(300);
  await b.shot(`${SHOTS}/e2e_02_other_map.png`);
  await clickAndWait('#sides [data-side="attack"]', s => s.side === "attack", "attack side again");

  // 4. The real mouse on setup marker 1 shows its tooltip and highlights it.
  const m = await b.evaluate("setpiece.marker(1)");
  await b.page("Input.dispatchMouseEvent", { type: "mouseMoved", x: m.x, y: m.y, pointerType: "mouse" });
  s = await until(s => s.tip !== "");
  check(s.tip.startsWith("1.") && s.highlight === 1, "mouse on marker 1 shows its tooltip", s.tip.slice(0, 60));
  await sleep(200);
  await b.shot(`${SHOTS}/e2e_03_hover.png`);
  await b.page("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5, pointerType: "mouse" });

  // 5. VALORANT context: lettered sites and callout names, from the reference data.
  const sc = JSON.parse(await b.evaluate("setpiece.scout()"));
  const letters = sc.sites.map(x => x.letter).join("");
  check(/^ABC?$/.test(letters) && sc.sites.every(x => x.label === x.letter + " Site"), "sites are named A, B (and C)", `${sc.mapName}: ${sc.sites.map(x => x.label).join(", ")}`);
  const named = sc.setups.filter(u => u.from).length;
  check(named === sc.setups.length && sc.report.some(f => / from [ABC]? ?\w+/.test(f.text)), "every setup is named by its callout", `${named}/${sc.setups.length}, e.g. ${sc.setups[0]?.player} ${sc.setups[0]?.ability} from ${sc.setups[0]?.from}`);
  check(sc.players.length >= 5 && sc.players.every(p => p.role && p.agents.length), "players carry agents, roles and stats", sc.players.map(p => `${p.player} ${p.role}`).join(", "));
  check(sc.buys.some(x => x.kind === "Pistol") && sc.wonBy.length > 0 && sc.comps.length > 0, "economy, round outcomes and compositions", sc.buys.map(x => `${x.kind} ${x.won}/${x.rounds}`).join(", "));

  // 6. Every tab shows its table; hovering a player shows only that player's markers.
  for (const [tab, sel] of [["utility", "#setups tbody tr[data-id]"], ["operator", "#ops tbody tr"], ["players", "#players tbody tr[data-p]"], ["rounds", "#buys tbody tr"]]) {
    await b.evaluate(`setpiece.showTab(${JSON.stringify(tab)})`);
    const rows = await b.evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].filter(r => r.offsetParent).length`);
    check(rows > 0, `${tab} tab shows its table`, `${rows} rows`);
    if (tab === "players") {
      const row = await b.evaluate(`(() => { const r = document.querySelector("#players tbody tr[data-p]").getBoundingClientRect(); return { x: r.left + 40, y: r.top + r.height / 2 }; })()`);
      await b.page("Input.dispatchMouseEvent", { type: "mouseMoved", x: row.x, y: row.y, pointerType: "mouse" });
      s = await until(s => typeof s.highlight === "string");
      check(s.highlight === sc.players[0].player, "hovering a player highlights them on the map", s.highlight);
      await b.shot(`${SHOTS}/e2e_06_player.png`);
      await b.page("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5, pointerType: "mouse" });
    }
    if (tab === "rounds") await b.shot(`${SHOTS}/e2e_07_rounds.png`);
  }
  await b.evaluate("setpiece.showTab('report')");

  // 7. Without the game art the page still works: its own outline instead of the minimap, names instead of icons.
  await b.evaluate(`(() => { const c = document.getElementById("art"); c.checked = false; c.dispatchEvent(new Event("change")); })()`);
  await sleep(300);
  const icons = await b.evaluate(`document.querySelectorAll("img.ag").length`);
  s = await state();
  check(!s.art && icons === 0, "with the art off, the outline and agent names stand in", `${icons} icons shown`);
  await b.shot(`${SHOTS}/e2e_08_no_art.png`);
  await b.evaluate(`(() => { const c = document.getElementById("art"); c.checked = true; c.dispatchEvent(new Event("change")); })()`);

  // 8. Switching to a team that has not been read yet shows the progress panel, then its view.
  const teams = await (await fetch(BASE + "api/teams")).json();
  const fresh = teams.filter(t => t.cached === 0 && t.series >= 2).sort((a, b) => a.series - b.series)[0]
    ?? teams.find(t => t.id !== "79");
  await b.evaluate(`(() => { const i = document.getElementById("team"); i.value = ${JSON.stringify(fresh.name)};
    i.dispatchEvent(new Event("change")); })()`);
  let sawProgress = false;
  const t1 = Date.now();
  while (Date.now() - t1 < 60000) {
    s = await state();
    if (s.progressShown) {
      if (!sawProgress) { sawProgress = true; await b.shot(`${SHOTS}/e2e_04_loading.png`); }
    }
    if (s.team === fresh.id && !s.loading && s.rounds > 0 && !s.progressShown) break;
    await sleep(100);
  }
  check(fresh.cached > 0 || sawProgress, "progress panel shows while a new team is read", `${fresh.name}, ${fresh.series} series`);
  check(s.team === fresh.id && s.rounds > 0, "new team's view appears", `${s.title}, ${s.rounds} rounds, ${Date.now() - t1} ms`);
  await sleep(300);
  await b.shot(`${SHOTS}/e2e_05_new_team.png`);

  check(b.errors.length === 0, "no errors in the page", b.errors.slice(0, 3).join(" | "));
} catch (e) {
  check(false, "test ran to the end", e.message);
} finally {
  await b.close();
  server.stop();
}
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);

// End-to-end check of the web app on the real data: starts its own server, drives headless Chrome, takes screenshots.
// Run from the project root after `./gradlew installDist`:  node tools/e2e.mjs
import { spawn, execSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { launch } from "./cdp.mjs";

const PORT = 7980;
const BASE = `http://127.0.0.1:${PORT}/`;
const SHOTS = "build/shots";
await mkdir(SHOTS, { recursive: true });

let failures = 0, checks = 0;
const check = (ok, what, detail = "") => {
  checks++;
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? "  (" + detail + ")" : ""}`);
};

// The server, as a judge would run it (installDist's launcher), on a port of its own.
const win = process.platform === "win32";
const server = spawn(win ? "cmd" : "sh", win ? ["/c", "build\\install\\setpiece\\bin\\setpiece.bat"] : ["build/install/setpiece/bin/setpiece"],
  { env: { ...process.env, SETPIECE_PORT: String(PORT), SETPIECE_NO_BROWSER: "1" }, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", d => { log += d; });
server.stderr.on("data", d => { log += d; });
const stopServer = () => {
  if (win) { try { execSync(`taskkill /pid ${server.pid} /T /F`, { stdio: "ignore" }); } catch { } }
  else server.kill();
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function up() {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE)).ok) return true; } catch { }
    await sleep(250);
  }
  return false;
}

const b = await launch();
try {
  check(await up(), "server starts", log.trim().split("\n")[0]);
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

  // 5. Switching to a team that has not been read yet shows the progress panel, then its view.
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
  stopServer();
}
console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);

// Records the demo footage: drives the real app in headless Chrome on the real data and saves the screencast frames,
// the mouse path and the caption marks for tools/make_video.py. Nothing is staged: every number on screen and in the
// captions comes from the running app.
//   node tools/record.mjs        (after ./gradlew installDist; output in build/video/)
import { mkdir, writeFile, rm } from "node:fs/promises";
import { launch } from "./cdp.mjs";
import { startServer } from "./server.mjs";

const OUT = "build/video";
await rm(`${OUT}/frames`, { recursive: true, force: true });
await mkdir(`${OUT}/frames`, { recursive: true });
// An empty cache (under build/, so it is never committed), so the second team is read from the data files on camera.
await rm("build/video-cache", { recursive: true, force: true });

const server = await startServer(7981, { SETPIECE_CACHE: "build/video-cache" });
if (!server.up) throw new Error("server did not start\n" + server.log);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const api = async p => (await fetch(server.base + p)).json();
// Cloud9 (the page's opening team) is read off camera: the server starts on it at launch.
while (!(await api("api/load?team=79")).ready) await sleep(250);

const b = await launch();
const now = () => Date.now() / 1000;
const frames = [], cursor = [], marks = [];
let n = 0;
b.on("Page.screencastFrame", async p => {
  const file = `${String(n++).padStart(5, "0")}.jpg`;
  const t = now();
  b.page("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
  await writeFile(`${OUT}/frames/${file}`, Buffer.from(p.data, "base64"));
  frames.push({ file, t });
});

const state = async () => JSON.parse(await b.evaluate("window.setpiece ? setpiece.state() : '{}'"));
const scout = async () => JSON.parse(await b.evaluate("setpiece.scout()"));
const until = async (pred, ms = 60000) => {
  const t0 = Date.now();
  let s;
  while (Date.now() - t0 < ms) { s = await state(); if (pred(s)) return s; await sleep(80); }
  throw new Error("timed out: " + JSON.stringify(s));
};
/** Centre of the element a JS expression returns, in CSS pixels. */
const at = async expr => b.evaluate(`(() => { const e = ${expr}; if (!e) return null;
  const a = e.closest("aside"); if (a) { const ar = a.getBoundingClientRect(), er = e.getBoundingClientRect();
  a.scrollTop += er.top + er.height / 2 - (ar.top + ar.height / 2); }   // centre it in its side panel
  const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const sel = s => `document.querySelector(${JSON.stringify(s)})`;
const chip = name => `[...document.querySelectorAll("#maps button")].find(b => b.textContent.startsWith(${JSON.stringify(name)}))`;

let mx = 960, my = 600;
async function move(p, ms = 650) {
  if (!p) throw new Error("nothing to move to");
  const x0 = mx, y0 = my, steps = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= steps; i++) {
    const k = i / steps, e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;   // ease in and out
    mx = x0 + (p.x - x0) * e; my = y0 + (p.y - y0) * e;
    cursor.push({ t: now(), x: mx, y: my });
    await b.page("Input.dispatchMouseEvent", { type: "mouseMoved", x: mx, y: my, pointerType: "mouse" });
    await sleep(14);
  }
}
async function click(p, ms) {
  await move(p, ms);
  await sleep(120);
  cursor.push({ t: now(), x: mx, y: my, click: true });
  for (const type of ["mousePressed", "mouseReleased"])
    await b.page("Input.dispatchMouseEvent", { type, x: mx, y: my, button: "left", clickCount: 1, pointerType: "mouse" });
}
const caption = (text, extra = {}) => { marks.push({ t: now(), caption: text, ...extra }); console.log(`[${marks.length}] ${text}`); };

try {
  await b.browser("Browser.grantPermissions", { origin: server.base.replace(/\/$/, ""), permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  await b.open(server.base);
  await until(s => s.team === "79" && s.rounds > 0);
  await sleep(800);
  await b.page("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  await sleep(300);
  const t0 = now();

  // --- Cloud9, the default opponent
  let sc = await scout();
  caption(`Setpiece opens on an opponent's most-played map, on the official minimap with its callouts: here Cloud9 on ` +
    `${sc.mapName}, ${sc.games.length} maps and ${sc.rounds} attack rounds from the GRID match data.`);
  await move({ x: 815, y: 560 }, 1200);
  await sleep(4200);

  caption("The report says it in VALORANT's terms: sites, callouts, agents and ability keys, with the sample size in every line.");
  await move(await at(sel("#report li.setup")), 900);
  await sleep(4600);

  caption("Repeated utility: every ability they cast, grouped by player, spot and aim. A setup counts if it repeats in 2+ rounds.");
  await click(await at(sel('#tabs [data-tab="utility"]')), 800);
  await move(await at(sel("#setups tbody tr[data-id]")), 700);
  await sleep(1500);
  await move(await at(`document.querySelectorAll("#setups tbody tr[data-id]")[1]`), 400);
  await sleep(1400);
  await move(await at(`document.querySelectorAll("#setups tbody tr[data-id]")[2]`), 400);
  await sleep(1400);

  caption("Hover a marker for who, which ability, from and toward which callout, and how often.");
  await move(await b.evaluate("setpiece.marker(1)"), 1000);
  await sleep(4000);

  const site = [...sc.sites].sort((a, z) => z.plants - a.plants)[0];
  caption(`Sites: they plant ${site.label} in ${site.share}% of their plants and win ${site.wonAfter} of ${site.plants}. ` +
    `After planting, they hold from ${site.holds.slice(0, 2).map(h => h.name).join(" and ")}.`);
  await move(await b.evaluate(`setpiece.marker(${site.id}, "site")`), 1000);
  await sleep(4600);

  caption("Players: agents and role, K/D, damage per round, headshot share, KAST and opening duels. Hover one to see only their utility.");
  await click(await at(sel('#tabs [data-tab="players"]')), 900);
  await move(await at(sel("#players tbody tr[data-p]")), 700);
  await sleep(2200);
  await move(await at(`document.querySelectorAll("#players tbody tr[data-p]")[1]`), 400);
  await sleep(2200);

  caption("Rounds: pistols, win rate by buy type, how rounds are won and lost, the guns they buy and their compositions.");
  await click(await at(sel('#tabs [data-tab="rounds"]')), 900);
  await move(await at(sel("#buys tbody tr")), 700);
  await sleep(2200);
  await move(await at(sel("#comps li")), 900);
  await sleep(2400);

  caption("Filter by phase. The buy phase shows their default set-up…");
  await click(await at(sel('#tabs [data-tab="report"]')), 700);
  await click(await at(sel('#phases [data-phase="Buy"]')), 900);
  await until(s => s.phase === "Buy" && !s.busy);
  await move({ x: 815, y: 520 }, 900);
  await sleep(2300);
  caption("…and after the plant: where they stand to hold the spike (green).");
  await click(await at(sel('#phases [data-phase="PostPlant"]')), 800);
  await until(s => s.phase === "PostPlant" && !s.busy);
  await move({ x: 815, y: 520 }, 900);
  await sleep(3000);

  caption("The same for defense, for every map they have played, and for only their most recent maps.");
  await click(await at(sel('#phases [data-phase="All"]')), 800);
  await until(s => s.phase === "All" && !s.busy);
  await click(await at(sel('#sides [data-side="defense"]')), 700);
  await until(s => s.side === "defense" && !s.busy);
  await sleep(1200);
  await click(await at(sel('#lasts [data-last="5"]')), 700);
  await until(s => s.last === 5 && !s.busy);
  await sleep(1500);
  await click(await at(sel('#lasts [data-last="0"]')), 600);
  await until(s => s.last === 0 && !s.busy);
  await click(await at(sel('#maps [data-map="haven"]')), 800);
  await until(s => s.map === "haven" && !s.busy);
  await move({ x: 815, y: 520 }, 900);
  await sleep(2000);

  // --- a second team, read from the data files on camera
  const team = "Team Liquid Visa";
  caption(`Type any team in the data. The first time a team is opened, Setpiece reads its matches from the compressed files.`);
  await click(await at(sel("#team")), 1000);
  await sleep(300);
  for (const ch of team) { await b.page("Input.insertText", { text: ch }); await sleep(55); }
  await sleep(400);
  await b.page("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await b.page("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await move({ x: 815, y: 620 }, 900);
  await until(s => s.progressShown);
  await sleep(2500);
  marks.push({ t: now(), speed: 6 });   // the rest of the reading plays faster in the video, with a label saying so
  await until(s => s.title.startsWith(team) && s.rounds > 0 && !s.loading && !s.progressShown);
  marks.push({ t: now() - 0.6, speed: 1 });
  await sleep(1500);

  await click(await at(sel('#maps [data-map="split"]')), 900);
  await until(s => s.map === "split" && !s.busy);
  await click(await at(sel('#sides [data-side="defense"]')), 700);
  await until(s => s.side === "defense" && !s.busy);
  await click(await at(sel('#tabs [data-tab="operator"]')), 800);
  sc = await scout();
  const o = sc.operator[0], sp = sc.opSpots[0];
  caption(`${team} on Split defense. ${o.player} has the Operator in ${o.rounds} of ${o.ofRounds} rounds, with ${o.kills} ` +
    `kills; ${Math.round(100 * o.killTimes.filter(t => t < 20000).length / o.killTimes.length)}% of them in the first 20 s.`);
  await move(await at(sel("#ops tbody tr[data-p]")), 900);
  await sleep(4400);

  caption(`Each line runs from the Operator to its victim. Spot O1 is ${sp.at}, mostly onto ${sp.victimsAt}. ` +
    `Red crosses: where ${o.player} died holding it, ${o.diedHolding} times.`);
  await move(await b.evaluate(`setpiece.marker(${sp.id}, "spot")`), 1000);
  await sleep(4800);

  caption("Turn layers off to read one thing at a time.");
  await click(await at(`${sel('[data-layer="utility"]')}.parentElement`), 900);
  await sleep(900);
  await click(await at(`${sel('[data-layer="plants"]')}.parentElement`), 500);
  await move({ x: 815, y: 520 }, 900);
  await sleep(2200);
  await click(await at(`${sel('[data-layer="utility"]')}.parentElement`), 700);
  await click(await at(`${sel('[data-layer="plants"]')}.parentElement`), 400);
  await click(await at(sel('#tabs [data-tab="report"]')), 700);

  caption("Copy the whole report as text, for the team's prep doc or chat.");
  await click(await at(sel("#copy")), 900);
  await sleep(600);
  const copied = await b.evaluate("navigator.clipboard.readText().catch(() => setpiece.reportText())");
  marks.push({ t: now(), caption: "Copy the whole report as text, for the team's prep doc or chat.", overlay: copied });
  await sleep(6500);
  marks.push({ t: now(), caption: "" });
  await sleep(800);

  await b.page("Page.stopScreencast");
  await sleep(500);
  const end = now();
  await writeFile(`${OUT}/record.json`, JSON.stringify({ t0, end, frames, cursor, marks }, null, 1));
  console.log(`${frames.length} frames over ${(end - t0).toFixed(1)} s, ${cursor.length} cursor points, ${marks.length} marks`);
  if (b.errors.length) console.log("page errors:", b.errors);
} finally {
  await b.close();
  server.stop();
}

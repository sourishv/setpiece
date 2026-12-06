"use strict";
// Setpiece front end: plain JavaScript, no build step. Match data comes from the local server (127.0.0.1); the
// minimap and agent icons load from valorant-api.com, and the page falls back to its own drawn outline without them.

const PLAYER_COLOURS = ["#5ec8f2", "#ff9a5e", "#b6e35e", "#e07bff", "#ffd75e", "#5ee6c8", "#ff6fa3", "#9aa8ff"];
const S = {
  teams: [], team: null, map: null, side: "attack", phase: "All", last: 0, tab: "report",
  layers: { utility: true, operator: true, plants: true, callouts: true },
  art: localStorage.getItem("setpiece.art") !== "off",
  scout: null, hl: null, colours: {}, loading: false, ticket: 0, pick: 0,
};
const $ = id => document.getElementById(id);
const canvas = $("map"), ctx = canvas.getContext("2d");

// ------------------------------------------------------------------ data
async function api(path) {
  const r = await fetch(path);
  const body = await r.json();
  if (!r.ok) throw Object.assign(new Error(body.error || r.statusText), { status: r.status });
  return body;
}

async function init() {
  S.teams = await api("/api/teams");
  const dl = $("teams");
  for (const t of S.teams) {
    const o = document.createElement("option");
    o.value = t.name;
    o.label = `${t.series} series · ${shortEvents(t.events)}`;
    dl.appendChild(o);
  }
  $("team").addEventListener("change", () => pickTeam($("team").value));
  $("team").addEventListener("keydown", e => { if (e.key === "Enter") pickTeam($("team").value); });
  for (const b of document.querySelectorAll("#sides button")) b.onclick = () => { S.side = b.dataset.side; refresh(); };
  for (const b of document.querySelectorAll("#phases button")) b.onclick = () => { S.phase = b.dataset.phase; refresh(); };
  for (const b of document.querySelectorAll("#lasts button")) b.onclick = () => { S.last = +b.dataset.last; refresh(); };
  for (const c of document.querySelectorAll("[data-layer]")) c.onchange = () => { S.layers[c.dataset.layer] = c.checked; draw(); };
  $("art").checked = S.art;
  $("art").onchange = () => {
    S.art = $("art").checked;
    localStorage.setItem("setpiece.art", S.art ? "on" : "off");
    if (S.scout) render();
  };
  for (const b of document.querySelectorAll("#tabs button")) b.onclick = () => showTab(b.dataset.tab);
  $("copy").onclick = copyReport;
  canvas.addEventListener("mousemove", hover);
  canvas.addEventListener("mouseleave", () => { $("tip").hidden = true; if (S.hl?.hover) { S.hl = null; draw(); } });
  window.addEventListener("resize", draw);
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("side")) S.side = h.get("side");
  if (h.get("phase")) S.phase = h.get("phase");
  if (h.get("last")) S.last = +h.get("last") || 0;
  if (h.get("tab")) showTab(h.get("tab"));
  S.map = h.get("map");
  $("team").addEventListener("focus", () => $("team").select());
  // Quick picks: the teams with the most matches in the data, Cloud9 first.
  const top = [...S.teams].sort((a, b) => (b.id === DEFAULT_TEAM) - (a.id === DEFAULT_TEAM) || b.series - a.series).slice(0, 12);
  $("quickteams").innerHTML = "";
  for (const t of top) {
    const b = document.createElement("button");
    b.innerHTML = `${esc(t.name)}<small>${t.series}</small>`;
    b.onclick = () => { $("team").value = t.name; pickTeam(t.name); };
    $("quickteams").appendChild(b);
  }
  syncButtons();
  // Open the team in the address, or Cloud9 (the server has already started reading it).
  const t = S.teams.find(x => x.id === (h.get("team") || DEFAULT_TEAM));
  if (t) { $("team").value = t.name; await pickTeam(t.name, S.map); }
  else $("quick").hidden = false;
}

const DEFAULT_TEAM = "79";

function shortEvents(ev) {
  const names = ev.split("; ").map(e => e.replace(/ - .*/, ""));
  return [...new Set(names)].join(", ");
}

function showTab(tab) {
  if (!document.querySelector(`[data-pane="${tab}"]`)) return;
  S.tab = tab;
  for (const b of document.querySelectorAll("#tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
  for (const p of document.querySelectorAll("[data-pane]")) p.hidden = p.dataset.pane !== tab;
  if (S.team && S.scout) saveHash();
}

async function pickTeam(name, map = null) {
  const t = S.teams.find(x => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (!t) { $("status").textContent = name ? "No team with that name" : ""; return; }
  S.team = t; S.map = map; S.loading = true; S.hl = null;
  const pick = ++S.pick;   // team picks have their own counter; S.ticket orders scouting requests
  $("quick").hidden = true;
  let shown = false;
  while (true) {
    const p = await api("/api/load?team=" + encodeURIComponent(t.id));
    if (pick !== S.pick) return;   // another team was picked meanwhile
    if (p.error) { $("status").textContent = "Error: " + p.error; S.loading = false; return; }
    $("status").textContent = p.ready ? `${p.total} series · ${shortEvents(t.events)}` : `Reading ${p.done} / ${p.total} series…`;
    if (p.ready) break;
    if (!shown) {   // only show the progress panel when the team actually needs reading
      shown = true;
      S.scout = null; draw();
      $("title").textContent = t.name;
      $("sub").textContent = ""; $("stats").innerHTML = "";
      $("empty").hidden = false; $("progress").hidden = false;
      document.querySelector("main").classList.add("reading");
    }
    $("ptext").innerHTML = `Reading <b>${esc(t.name)}</b>'s matches from your data clone · ${p.done} of ${p.total} series`;
    $("pbar").style.width = pct(p.done, p.total) + "%";
    await new Promise(r => setTimeout(r, 200));
  }
  S.loading = false;
  await refresh();
  if (pick !== S.pick) return;   // a newer pick owns the screen now
  $("empty").hidden = true; $("progress").hidden = true;
  document.querySelector("main").classList.remove("reading");
}

async function refresh() {
  syncButtons();
  if (!S.team || S.loading) return;
  const q = new URLSearchParams({ team: S.team.id, side: S.side, phase: S.phase, last: S.last });
  if (S.map) q.set("map", S.map);
  const ticket = ++S.ticket;
  $("stack").classList.add("busy");
  let scout;
  try { scout = await api("/api/scout?" + q); }
  finally { if (ticket === S.ticket) $("stack").classList.remove("busy"); }
  if (ticket !== S.ticket) return;   // a newer click is already on its way
  S.scout = scout;
  S.map = S.scout.map;
  S.hl = null;
  saveHash();
  S.colours = {};
  [...S.scout.setups.map(s => s.player), ...S.scout.operator.map(o => o.player), ...S.scout.players.map(p => p.player)].forEach(p => {
    if (!(p in S.colours)) S.colours[p] = PLAYER_COLOURS[Object.keys(S.colours).length % PLAYER_COLOURS.length];
  });
  render();
}

function saveHash() {
  history.replaceState(null, "", "#" + new URLSearchParams({ team: S.team.id, map: S.map, side: S.side, phase: S.phase, last: S.last, tab: S.tab }));
}

function syncButtons() {
  for (const b of document.querySelectorAll("#sides button")) b.classList.toggle("on", b.dataset.side === S.side);
  for (const b of document.querySelectorAll("#phases button")) b.classList.toggle("on", b.dataset.phase === S.phase);
  for (const b of document.querySelectorAll("#lasts button")) b.classList.toggle("on", +b.dataset.last === S.last);
}

// ------------------------------------------------------------------ panels
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const count = (n, noun) => n === 1 ? `1 ${noun}` : `${n} ${noun}s`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const when = t => t < 1500 ? "set-up" : `${Math.round(t / 1000)} s`;
const kd = (k, d) => (d ? k / d : k).toFixed(2);

/** An agent's icon (or, with art off or no icon, its name). */
function agentIcon(name, small = false) {
  const url = S.scout?.icons[name];
  if (!S.art || !url) return `<span class="dim">${esc(name)}</span> `;
  return `<img class="ag${small ? " sm" : ""}" src="${esc(url)}" alt="${esc(name)}" title="${esc(name)}" loading="lazy" onerror="this.replaceWith(document.createTextNode('${esc(name)} '))">`;
}
const keyCap = u => u.key ? `<span class="key${u.ult ? " ult" : ""}">${u.key}</span>` : "";
const place = (from, toward) => from ? esc(from) + (toward ? ` <span class="dim">→ ${esc(toward)}</span>` : "") : "";

function render() {
  const s = S.scout;
  const side = cap(s.side);
  $("title").textContent = `${s.teamName} · ${s.mapName} · ${side}`;
  $("sub").textContent = `${S.last ? "last " : ""}${count(s.games.length, "map")}, ${s.rounds} ${s.side} rounds` + (s.patches ? ` · ${s.patches}` : "") +
    ` · ${document.querySelector("#phases .on")?.textContent ?? ""}`;
  const full = s.buys.find(b => b.kind === "Full buy");
  const stat = (v, label, title = "") => `<div class="stat" title="${esc(title)}"><b>${v}</b><span>${label}</span></div>`;
  $("stats").innerHTML = s.rounds ? [
    stat(`${s.roundsWon}–${s.rounds - s.roundsWon}`, "Rounds", `${pct(s.roundsWon, s.rounds)}% of ${s.side} rounds won`),
    stat(`${s.pistolWon}/${s.pistols}`, "Pistols", "Pistol rounds won"),
    stat(pct(s.openingWon, s.rounds) + "%", "First kill", "Rounds where they got the first kill"),
    stat(pct(s.traded, s.deaths) + "%", "Traded", "Their deaths traded within 5 s"),
    full ? stat(pct(full.won, full.rounds) + "%", "Full buys won", `${full.won} of ${full.rounds} full-buy rounds`) : "",
  ].join("") : "";

  const maps = $("maps");
  maps.innerHTML = "";
  for (const m of s.maps) {
    const b = document.createElement("button");
    b.innerHTML = `${esc(m.name)}<small>${m.games}</small>`;
    b.dataset.map = m.map;
    b.classList.toggle("on", m.map === s.map);
    b.onclick = () => { S.map = m.map; refresh(); };
    maps.appendChild(b);
  }
  $("nmatches").textContent = `(${s.games.length})`;
  $("matches").innerHTML = s.games.slice().reverse().map(g =>
    `<li><span class="opp">vs ${esc(g.opponent)}</span><span class="${g.won ? "w" : "l"}">${g.won ? "W" : "L"} ${g.score}</span>` +
    `<span class="ev">${g.date}${g.patch ? " · patch " + g.patch : ""} · ${esc(g.event)}</span>` +
    `<span class="icons">${g.comp.map(a => agentIcon(a, true)).join("")}</span></li>`).join("");

  // Report
  $("report").innerHTML = s.report.map((f, i) => `<li class="${f.kind}" data-i="${i}">${esc(f.text)}</li>`).join("");
  for (const li of document.querySelectorAll("#report li")) {
    const f = s.report[+li.dataset.i];
    if (f.ref == null) continue;
    const kind = f.kind === "operator" ? "spot" : "setup";
    li.onmouseenter = () => { S.hl = { kind, id: f.ref }; draw(); };
    li.onmouseleave = () => { S.hl = null; draw(); };
  }
  $("copy").disabled = false;

  // Utility
  $("setups").tBodies[0].innerHTML = s.setups.map(u =>
    `<tr data-id="${u.id}"><td><span class="num" style="background:${S.colours[u.player]}">${u.id}</span></td>` +
    `<td class="nw">${agentIcon(u.agent)}${esc(u.player)}</td><td class="nw">${keyCap(u)}${esc(u.ability)}</td><td class="sub2">${place(u.from, u.toward)}</td>` +
    `<td class="nw">${u.rounds}/${u.ofRounds} <span class="dim">${pct(u.rounds, u.ofRounds)}%</span></td><td class="nw">${when(u.medianT)}</td></tr>`).join("")
    || `<tr><td colspan="6" class="dim">Nothing repeats in this phase.</td></tr>`;
  hoverRows($("setups"), tr => ({ kind: "setup", id: +tr.dataset.id }), "id");

  // Operator
  $("ops").tBodies[0].innerHTML = s.operator.map(o =>
    `<tr data-p="${esc(o.player)}"><td>${agentIcon(o.agent)}${esc(o.player)}</td>` +
    `<td>${o.rounds}/${o.ofRounds} <span class="dim">${pct(o.rounds, o.ofRounds)}%</span></td><td>${o.kills}</td>` +
    `<td>${o.openingKills}</td><td title="${o.lostAt ? "Most often at " + esc(o.lostAt.name) : ""}">${o.diedHolding}</td></tr>`).join("")
    || `<tr><td colspan="5" class="dim">No Operator on this side.</td></tr>`;
  hoverRows($("ops"), tr => ({ kind: "op", player: tr.dataset.p }), "p");
  $("spots").tBodies[0].innerHTML = s.opSpots.map(sp =>
    `<tr data-id="${sp.id}"><td><span class="num" style="background:var(--op)">O${sp.id}</span></td><td>${esc(sp.at ?? "")}</td>` +
    `<td>${sp.kills}</td><td>${sp.openingKills}</td><td>${sp.early}</td><td class="sub2">${esc(sp.victimsAt ?? "")}</td></tr>`).join("")
    || `<tr><td colspan="6" class="dim">No spot with two or more Operator kills.</td></tr>`;
  hoverRows($("spots"), tr => ({ kind: "spot", id: +tr.dataset.id }), "id");

  // Players
  $("players").tBodies[0].innerHTML = s.players.map(p =>
    `<tr data-p="${esc(p.player)}"><td><span class="num" style="background:${S.colours[p.player]}">&nbsp;</span> ` +
    `${p.agents.map(a => agentIcon(a.name, true)).join("")}<b>${esc(p.player)}</b>` +
    `<div class="sub2"><span class="role ${esc(p.role)}">${esc(p.role)}</span> · ${p.rounds} rounds · ${p.kills}/${p.deaths}/${p.assists}` +
    (p.guns.length ? ` · ${p.guns.map(g => `${esc(g.name)} ${g.pct}%`).join(", ")}` : "") + `</div></td>` +
    `<td>${kd(p.kills, p.deaths)}</td><td>${p.adr}</td><td>${p.hs}%</td><td>${p.kast}%</td><td>${p.firstKills}–${p.firstDeaths}</td></tr>`).join("")
    || `<tr><td colspan="6" class="dim">No rounds on this side.</td></tr>`;
  hoverRows($("players"), tr => ({ kind: "player", player: tr.dataset.p }), "p");

  // Rounds
  const bar = (n, of, cls = "") => `<div class="bar2 ${cls}"><i style="width:${pct(n, of)}%"></i></div>`;
  $("buys").tBodies[0].innerHTML = s.buys.map(b =>
    `<tr><td>${esc(b.kind)}</td><td class="r">${b.won}/${b.rounds}</td><td style="width:45%">${bar(b.won, b.rounds)}</td><td class="r">${pct(b.won, b.rounds)}%</td></tr>`).join("")
    || `<tr><td class="dim">No rounds.</td></tr>`;
  // Each share carries its own percentage (of the rounds won, the rounds lost or the guns bought).
  const row = (x, cls) => `<div class="row ${cls}"><span>${esc(x.name)}</span>${bar(x.pct, 100)}<span class="dim">${x.n} · ${x.pct}%</span></div>`;
  $("outcomes").innerHTML =
    (s.wonBy.length ? `<div class="dim">Won ${s.roundsWon}</div>` + s.wonBy.map(x => row(x, "")).join("") : "") +
    (s.lostBy.length ? `<div class="dim" style="margin-top:6px">Lost ${s.rounds - s.roundsWon}</div>` + s.lostBy.map(x => row(x, "lost")).join("") : "");
  const attack = s.side === "attack";
  $("sitehead").textContent = attack ? "Sites they plant" : "Retakes (opponents' plants)";
  $("sites").tBodies[0].innerHTML = s.sites.map(x => attack
    ? `<tr><td><b>${esc(x.label)}</b><div class="sub2">${x.holds.map(h => `${esc(h.name)} ${h.pct}%`).join(", ")}</div></td>` +
      `<td class="r">${x.plants} plants</td><td class="r">${x.share}%</td><td class="r">won ${x.wonAfter} <span class="dim">${pct(x.wonAfter, x.plants)}%</span></td></tr>`
    : `<tr><td><b>${esc(x.label)}</b></td><td class="r">${x.faced} plants</td><td class="r">retook ${x.retaken}</td><td class="r">${pct(x.retaken, x.faced)}%</td></tr>`).join("");
  $("rifles").innerHTML = s.rifles.map(x => row(x, "gun")).join("") || `<span class="dim">No rifle buys.</span>`;
  $("comps").innerHTML = s.comps.map(c =>
    `<li><span>${c.agents.map(a => agentIcon(a)).join("")}${S.art ? `<div class="names">${c.agents.map(esc).join(", ")}</div>` : ""}</span>` +
    `<span>${count(c.games, "map")} · <b>${c.won}–${c.games - c.won}</b></span></li>`).join("");
  draw();
}

/** Highlights on the map whatever a table row stands for, while the mouse is on the row. */
function hoverRows(table, hl, key) {
  for (const tr of table.tBodies[0].rows) {
    if (!tr.dataset[key]) continue;
    tr.onmouseenter = () => { S.hl = hl(tr); draw(); };
    tr.onmouseleave = () => { S.hl = null; draw(); };
  }
}

// ------------------------------------------------------------------ map
let view = null;   // world -> canvas transform
let painting = false;
const bg = { canvas: $("bgmap"), key: "" };   // minimap, outline and callouts on the canvas underneath: drawn once per map and size
const images = {};   // minimap url -> { img, ok }

/** Asks for a repaint on the next animation frame; any number of calls in one frame paint once. */
function draw() {
  if (painting) return;
  painting = true;
  requestAnimationFrame(() => { painting = false; paint(); });
}

/** The minimap for this map, loading it the first time (the background is redrawn when it arrives). */
function minimap(url) {
  if (!url) return null;
  let m = images[url];
  if (!m) {
    m = images[url] = { img: new Image(), ok: null };
    m.img.onload = () => { m.ok = true; bg.key = ""; draw(); };
    m.img.onerror = () => { m.ok = false; bg.key = ""; draw(); };
    m.img.src = url;
  }
  return m;
}

function frame() {
  const dpr = window.devicePixelRatio || 1;
  // A square as large as the space allows; both canvases fill it, so mouse positions and drawing agree.
  const r = $("mapwrap").getBoundingClientRect();
  const size = Math.floor(Math.max(200, Math.min(r.width, r.height)));
  const stack = $("stack");
  if (stack.style.width !== size + "px") { stack.style.width = size + "px"; stack.style.height = size + "px"; }
  const px = Math.round(size * dpr);
  if (canvas.width !== px || canvas.height !== px) { canvas.width = px; canvas.height = px; }   // resizing clears and reallocates
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const s = S.scout, f = s.frame;
  // The minimap image spans 0–1 in both directions: world (x, y) sits at u = y·xMul + xAdd, v = x·yMul + yAdd.
  const uv = (x, y) => [y * f.xMul + f.xAdd, x * f.yMul + f.yAdd];
  // Zoom to the part of the image the map uses: every place a player was recorded at (the occupied outline cells)
  // and every callout, plus a margin. Found once per view.
  if (!s.zoom) {
    const pts = s.callouts.map(p => uv(p.x, p.y));
    const [minX, minY] = s.bounds;
    s.outline.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (row[i] === "#") pts.push(uv(minX + (i + 0.5) * s.cell, minY + (j + 0.5) * s.cell));
    });
    let u0 = 1, v0 = 1, u1 = 0, v1 = 0;
    for (const [u, w] of pts) { u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, w); v1 = Math.max(v1, w); }
    if (u0 > u1) { u0 = 0; v0 = 0; u1 = 1; v1 = 1; }
    const side = Math.max(u1 - u0, v1 - v0) + 0.07;
    s.zoom = { u: (u0 + u1) / 2 - side / 2, v: (v0 + v1) / 2 - side / 2, side };
  }
  const z = s.zoom, scale = size / z.side;
  view = {
    size, dpr, k: scale * Math.abs(f.xMul),   // canvas pixels per world unit
    pt: (x, y) => { const [u, w] = uv(x, y); return [(u - z.u) * scale, (w - z.v) * scale]; },
    image: [-z.u * scale, -z.v * scale, scale],   // where the whole minimap image goes
  };
}

function paint() {
  if (!S.scout) {
    for (const c of [canvas, bg.canvas]) { const g = c.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); }
    bg.key = "";
    return;
  }
  frame();
  const s = S.scout, v = view;
  ctx.clearRect(0, 0, v.size, v.size);
  drawBackground(s, v);
  const hl = S.hl;

  if (S.layers.plants) {
    for (const site of s.sites) {
      ctx.globalAlpha = hl ? 0.3 : 1;
      const [x, y] = v.pt(site.x, site.y), r = Math.max(18, 650 * v.k);
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7);
      ctx.fillStyle = "rgba(183,156,255,0.12)"; ctx.fill();
      ctx.strokeStyle = "rgba(183,156,255,0.85)"; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
      const text = site.label + (s.side === "attack" ? (site.plants ? ` · ${site.share}% of plants` : "") : (site.faced ? ` · retook ${pct(site.retaken, site.faced)}%` : ""));
      pill(x, y - r - 11, text, "#cdbcff");
    }
    ctx.globalAlpha = hl ? 0.2 : 0.75;
    ctx.fillStyle = "#4fe0b0";
    dots(s.postPlant, 2.6);
    ctx.globalAlpha = 1;
  }

  if (S.layers.operator) {
    for (const o of s.operator) {
      const on = hl?.kind === "op" ? hl.player === o.player : hl?.kind === "spot" ? true : hl?.kind === "player" ? hl.player === o.player : !hl;
      ctx.globalAlpha = on ? 1 : 0.12;
      ctx.strokeStyle = "rgba(255,194,75,0.5)"; ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const [kx, ky, vx, vy] of o.lines) { const a = v.pt(kx, ky), b = v.pt(vx, vy); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
      ctx.stroke();
      ctx.fillStyle = "#ffc24b";
      dots(o.lines, 3.2);
      for (const [x, y] of o.deaths) { const p = v.pt(x, y); cross(p[0], p[1], 5, "#ff5a6a"); }
    }
    for (const sp of s.opSpots) {
      const on = !hl || (hl.kind === "spot" && hl.id === sp.id) || hl.kind === "op";
      ctx.globalAlpha = on ? 1 : 0.2;
      const [x, y] = v.pt(sp.x, sp.y);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "#ffc24b"; ctx.fillRect(-9, -9, 18, 18);
      ctx.restore();
      label(x, y, "O" + sp.id, "#1a1205");
      if (hl?.kind === "spot" && hl.id === sp.id) ring(x, y, 20, "#ffc24b");
    }
    ctx.globalAlpha = 1;
  }

  if (S.layers.utility) {
    for (const u of s.setups) {
      const on = !hl || (hl.kind === "setup" && hl.id === u.id) || (hl.kind === "player" && hl.player === u.player);
      const c = S.colours[u.player];
      ctx.globalAlpha = on ? 0.35 : 0.05;
      ctx.fillStyle = c;
      dots(u.castsXY, 2);
      ctx.globalAlpha = on ? 1 : 0.12;
      const [x, y] = v.pt(u.x, u.y);
      if (u.ax != null) {
        const [ex, ey] = v.pt(u.x + u.ax * 1000, u.y + u.ay * 1000);
        arrow(x, y, ex, ey, c, 1.5 + 4 * u.rounds / Math.max(1, u.ofRounds));
      }
      ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.fillStyle = c; ctx.fill();
      ctx.strokeStyle = "rgba(7,16,24,0.8)"; ctx.lineWidth = 1.5; ctx.stroke();
      label(x, y, String(u.id), "#071018");
      if (hl?.kind === "setup" && hl.id === u.id) ring(x, y, 17, c);
    }
    ctx.globalAlpha = 1;
  }
}

/** The minimap (or the outline drawn from player positions) and the callout names, redrawn only when they change. */
function drawBackground(s, v) {
  const mm = S.art ? minimap(s.frame.minimap) : null;
  const useImage = mm?.ok === true;
  const key = `${v.size}|${v.dpr}|${s.map}|${useImage}|${S.layers.callouts}`;
  if (bg.key === key) return;
  bg.key = key;
  bg.canvas.width = canvas.width; bg.canvas.height = canvas.height;
  const b = bg.canvas.getContext("2d");
  b.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  if (useImage) {
    b.globalAlpha = 0.5;
    const [ix, iy, is] = v.image;
    b.drawImage(mm.img, ix, iy, is, is);
    b.globalAlpha = 1;
  } else {
    // Each occupied grid cell is a world rectangle; drawn blurred, then crisp, to read as floor.
    const cell = s.cell, [minX, minY] = s.bounds;
    const rect = (i, j) => {
      const a = v.pt(minX + i * cell, minY + j * cell), c = v.pt(minX + (i + 1) * cell, minY + (j + 1) * cell);
      return [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.abs(c[0] - a[0]), Math.abs(c[1] - a[1])];
    };
    const w = cell * v.k;
    b.save();
    b.filter = `blur(${Math.max(2, w * 0.9)}px)`;
    b.fillStyle = "#1c2840";
    s.outline.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (row[i] === "#") { const [x, y, rw, rh] = rect(i, j); b.fillRect(x - w * 0.6, y - w * 0.6, rw + w * 1.2, rh + w * 1.2); }
    });
    b.restore();
    b.fillStyle = "rgba(60,80,120,0.35)";
    s.outline.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) if (row[i] === "#") { const [x, y, rw, rh] = rect(i, j); b.fillRect(x, y, rw, rh); }
    });
  }
  if (S.layers.callouts) {
    b.font = "600 10.5px Segoe UI"; b.textAlign = "center"; b.textBaseline = "middle";
    for (const c of s.callouts) {
      const [x, y] = v.pt(c.x, c.y);
      b.lineWidth = 3; b.strokeStyle = "rgba(11,15,23,0.85)"; b.strokeText(c.n, x, y);
      b.fillStyle = c.n.endsWith(" Site") ? "rgba(205,188,255,0.95)" : "rgba(200,212,232,0.62)";
      b.fillText(c.n, x, y);
    }
  }
}

/** Fills a circle at each [x, y, ...] world point, as one path (one fill call instead of one per point). */
function dots(points, r) {
  const v = view;
  ctx.beginPath();
  for (const p of points) { const [x, y] = v.pt(p[0], p[1]); ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, 2 * Math.PI); }
  ctx.fill();
}

function label(x, y, text, colour) {
  ctx.fillStyle = colour; ctx.font = "700 11px Segoe UI"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5); ctx.textBaseline = "alphabetic";
}
/** Text on a dark rounded backing, readable over the minimap. */
function pill(x, y, text, colour) {
  ctx.font = "600 12px Segoe UI"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = "rgba(11,15,23,0.85)";
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 9, w, 18, 5); ctx.fill();
  ctx.fillStyle = colour; ctx.fillText(text, x, y + 0.5); ctx.textBaseline = "alphabetic";
}
function ring(x, y, r, c) {
  ctx.globalAlpha = 1; ctx.strokeStyle = c; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.stroke();
}
function cross(x, y, r, c) {
  ctx.strokeStyle = c; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y + r); ctx.moveTo(x + r, y - r); ctx.lineTo(x - r, y + r); ctx.stroke();
}
function arrow(x0, y0, x1, y1, c, w) {
  const a = Math.atan2(y1 - y0, x1 - x0), h = 7 + w;
  ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = w; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1 - Math.cos(a) * h * 0.6, y1 - Math.sin(a) * h * 0.6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - Math.cos(a - 0.45) * h, y1 - Math.sin(a - 0.45) * h);
  ctx.lineTo(x1 - Math.cos(a + 0.45) * h, y1 - Math.sin(a + 0.45) * h);
  ctx.closePath(); ctx.fill();
}

function hover(e) {
  if (!S.scout || !view) return;
  const r = canvas.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const s = S.scout, v = view;
  // Markers first (within 18 px); the big site circles only when no marker is under the mouse.
  let best = null, bd = 18;
  const near = (x, y, item) => { const [px, py] = v.pt(x, y), d = Math.hypot(px - mx, py - my); if (d < bd) { bd = d; best = item; } };
  if (S.layers.operator) s.opSpots.forEach(sp => near(sp.x, sp.y, { kind: "spot", id: sp.id, sp }));
  if (S.layers.utility) s.setups.forEach(u => near(u.x, u.y, { kind: "setup", id: u.id, u }));
  if (!best && S.layers.plants) { bd = Math.max(18, 650 * v.k); s.sites.forEach(si => near(si.x, si.y, { kind: "site", si })); }
  const tip = $("tip");
  if (!best) { tip.hidden = true; if (S.hl?.hover) { S.hl = null; draw(); } return; }
  let html = "";
  if (best.u) {
    const u = best.u;
    html = `<b>${u.id}. ${esc(u.player)}</b> · ${esc(u.agent)} <span class="role ${esc(u.role)}">${esc(u.role)}</span><br>` +
      `${keyCap(u)}${esc(u.ability)}${u.ult ? " <span class=\"dim\">(ultimate)</span>" : ""}<br>` +
      (u.from ? `from ${esc(u.from)}${u.toward ? `, aimed toward ${esc(u.toward)}` : ""}<br>` : "") +
      `${u.rounds} of ${u.ofRounds} rounds (${pct(u.rounds, u.ofRounds)}%), ${count(u.casts, "cast")}<br>` +
      `<span class="dim">usually ${when(u.medianT) === "set-up" ? "set before the round goes live" : "at " + when(u.medianT)}</span>`;
  } else if (best.sp) {
    const sp = best.sp;
    html = `<b>Operator spot O${sp.id}</b>${sp.at ? ` · ${esc(sp.at)}` : ""}<br>${count(sp.kills, "Operator kill")} from here, ${count(sp.openingKills, "opening kill")}<br>` +
      `${sp.early} of ${sp.kills} in the first 20 s` + (sp.victimsAt ? `<br><span class="dim">victims mostly at ${esc(sp.victimsAt)}</span>` : "");
  } else {
    const si = best.si;
    html = `<b>${esc(si.label)}</b><br>` + (s.side === "attack"
      ? `${si.plants} plants (${si.share}%), won ${si.wonAfter} of them (${pct(si.wonAfter, si.plants)}%)` +
        (si.holds.length ? `<br><span class="dim">after planting, they hold from ${si.holds.map(h => `${esc(h.name)} ${h.pct}%`).join(", ")}</span>` : "")
      : `opponents planted here ${count(si.faced, "time")}; retook ${si.retaken} (${pct(si.retaken, si.faced)}%)`);
  }
  tip.innerHTML = html;
  tip.hidden = false;
  const wrap = $("mapwrap").getBoundingClientRect();
  tip.style.left = Math.min(e.clientX - wrap.left + 14, wrap.width - 310) + "px";
  tip.style.top = (e.clientY - wrap.top + 14) + "px";
  if (best.kind !== "site" && !(S.hl?.kind === best.kind && S.hl.id === best.id)) {
    S.hl = { kind: best.kind, id: best.id, hover: true };
    draw();
  }
}

// ------------------------------------------------------------------ export
function reportText() {
  const s = S.scout;
  const lines = [`${s.teamName} · ${s.mapName} · ${cap(s.side)} · ${document.querySelector("#phases .on").textContent}`,
    `${s.games.length} maps, ${s.rounds} rounds${s.patches ? ", " + s.patches : ""} (Setpiece, from GRID match data)`, ""];
  s.report.forEach(f => lines.push("- " + f.text));
  if (s.setups.length) {
    lines.push("", "Repeated utility:");
    s.setups.forEach(u => lines.push(`  ${u.id}. ${u.player} (${u.agent}) ${u.ability}${u.key ? " [" + u.key + "]" : ""}` +
      `${u.from ? " from " + u.from : ""}${u.toward ? " toward " + u.toward : ""}: ${u.rounds}/${u.ofRounds} rounds, ${when(u.medianT)}`));
  }
  if (s.operator.length) {
    lines.push("", "Operator:");
    s.operator.forEach(o => lines.push(`  ${o.player} (${o.agent}): has it ${o.rounds}/${o.ofRounds}, ${o.kills} kills, ${o.openingKills} opening, lost it ${o.diedHolding}`));
    s.opSpots.forEach(sp => lines.push(`  O${sp.id}${sp.at ? " " + sp.at : ""}: ${sp.kills} kills, ${sp.openingKills} opening${sp.victimsAt ? ", victims mostly at " + sp.victimsAt : ""}`));
  }
  if (s.players.length) {
    lines.push("", "Players (K/D, ADR, HS%, KAST, FK-FD):");
    s.players.forEach(p => lines.push(`  ${p.player} (${p.agents.map(a => a.name).join("/")}): ${kd(p.kills, p.deaths)}, ${p.adr}, ${p.hs}%, ${p.kast}%, ${p.firstKills}-${p.firstDeaths}`));
  }
  if (s.buys.length) lines.push("", "Economy: " + s.buys.map(b => `${b.kind} ${b.won}/${b.rounds}`).join(", "));
  return lines.join("\n");
}
async function copyReport() {
  try { await navigator.clipboard.writeText(reportText()); $("copy").textContent = "Copied"; }
  catch { $("copy").textContent = "Copy failed"; }
  setTimeout(() => { $("copy").textContent = "Copy as text"; }, 1500);
}

// Test hook: a JSON snapshot for the automated browser test.
window.setpiece = {
  state: () => JSON.stringify({
    team: S.team?.id ?? null, map: S.map, side: S.side, phase: S.phase, last: S.last, games: S.scout?.games.length ?? 0, loading: S.loading, tab: S.tab, art: S.art,
    rounds: S.scout?.rounds ?? 0, setups: S.scout?.setups.length ?? 0, report: S.scout?.report.length ?? 0,
    maps: S.scout?.maps.length ?? 0, players: S.scout?.players.length ?? 0, title: $("title").textContent,
    progressShown: !$("progress").hidden, busy: $("stack").classList.contains("busy"),
    tip: $("tip").hidden ? "" : $("tip").textContent, highlight: S.hl?.id ?? S.hl?.player ?? null,
    minimap: S.scout ? (images[S.scout.frame.minimap]?.ok ?? null) : null,
  }),
  reportText: () => S.scout ? reportText() : "",
  /** The current scouting view, as the server sent it. */
  scout: () => JSON.stringify(S.scout),
  /** Where setup marker n (or Operator spot n, or site n) is on the page, in CSS pixels (for moving the real mouse onto it). */
  marker: (n, kind = "setup") => {
    const list = kind === "spot" ? S.scout.opSpots : kind === "site" ? S.scout.sites : S.scout.setups;
    const u = list.find(u => u.id === n), r = canvas.getBoundingClientRect(), [x, y] = view.pt(u.x, u.y);
    return { x: r.left + x, y: r.top + y };
  },
  showTab,
  /** Average milliseconds per repaint of the current view, over n repaints. */
  paintMs: (n = 50) => { const t0 = performance.now(); for (let i = 0; i < n; i++) { paint(); ctx.getImageData(0, 0, 1, 1); } return (performance.now() - t0) / n; },
};

init().catch(e => { $("status").textContent = "Error: " + e.message; });

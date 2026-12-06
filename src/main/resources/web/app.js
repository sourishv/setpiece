"use strict";
// Setpiece front end: plain JavaScript, no build step. All data comes from the local server (127.0.0.1).

const PLAYER_COLOURS = ["#5ec8f2", "#ff9a5e", "#b6e35e", "#e07bff", "#ffd75e", "#5ee6c8", "#ff6fa3", "#9aa8ff"];
const S = {
  teams: [], team: null, map: null, side: "attack", phase: "All",
  layers: { utility: true, operator: true, plants: true },
  scout: null, hl: null, colours: {}, loading: false,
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
  for (const c of document.querySelectorAll("[data-layer]")) c.onchange = () => { S.layers[c.dataset.layer] = c.checked; draw(); };
  $("copy").onclick = copyReport;
  canvas.addEventListener("mousemove", hover);
  canvas.addEventListener("mouseleave", () => { $("tip").hidden = true; if (S.hl?.hover) { S.hl = null; draw(); } });
  window.addEventListener("resize", draw);
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("side")) S.side = h.get("side");
  if (h.get("phase")) S.phase = h.get("phase");
  S.map = h.get("map");
  const t = h.get("team") && S.teams.find(x => x.id === h.get("team"));
  if (t) { $("team").value = t.name; await pickTeam(t.name, S.map); }
  syncButtons();
}

function shortEvents(ev) {
  const names = ev.split("; ").map(e => e.replace(/ - .*/, ""));
  return [...new Set(names)].join(", ");
}

async function pickTeam(name, map = null) {
  const t = S.teams.find(x => x.name.toLowerCase() === name.trim().toLowerCase());
  if (!t) { $("status").textContent = name ? "No team with that name" : ""; return; }
  S.team = t; S.map = map; S.loading = true; S.scout = null; S.hl = null;
  $("empty").hidden = true;
  draw();
  while (true) {
    const p = await api("/api/load?team=" + encodeURIComponent(t.id));
    if (p.error) { $("status").textContent = "Error: " + p.error; S.loading = false; return; }
    $("status").textContent = p.ready ? `${p.total} series loaded` : `Reading ${p.done} / ${p.total} series…`;
    if (p.ready) break;
    await new Promise(r => setTimeout(r, 250));
  }
  S.loading = false;
  await refresh();
}

async function refresh() {
  syncButtons();
  if (!S.team || S.loading) return;
  const q = new URLSearchParams({ team: S.team.id, side: S.side, phase: S.phase });
  if (S.map) q.set("map", S.map);
  S.scout = await api("/api/scout?" + q);
  S.map = S.scout.map;
  S.hl = null;
  history.replaceState(null, "", "#" + new URLSearchParams({ team: S.team.id, map: S.map, side: S.side, phase: S.phase }));
  S.colours = {};
  [...S.scout.setups.map(s => s.player), ...S.scout.operator.map(o => o.player)].forEach(p => {
    if (!(p in S.colours)) S.colours[p] = PLAYER_COLOURS[Object.keys(S.colours).length % PLAYER_COLOURS.length];
  });
  render();
}

function syncButtons() {
  for (const b of document.querySelectorAll("#sides button")) b.classList.toggle("on", b.dataset.side === S.side);
  for (const b of document.querySelectorAll("#phases button")) b.classList.toggle("on", b.dataset.phase === S.phase);
}

// ------------------------------------------------------------------ panels
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (a, b) => b ? Math.round(100 * a / b) : 0;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const when = t => t < 1500 ? "set-up" : `${Math.round(t / 1000)} s`;

function render() {
  const s = S.scout;
  $("title").textContent = `${s.teamName} · ${cap(s.map)} · ${cap(s.side)}`;
  $("record").innerHTML = s.rounds
    ? `<b>${s.roundsWon}–${s.rounds - s.roundsWon}</b> in ${s.rounds} rounds · first kill in <b>${pct(s.openingWon, s.rounds)}%</b>`
    : "No rounds on this side";
  const maps = $("maps");
  maps.innerHTML = "";
  for (const m of s.maps) {
    const b = document.createElement("button");
    b.innerHTML = `${cap(m.map)}<small>${m.games}</small>`;
    b.classList.toggle("on", m.map === s.map);
    b.onclick = () => { S.map = m.map; refresh(); };
    maps.appendChild(b);
  }
  $("nmatches").textContent = `(${s.games.length})`;
  $("matches").innerHTML = s.games.slice().reverse().map(g =>
    `<li><span class="opp">vs ${esc(g.opponent)}</span><span class="${g.won ? "w" : "l"}">${g.won ? "W" : "L"} ${g.score}</span>` +
    `<span class="ev">${g.date} · ${esc(g.event)}</span></li>`).join("");

  $("report").innerHTML = s.report.map((f, i) => `<li class="${f.kind}" data-i="${i}">${esc(f.text)}</li>`).join("");
  for (const li of document.querySelectorAll("#report li")) {
    const f = s.report[+li.dataset.i];
    if (f.ref == null) continue;
    const kind = f.kind === "operator" ? "spot" : "setup";
    li.onmouseenter = () => { S.hl = { kind, id: f.ref }; draw(); };
    li.onmouseleave = () => { S.hl = null; draw(); };
  }
  $("copy").disabled = false;

  $("setups").tBodies[0].innerHTML = s.setups.map(u =>
    `<tr data-id="${u.id}"><td><span class="num" style="background:${S.colours[u.player]}">${u.id}</span></td>` +
    `<td>${esc(u.player)} <span class="dim">${esc(u.agent)}</span></td><td>${esc(u.ability)}</td>` +
    `<td>${u.rounds}/${u.ofRounds} <span class="dim">${pct(u.rounds, u.ofRounds)}%</span></td><td>${when(u.medianT)}</td></tr>`).join("")
    || `<tr><td colspan="5" class="dim">Nothing repeats in this phase.</td></tr>`;
  for (const tr of $("setups").tBodies[0].rows) {
    if (!tr.dataset.id) continue;
    tr.onmouseenter = () => { S.hl = { kind: "setup", id: +tr.dataset.id }; draw(); };
    tr.onmouseleave = () => { S.hl = null; draw(); };
  }
  $("ops").tBodies[0].innerHTML = s.operator.map(o =>
    `<tr data-p="${esc(o.player)}"><td>${esc(o.player)} <span class="dim">${esc(o.agent)}</span></td>` +
    `<td>${o.rounds}/${o.ofRounds} <span class="dim">${pct(o.rounds, o.ofRounds)}%</span></td><td>${o.kills}</td>` +
    `<td>${o.openingKills}</td><td>${o.diedHolding}</td></tr>`).join("")
    || `<tr><td colspan="5" class="dim">No Operator on this side.</td></tr>`;
  for (const tr of $("ops").tBodies[0].rows) {
    if (!tr.dataset.p) continue;
    tr.onmouseenter = () => { S.hl = { kind: "op", player: tr.dataset.p }; draw(); };
    tr.onmouseleave = () => { S.hl = null; draw(); };
  }
  draw();
}

// ------------------------------------------------------------------ map
let view = null;   // world -> canvas transform

function frame() {
  const dpr = window.devicePixelRatio || 1;
  const r = canvas.getBoundingClientRect();
  const size = Math.max(200, Math.min(r.width, r.height));
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const s = S.scout;
  const [minX, minY] = s.bounds;
  const cell = s.cell;
  // Frame the part of the map players actually used.
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  s.outline.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] === "#") {
      x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j);
    }
  });
  if (x0 > x1) { x0 = 0; y0 = 0; x1 = 10; y1 = 10; }
  const wx0 = minX + x0 * cell, wx1 = minX + (x1 + 1) * cell, wy0 = minY + y0 * cell, wy1 = minY + (y1 + 1) * cell;
  const pad = 24;
  const k = Math.min((size - 2 * pad) / (wx1 - wx0), (size - 2 * pad) / (wy1 - wy0));
  const ox = (size - (wx1 - wx0) * k) / 2, oy = (size - (wy1 - wy0) * k) / 2;
  view = {
    size, k,
    x: wx => ox + (wx - wx0) * k,
    y: wy => size - (oy + (wy - wy0) * k),   // y up
  };
}

function draw() {
  const r = canvas.getBoundingClientRect();
  if (!S.scout) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (S.loading) {
      ctx.fillStyle = "#8b97ad"; ctx.font = "16px Segoe UI"; ctx.textAlign = "center";
      ctx.fillText("Reading matches…", canvas.width / 2, canvas.height / 2);
    }
    return;
  }
  frame();
  const s = S.scout, v = view;
  ctx.clearRect(0, 0, v.size, v.size);
  drawOutline(s, v);
  const hl = S.hl;
  const dimmed = what => hl && !what ? 0.18 : 1;

  if (S.layers.plants) {
    for (const site of s.sites) {
      const a = hl ? 0.25 : 1;
      ctx.globalAlpha = a;
      ctx.beginPath(); ctx.arc(v.x(site.x), v.y(site.y), Math.max(18, 550 * v.k), 0, 7);
      ctx.fillStyle = "rgba(183,156,255,0.10)"; ctx.fill();
      ctx.strokeStyle = "rgba(183,156,255,0.75)"; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = "#cdbcff"; ctx.font = "600 12px Segoe UI"; ctx.textAlign = "center";
      ctx.fillText(site.label + (s.side === "attack" && site.plants ? ` · ${site.share}%` : ""), v.x(site.x), v.y(site.y) - Math.max(18, 550 * v.k) - 6);
    }
    ctx.globalAlpha = hl ? 0.2 : 0.7;
    ctx.fillStyle = "#4fe0b0";
    for (const [x, y] of s.postPlant) { ctx.beginPath(); ctx.arc(v.x(x), v.y(y), 2.6, 0, 7); ctx.fill(); }
    ctx.globalAlpha = 1;
  }

  if (S.layers.operator) {
    for (const o of s.operator) {
      const on = hl?.kind === "op" ? hl.player === o.player : hl?.kind === "spot" ? true : !hl;
      ctx.globalAlpha = on ? 1 : 0.15;
      for (const [kx, ky, vx, vy] of o.lines) {
        ctx.strokeStyle = "rgba(255,194,75,0.45)"; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(v.x(kx), v.y(ky)); ctx.lineTo(v.x(vx), v.y(vy)); ctx.stroke();
        ctx.fillStyle = "#ffc24b"; ctx.beginPath(); ctx.arc(v.x(kx), v.y(ky), 3.2, 0, 7); ctx.fill();
      }
      for (const [x, y] of o.deaths) cross(v.x(x), v.y(y), 5, "#ff5a6a");
    }
    for (const sp of s.opSpots) {
      const on = !hl || (hl.kind === "spot" && hl.id === sp.id) || hl.kind === "op";
      ctx.globalAlpha = on ? 1 : 0.2;
      const x = v.x(sp.x), y = v.y(sp.y);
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
      const on = !hl || (hl.kind === "setup" && hl.id === u.id);
      const c = S.colours[u.player];
      ctx.globalAlpha = on ? 0.35 : 0.06;
      ctx.fillStyle = c;
      for (const [x, y] of u.castsXY) { ctx.beginPath(); ctx.arc(v.x(x), v.y(y), 2, 0, 7); ctx.fill(); }
      ctx.globalAlpha = on ? 1 : 0.15;
      const x = v.x(u.x), y = v.y(u.y);
      if (u.ax != null) {
        const len = 1000 * v.k;
        arrow(x, y, x + u.ax * len, y - u.ay * len, c, 1.5 + 4 * u.rounds / Math.max(1, u.ofRounds));
      }
      ctx.beginPath(); ctx.arc(x, y, 10, 0, 7); ctx.fillStyle = c; ctx.fill();
      label(x, y, String(u.id), "#071018");
      if (hl?.kind === "setup" && hl.id === u.id) ring(x, y, 17, c);
    }
    ctx.globalAlpha = 1;
  }
}

function drawOutline(s, v) {
  const cell = s.cell, [minX, minY] = s.bounds;
  const w = cell * v.k;
  ctx.save();
  ctx.filter = `blur(${Math.max(2, w * 0.9)}px)`;
  ctx.fillStyle = "#1c2840";
  s.outline.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] === "#") {
      ctx.fillRect(v.x(minX + i * cell) - w * 0.6, v.y(minY + (j + 1) * cell) - w * 0.6, w * 2.2, w * 2.2);
    }
  });
  ctx.restore();
  ctx.fillStyle = "rgba(60,80,120,0.35)";
  s.outline.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] === "#") ctx.fillRect(v.x(minX + i * cell), v.y(minY + (j + 1) * cell), w, w);
  });
}

function label(x, y, text, colour) {
  ctx.fillStyle = colour; ctx.font = "700 11px Segoe UI"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5); ctx.textBaseline = "alphabetic";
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
  let best = null, bd = 18;
  const near = (x, y, item) => { const d = Math.hypot(v.x(x) - mx, v.y(y) - my); if (d < bd) { bd = d; best = item; } };
  if (S.layers.utility) s.setups.forEach(u => near(u.x, u.y, { kind: "setup", id: u.id, u }));
  if (S.layers.operator) s.opSpots.forEach(sp => near(sp.x, sp.y, { kind: "spot", id: sp.id, sp }));
  if (S.layers.plants) s.sites.forEach(si => near(si.x, si.y, { kind: "site", si }));
  const tip = $("tip");
  if (!best) { tip.hidden = true; if (S.hl?.hover) { S.hl = null; draw(); } return; }
  let html = "";
  if (best.u) {
    const u = best.u;
    html = `<b>${u.id}. ${esc(u.player)}</b> · ${esc(u.agent)}<br>${esc(u.ability)}<br>` +
      `${u.rounds} of ${u.ofRounds} rounds (${pct(u.rounds, u.ofRounds)}%), ${u.casts} casts<br>usually ${when(u.medianT) === "set-up" ? "set before the round goes live" : "at " + when(u.medianT)}`;
  } else if (best.sp) {
    const sp = best.sp;
    html = `<b>Operator spot O${sp.id}</b><br>${sp.kills} Operator kills from here, ${sp.openingKills} opening kills`;
  } else {
    const si = best.si;
    html = `<b>${esc(si.label)}</b>` + (s.side === "attack" ? `<br>${si.plants} plants (${si.share}%), won ${si.wonAfter} of them` : "");
  }
  tip.innerHTML = html;
  tip.hidden = false;
  const wrap = canvas.parentElement.getBoundingClientRect();
  tip.style.left = (e.clientX - wrap.left + 14) + "px";
  tip.style.top = (e.clientY - wrap.top + 14) + "px";
  if (best.kind !== "site") { S.hl = { kind: best.kind, id: best.id, hover: true }; draw(); }
}

// ------------------------------------------------------------------ export
function reportText() {
  const s = S.scout;
  const lines = [`${s.teamName} · ${cap(s.map)} · ${cap(s.side)} · ${document.querySelector("#phases .on").textContent}`,
    `${s.games.length} maps, ${s.rounds} rounds (Setpiece, from GRID match data)`, ""];
  s.report.forEach(f => lines.push("- " + f.text));
  if (s.setups.length) {
    lines.push("", "Repeated utility:");
    s.setups.forEach(u => lines.push(`  ${u.id}. ${u.player} (${u.agent}) ${u.ability}: ${u.rounds}/${u.ofRounds} rounds, ${when(u.medianT)}`));
  }
  if (s.operator.length) {
    lines.push("", "Operator:");
    s.operator.forEach(o => lines.push(`  ${o.player} (${o.agent}): has it ${o.rounds}/${o.ofRounds}, ${o.kills} kills, ${o.openingKills} opening, lost it ${o.diedHolding}`));
  }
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
    team: S.team?.id ?? null, map: S.map, side: S.side, phase: S.phase, loading: S.loading,
    rounds: S.scout?.rounds ?? 0, setups: S.scout?.setups.length ?? 0, report: S.scout?.report.length ?? 0,
    maps: S.scout?.maps.length ?? 0, title: $("title").textContent,
  }),
  reportText: () => S.scout ? reportText() : "",
};

init().catch(e => { $("status").textContent = "Error: " + e.message; });

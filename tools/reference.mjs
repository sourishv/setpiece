// Builds src/main/resources/reference.json: VALORANT map callouts (names and world positions), the minimap
// transform, agent roles and ability names with their keys, and weapon classes and prices. The source is
// valorant-api.com, a public community API that serves Riot's game data. Only names, numbers and image addresses are
// kept; no image is stored in this repository (the page loads the minimap and agent icons from valorant-api.com).
//   node tools/reference.mjs              (fetches the three lists)
//   node tools/reference.mjs <dir>        (reads maps.json, agents.json and weapons.json saved in <dir>)
import { readFile, writeFile } from "node:fs/promises";

const API = "https://valorant-api.com/v1/";
const dir = process.argv[2];
async function load(name, query = "") {
  if (dir) return JSON.parse(await readFile(`${dir}/${name}.json`, "utf8")).data;
  const r = await fetch(API + name + query);
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return (await r.json()).data;
}
const [maps, agents, weapons] = await Promise.all([load("maps"), load("agents", "?isPlayableCharacter=true"), load("weapons")]);
const slug = s => s.toLowerCase().replace(/[^a-z0-9']+/g, "-").replace(/'/g, "").replace(/^-|-$/g, "");
const round = n => Math.round(n);

/** "A" + "Main" -> "A Main"; "Attacker Side" + "Spawn" -> "Attacker Spawn"; "Mid" + "Courtyard" -> "Mid Courtyard". */
function callout(c) {
  const sup = c.superRegionName.replace(/ Side$/, "");
  return `${sup} ${c.regionName}`;
}

const out = { source: "valorant-api.com (Riot game data)", built: new Date().toISOString().slice(0, 10), maps: {}, agents: {}, weapons: {} };

for (const m of maps) {
  if (!m.callouts?.length || !m.xMultiplier || !m.displayIcon) continue;   // modes without a competitive map
  out.maps[m.displayName.toLowerCase()] = {
    name: m.displayName,
    minimap: m.displayIcon,
    // Minimap position of a world point (x, y), as a fraction of the image: u = y * xMul + xAdd, v = x * yMul + yAdd.
    xMul: m.xMultiplier, yMul: m.yMultiplier, xAdd: m.xScalarToAdd, yAdd: m.yScalarToAdd,
    callouts: m.callouts.map(c => ({ n: callout(c), x: round(c.location.x), y: round(c.location.y) })),
  };
}

const KEYS = { Grenade: "C", Ability1: "Q", Ability2: "E", Ultimate: "X", Passive: "" };
for (const a of agents) {
  const abilities = {};
  for (const b of a.abilities) abilities[slug(b.displayName)] = { name: b.displayName, key: KEYS[b.slot] ?? "" };
  out.agents[slug(a.displayName).replace(/-/g, "/") === "kay/o" ? "kay/o" : slug(a.displayName)] = {
    name: a.displayName, role: a.role?.displayName ?? "", icon: a.displayIcon, abilities,
  };
}
// Ability ids in the GRID feed that differ from the current names.
const extra = {
  astra: { stars: { name: "Star placement", key: "" }, "nebula-dissipate": { name: "Nebula / Dissipate", key: "E" } },
  waylay: { "light-speed": { name: "Lightspeed", key: "Q" } },
  harbor: { cascade: { name: "Cascade", key: "E" } },   // replaced by Storm Surge in 2025; still in older matches
};
for (const [agent, abilities] of Object.entries(extra)) Object.assign(out.agents[agent].abilities, abilities);

for (const w of weapons) {
  const cls = w.category.replace("EEquippableCategory::", "");
  out.weapons[slug(w.displayName)] = { name: w.displayName, cls: cls === "Sniper" ? "Sniper" : cls, cost: w.shopData?.cost ?? 0 };
}

await writeFile("src/main/resources/reference.json", JSON.stringify(out, null, 1) + "\n");
console.log(`${Object.keys(out.maps).length} maps, ${Object.keys(out.agents).length} agents, ${Object.keys(out.weapons).length} weapons`);

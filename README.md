# Setpiece

**Scout a VALORANT opponent from real pro matches: their utility setups, Operator habits, sites, economy and players.**

**Demo video (2:27):** https://youtu.be/Q7mGpVLcoUg (also in this repository: [docs/media/setpiece-demo.mp4](docs/media/setpiece-demo.mp4))

![Cloud9 on Lotus attack: the scouting report beside the official minimap, with utility setups, sites and callouts](docs/media/report.png)

Setpiece is an entry in Category 1 (VALORANT tactical scouting) of the Cloud9 x JetBrains "Sky's The Limit" hackathon.
It reads the GRID match data from the hackathon's data repository on your own machine and turns an opponent's past
maps into a scouting sheet on the official minimap, in VALORANT's own terms: A/B/C sites, callouts, agents, abilities
and their keys, guns and buy types.

- **Repeated utility.** Every ability the team cast, clustered by player, ability, cast position and aim direction.
  A setup counts only when it appears in two or more rounds. Each one is named by its callouts: "neT (Viper) uses
  Toxic Screen (E) from A Lobby, aimed toward A Root, in 72 of 155 rounds (46%), set before the round goes live."
- **Operator profile.** Who buys the Operator and how often, their kills and opening kills with it, when in the round
  those kills happen (first 20 s, 20–60 s, after 60 s), the spots most kills come from ("O1 at A Screens, mostly onto
  A Main"), and where they died holding it.
- **Sites.** On attack: which site they plant, how often they win after planting, and the callouts they hold from once
  the spike is down. On defense: how often they retake each site.
- **Players.** Agents and role, K/D, damage per round, headshot share, KAST, first kills and first deaths, and the guns
  they get their kills with, on that map and side. Hover a player to see only their utility on the map.
- **Rounds.** Pistol rounds and the bonus round after them, win rate by buy type (eco, semi-eco, semi-buy, full buy),
  how rounds are won and lost (elimination, detonation, defuse, time), rifle preference and compositions.
- **Opening duels and trades.** How often they get the round's first kill, how often that turns into a round win, and
  how many of their deaths are traded within 5 seconds.
- **A written report** you can copy as text into a team chat or a prep doc.

Filter by map, side (attack or defense), the most recent maps (all, last 10, last 5) and phase of the round: set-up
(buy phase), first 20 s, 20–60 s, after 60 s, after the plant, or the whole round.

### More screenshots

| Utility, named by callout | Players |
|---|---|
| ![Repeated utility table with a marker's tooltip](docs/media/utility.png) | ![Player table: agents, K/D, ADR, HS%, KAST, opening duels](docs/media/players.png) |
| **Rounds: economy, outcomes, sites, guns, compositions** | **Operator: Team Liquid Visa on Split defense** |
| ![Rounds tab with buy types and how rounds ended](docs/media/rounds.png) | ![Operator spots, kill lines and deaths on Split](docs/media/operator.png) |

The screenshots and video show results computed from the GRID data (allowed by its license); the data itself is never
in this repository.

## Download (no build needed)

The [latest release](https://github.com/sourishv/setpiece/releases/latest) has two zips. Neither contains match data:
the GRID data is licensed for use on your own machine, so you clone it yourself (the first command under "Run it" below).
- **setpiece-windows-x64.zip** includes its own Java runtime. Unzip it next to the data clone and double-click
  `Setpiece.bat`.
- **setpiece-any-os.zip** needs Java 21. Unzip it next to the data clone and run `bin/setpiece` (or `bin\setpiece.bat`).

## Run it

Requirements: a JDK 21 and about 2 GB of disk for the data.

```
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git
cd stl-hackathon-2026-grid-starter && git sparse-checkout set val val-ability-supplements meta && cd ..
git clone https://github.com/sourishv/setpiece.git
cd setpiece
./gradlew run          # Windows: gradlew.bat run
```

Setpiece opens http://127.0.0.1:7979 in your browser, on Cloud9's most-played map. Type any other team name at the top to switch.
The first time a team loads, Setpiece reads its matches from the `.zst` files, which takes a few seconds. After that,
it reads them from a local cache.

The data repository is expected next to this project. If it lives elsewhere, set `STL_DATA_DIR` to its path.

Two text commands are also available:

```
./gradlew run --args="index 79"                          # extract a team's matches (79 = Cloud9) and print totals
./gradlew run --args="report 79 lotus attack Buy"         # print a scouting report: team, map, side, phase
```

## Open it in IntelliJ IDEA

Open the folder in IntelliJ IDEA. It imports the Gradle project, and two shared run configurations appear:
- **Setpiece (web app)** starts the server and opens the page.
- **Scouting report (Cloud9, Lotus attack, set-up)** prints a report in the Run window.

The project's code style and inspection profile are in `.idea/`. `tools/idea-check.ps1` runs IDEA's formatter and
inspections headless, and every change was checked with it.

## Test it

`node tools/e2e.mjs` (after `./gradlew installDist`, with Node 22 and Chrome installed) starts its own server on port
7980, drives the page in headless Chrome and checks it against the real data:
- the page opens on Cloud9 with nothing typed;
- each repaint fits in one frame;
- the side, phase, recent-maps and map buttons work;
- moving the mouse onto a marker shows its tooltip;
- sites are lettered A/B/C and every setup is named by its callout;
- players, economy, round outcomes and compositions are filled in, and every tab shows its table;
- hovering a player highlights only their markers;
- with the game art turned off, the drawn outline and agent names stand in;
- a team that hasn't been read yet shows a progress bar and then its view.

Screenshots go to `build/shots/`.

## How it works

- **Straight from the source files.** Each series file (GRID event feed) and its ability supplement are streamed from
  their compressed `.zst` files and never decompressed to disk. Setpiece keeps compact per-round records in `cache/`:
  casts, kills and assists, plants and defuses, how the round was won, every player's loadout when the buy phase
  ended, and the damage each player dealt (with head, body and leg hits).
- **Aim from the supplement.** GRID records that an ability was used; the hackathon's ability supplement adds where
  the caster stood and where they were aiming. Setpiece joins the two on the GRID event ID.
- **Utility in the buy phase.** Utility placed during the buy phase is reported when the round goes live, so casts in
  the first 1.5 s count as set-up.
- **Sites and callouts.** The feed has positions but no place names. Its positions are in the game's own world
  coordinates, so Setpiece names every position by the nearest map callout and every plant by the nearest site,
  using Riot's map data (`src/main/resources/reference.json`, built by `node tools/reference.mjs` from
  valorant-api.com, a public community API). Across the whole dataset, plants sit a median 3–18 m from their
  site's callout point. The same file gives agents' roles and ability keys, and guns' classes and prices.
- **The minimap.** The page draws the official minimap under the data, loaded from valorant-api.com (no image is stored
  in this repository). Untick "Minimap and agent art" to use Setpiece's own outline instead, drawn from every position
  players were recorded at on that map; the page also falls back to it if the image can't be loaded.
- **Buy types.** The team's loadout value when the buy phase ends: eco under 5,000 credits, semi-eco under 10,000,
  semi-buy under 20,000, full buy above that. Rounds 1 and 13 are pistol rounds.

## The data stays on your machine

The match data is licensed for the hackathon only. Setpiece reads it from your local clone, serves its pages only on
`127.0.0.1`, and never uploads anything. The cache and any data files are in `.gitignore`. This repository contains
code only.

Match data: GRID esports data from the Cloud9 x JetBrains hackathon starter. Map callouts, minimaps, agent and weapon
data: Riot's game data via valorant-api.com. VALORANT is a trademark of Riot Games, Inc. This project is not endorsed
by Riot Games.

## License

MIT. See [LICENSE](LICENSE). The license covers the code, not the match data.

# Setpiece

**Scout a VALORANT opponent's utility setups and Operator habits from real pro matches.**

Setpiece is an entry in Category 1 (VALORANT tactical scouting) of the Cloud9 x JetBrains "Sky's The Limit" hackathon.
It reads the GRID match data from the hackathon's data repository on your own machine and turns an opponent's past
maps into a scouting sheet:

- **Repeated utility.** Every ability the team cast, clustered by player, ability, cast position and aim direction.
  A setup counts only when it appears in two or more rounds. The map shows where it was cast from and which way it was
  aimed, and the table shows how often (for example "Toxic Screen, 72 of 155 attack rounds, set up in the buy phase").
- **Operator profile.** Who buys the Operator and how often, their kills and opening kills with it, when in the round
  those kills happen (first 20 s, 20–60 s, after 60 s), the lines from shooter to victim, the spots most kills come
  from, and where they died holding it.
- **Plant sites and post-plant.** Which site they plant and how often they win after planting, and where their
  players stand once the spike is down.
- **Opening duels.** How often they get the round's first kill, and how often that turns into a round win.
- **A written report** you can copy as text into a team chat or a prep doc.

Filter by map, side (attack or defense) and phase of the round: set-up (buy phase), first 20 s, 20–60 s, after
60 s, after the plant, or the whole round.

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
- the side, phase and map buttons work;
- moving the mouse onto a marker shows its tooltip;
- a team that hasn't been read yet shows a progress bar and then its view.

Screenshots go to `build/shots/`.

## How it works

- **Straight from the source files.** Each series file (GRID event feed) and its ability supplement are streamed from
  their compressed `.zst` files and never decompressed to disk. Setpiece keeps compact per-round records (casts, kills,
  plants, who held an Operator) in `cache/`.
- **Aim from the supplement.** GRID records that an ability was used; the hackathon's ability supplement adds where
  the caster stood and where they were aiming. Setpiece joins the two on the GRID event ID.
- **Utility in the buy phase.** Utility placed during the buy phase is reported when the round goes live, so casts in
  the first 1.5 s count as set-up.
- **Map outlines without game art.** The outline is drawn from every position players were recorded at on that map.
  No map images are used.
- **Sites without letters.** The feed doesn't name bomb sites, so Setpiece finds them by clustering every plant on the
  map and names them by direction (west, east, middle).

## The data stays on your machine

The match data is licensed for the hackathon only. Setpiece reads it from your local clone, serves its pages only on
`127.0.0.1`, and never uploads anything. The cache and any data files are in `.gitignore`. This repository contains
code only.

Match data: GRID esports data from the Cloud9 x JetBrains hackathon starter. VALORANT is a trademark of Riot Games,
Inc. This project is not endorsed by Riot Games.

## License

MIT. See [LICENSE](LICENSE). The license covers the code, not the match data.

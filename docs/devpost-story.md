## Inspiration
Before a match, a VALORANT coach scrubs through hours of an opponent's VODs to answer the same few questions. Where does
their Viper put her wall? Who holds the Operator, and from where? Which site do they go to when the round slows down?
The answers are already in the match data, as timestamps and coordinates. We wanted a tool that turns that data into a
map and a list of sentences a coach can read out at the prep meeting, in VALORANT's own language (sites, callouts,
agents, buys), with the evidence next to every claim.

## What it does
**Setpiece** opens on Cloud9's most-played map and turns any team's past maps into a scouting sheet, drawn on the
official minimap with every callout. Type another team's name at the top to switch. Every number on screen comes from
the GRID match data.

- **Repeated utility.** Every ability the team cast, grouped by player, ability, cast position and aim direction. A setup
  counts only when it repeats in two or more rounds, and each one is named by its callouts: "neT (Viper) uses Toxic
  Screen (E) from A Lobby, aimed toward A Root, in 72 of 155 rounds (46%), set before the round goes live."
- **Operator profile.** Who has the Operator and in how many rounds, kills and opening kills with it, and when in the
  round those kills happen. A line runs from each Operator kill to its victim, the spots most kills come from are
  numbered and named ("O1 at A Screens, mostly onto A Main"), and red crosses mark where the player died holding it.
- **Sites.** On attack: which site (A, B or C) they plant, how often they win after planting, and the callouts they
  hold from once the spike is down. On defense: how often they retake each site.
- **Players.** Agents and role, K/D, damage per round, headshot share, KAST, first kills and first deaths, and the guns
  they kill with, on that map and side. Hover a player to see only their utility on the map.
- **Rounds.** Pistol rounds and the bonus round after them, win rate by buy type (eco to full buy), how rounds are won and
  lost (elimination, detonation, defuse, time), rifle preference (Vandal or Phantom) and compositions.
- **Opening duels and trades.** How often they get the first kill, how often that wins the round, and how many of their
  deaths are traded within 5 s.
- **Filters.** Map, side, the most recent maps (all, last 10, last 5) and phase of the round: set-up (buy phase), first
  20 s, 20–60 s, after 60 s, after the plant, or the whole round.
- **A written report** that names its sample size in every line. "Copy as text" puts it in a team chat or prep doc.

### Insights it surfaces
**Self-scouting Cloud9 on Lotus** (13 maps; 155 attack rounds, 134 defense rounds):
- neT's Viper wall is very predictable. On attack she sets up Toxic Screen from A Lobby toward A Root in 72 of 155
  rounds (46%), and on defense from B Main in 62 of 134 rounds (46%), both before the round goes live. An opponent can
  plan around it.
- On attack, Cloud9 plant A Site 55 times out of 120 plants (46%) and win 42 of those rounds (76%). B Site is planted
  25 times and won only 11 (44%). After planting A they hold from A Site, A Hut and A Top.
- They won only 4 of 13 attack pistol rounds, but 51 of 92 full buys (55%).

**Scouting an opponent, Team Liquid Visa** (Game Changers Brazil) on Split defense (20 maps, 218 rounds):
- jelly has the Operator in 82 of 218 rounds (38%), with 74 kills, 23 of them opening kills. 31% of those kills
  come in the first 20 s, 45% at 20–60 s and 24% after 60 s: most of the danger is after the opening.
- jelly died holding the Operator 43 times, most often at B Site. The red crosses show where.
- isaa's Viper sets up Toxic Screen from Mid Vent in 203 of 218 defense rounds (93%).
- When opponents get the spike down, Team Liquid Visa defuse it in 40 of 120 rounds (33%).

## How we built it
- **Kotlin on the JVM, in IntelliJ IDEA.** A small built-in HTTP server reads the data and serves a single page, and a
  canvas front end draws the map. There is no database and no build step for the page.
- **Straight from the source files.** Each GRID series file and its ability supplement are streamed from their `.zst`
  files and never decompressed to disk. Setpiece joins casts to the supplement on the GRID event ID to get where the
  caster stood and aimed, and keeps compact per-round records in a local cache.
- **VALORANT's own terms.** GRID positions are in the game's world coordinates, so Setpiece names every position by
  the nearest map callout and every plant by the nearest site, using Riot's map data from valorant-api.com (a public
  community API). The same data gives agents' roles and ability keys and guns' prices, and places the official
  minimap under the data. Across the dataset, plants sit a median 3–18 m from their site's callout point.
- **Methodology.**
  - Casts are clustered per player and ability by position (within 4.5 m) and aim (within 25°). A cluster is a setup
    when it appears in two or more rounds. "Aimed toward" names the callout 8–45 m away closest to the line of aim.
    Operator kills within 6 m of each other form a spot.
  - Utility placed in the buy phase is reported when the round goes live, so casts in the first 1.5 s count as set-up.
  - Buy types come from the team's loadout value when the buy phase ends (eco under 5,000 credits, semi-eco under
    10,000, semi-buy under 20,000, full buy above). A death is traded when a teammate kills the killer within 5 s.
    Headshot share is head hits out of all hits, from the feed's damage events.
  - Without the game art, the page draws its own map outline from every position a player was recorded at.
- **An AI agent (Claude Code) wrote the code, with IntelliJ IDEA as its quality gate.**
  - IDEA imports the Gradle project and has two shared run configurations: the web app, and a text report for Cloud9 on
    Lotus.
  - Run headless, IDEA's formatter and inspections checked every change, and the code style and inspection profile are
    committed in `.idea/`.
  - A browser test drives the real page in headless Chrome against the real data and checks 26 things: it opens on
    Cloud9, every filter works, a repaint fits in one frame, a real mouse on a marker shows its tooltip, sites are
    lettered and setups named by callout, every tab fills in, the page works without the game art, and a new team
    shows a progress bar and then its view.

## Challenges we ran into
- **A laggy map.** The first version redrew the whole map on every mouse move, about 1.3 s per frame without a GPU. The
  outline now sits on its own canvas underneath and is drawn only when the size changes, so a repaint takes about 6 ms.
  The server also prepares every side and phase of the current map in the background, so a filter click answers in
  about 0.1 s.
- **An empty first screen.** At first the page showed nothing until you searched for a team, then made you wait.
  Setpiece now opens on Cloud9 straight away, offers the most-played teams as one-click chips, and shows a progress bar while a new team is
  read.
- **Messy names.** One team's name ends with a space in the data, so it couldn't be picked. Names are trimmed everywhere.
- **Sites without letters.** The first version could only call sites "north" or "middle", which no player says. Checking
  that GRID's coordinates are the game's own (every map's plants fall on Riot's site callouts) let Setpiece use real
  site letters and callouts everywhere.
- **The wrong agent.** Players change agents between maps, so an early build credited Astra's stars to an Omen. Agents
  are now taken from the game each action happened in.
- **IDE inspections that silently checked nothing.** Run headless, IntelliJ's inspector sometimes exits without writing
  results, which looks like a clean run. The gate now retries and fails if no results were written.

## Accomplishments that we're proud of
- Every finding is a plain sentence with its sample size ("72 of 155 rounds"), so a coach can trust it or discount it
  at a glance.
- It works for any team in the data, not just Cloud9. The first load of a team takes a few seconds; after that, every
  click answers in about 0.1 s.
- The data stays on the user's machine. Setpiece serves its page only on `127.0.0.1`, and the repository contains code
  only.

## What we learned
Coaches don't need more charts. They need the three or four things that repeat, said plainly, with how often they
repeat. Showing "46%" next to a wall on the map made a pattern believable in a way a heatmap alone didn't.

## What's next for Setpiece
- Suggested counters: for a setup that repeats, show the rounds where the opponent beat it.
- Compare two time periods side by side, to see whether a team changed its habits after a roster or patch change.
- Filter by composition and patch.

## Built with
Kotlin, IntelliJ IDEA, Gradle, kotlinx.serialization, zstd-jni, JavaScript (canvas), GRID esports data, valorant-api.com.

Match data: GRID esports data from the Cloud9 x JetBrains hackathon starter. Map callouts, minimaps, agent and weapon
data: Riot's game data via valorant-api.com. VALORANT is a trademark of Riot Games, Inc. This project is not endorsed
by Riot Games.

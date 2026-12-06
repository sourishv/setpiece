## Inspiration
Before a match, a VALORANT coach scrubs through hours of an opponent's VODs to answer the same few questions. Where does
their Viper put her wall? Who holds the Operator, and from where? Which site do they go to when the round slows down?
The answers are already in the match data, as timestamps and coordinates. We wanted a tool that turns that data into a
map and a list of sentences a coach can read out at the prep meeting, with the evidence next to every claim.

## What it does
**Setpiece** opens on Cloud9's most-played map and turns any team's past maps into a scouting sheet. Type another team's
name at the top to switch. Every number on screen comes from the GRID match data.

- **Repeated utility.** Every ability the team cast, grouped by player, ability, cast position and aim direction. A setup
  counts only when it repeats in two or more rounds. The map shows where it was cast from and which way it was aimed,
  and the table shows how often: "neT (Viper) uses Toxic Screen from marker 1, aimed north-east, in 72 of 155 rounds
  (46%), set up before the round goes live."
- **Operator profile.** Who has the Operator and in how many rounds, kills and opening kills with it, and when in the
  round those kills happen. A line runs from each Operator kill to its victim, the spots most kills come from are
  numbered, and red crosses mark where the player died holding it.
- **Plant sites and post-plant.** Which site they plant, how often they win after planting, and where their players
  stand once the spike is down.
- **Opening duels.** How often they get the round's first kill, and how often that turns into a round win.
- **Filters.** Map, side (attack or defense) and phase of the round: set-up (buy phase), first 20 s, 20–60 s, after
  60 s, after the plant, or the whole round.
- **A written report** that names its sample size in every line. "Copy as text" puts it in a team chat or prep doc.

### Insights it surfaces
**Self-scouting Cloud9 on Lotus** (13 maps; 155 attack rounds, 134 defense rounds):
- neT's Viper wall is very predictable. She sets up Toxic Screen from the same spot in 72 of 155 attack rounds (46%)
  and 62 of 134 defense rounds (46%), before the round goes live. An opponent can plan around it.
- On attack, Cloud9 plant North in 55 of 120 plants (46%) and win 42 of those rounds. Middle is planted 25 times and
  won only 11. North is the strongest site, and Middle the weakest.

**Scouting an opponent, Team Liquid Visa** (Game Changers Brazil) on Split defense (20 maps, 218 rounds):
- jelly (Raze) has the Operator in 82 of 218 rounds (38%), with 74 kills, 23 of them opening kills. 31% of those kills
  come in the first 20 s, 45% at 20–60 s and 24% after 60 s: most of the danger is after the opening.
- jelly died holding the Operator 43 times. The red crosses show where.

## How we built it
- **Kotlin on the JVM, in IntelliJ IDEA.** A small built-in HTTP server reads the data and serves a single page, and a
  canvas front end draws the map. There is no database and no build step for the page.
- **Straight from the source files.** Each GRID series file and its ability supplement are streamed from their `.zst`
  files and never decompressed to disk. Setpiece joins casts to the supplement on the GRID event ID to get where the
  caster stood and aimed, and keeps compact per-round records in a local cache.
- **Methodology.**
  - Casts are clustered per player and ability by position (within 4.5 m) and aim (within 25°). A cluster is a setup
    when it appears in two or more rounds. Operator kills within 6 m of each other form a spot.
  - Utility placed in the buy phase is reported when the round goes live, so casts in the first 1.5 s count as set-up.
  - The feed doesn't name bomb sites, so Setpiece clusters every plant on the map and names sites by direction
    (north, south, middle).
  - The map outline is drawn from every position a player was recorded at on that map. No game art is used.
- **An AI agent (Claude Code) wrote the code, with IntelliJ IDEA as its quality gate.**
  - IDEA imports the Gradle project and has two shared run configurations: the web app, and a text report for Cloud9 on
    Lotus.
  - Run headless, IDEA's formatter and inspections checked every change, and the code style and inspection profile are
    committed in `.idea/`.
  - A browser test drives the real page in headless Chrome against the real data and checks 14 things: it opens on
    Cloud9, every filter works, a repaint fits in one frame, a real mouse on a marker shows its tooltip, and a new team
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
- Compare two time periods, to see whether a team changed its habits after a roster or patch change.
- Filter by composition and patch.

## Built with
Kotlin, IntelliJ IDEA, Gradle, kotlinx.serialization, zstd-jni, JavaScript (canvas), GRID esports data.

Match data: GRID esports data from the Cloud9 x JetBrains hackathon starter. VALORANT is a trademark of Riot Games,
Inc. This project is not endorsed by Riot Games.

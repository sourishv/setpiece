package setpiece

/**
 * Setpiece. With no arguments it starts the local web app.
 * `index <teamId>` extracts a team's series into the cache; `report <teamId> ...` prints a text scouting report.
 */
fun main(args: Array<String>) {
    val data = try {
        Data()
    } catch (e: IllegalArgumentException) {
        System.err.println(e.message); kotlin.system.exitProcess(2)
    }
    when (args.firstOrNull()) {
        null, "serve" -> {
            val port = System.getenv("SETPIECE_PORT")?.toIntOrNull() ?: 7979
            Server(data, port).start(open = "--no-browser" !in args && System.getenv("SETPIECE_NO_BROWSER") == null)
        }

        "index" -> {
            val team = args.getOrNull(1) ?: "79"
            val ids = data.seriesOf(team)
            val t0 = System.currentTimeMillis()
            val series = data.load(ids) { done, total -> if (done % 5 == 0 || done == total) println("  $done/$total") }
            val games = series.flatMap { it.games }.filter { g -> g.teams.any { it.id == team } }
            val rounds = games.flatMap { it.rounds }
            val casts = rounds.flatMap { it.casts }
            val kills = rounds.flatMap { it.kills }
            println("${series.size} series, ${games.size} games, ${rounds.size} rounds in ${System.currentTimeMillis() - t0} ms")
            println("maps: " + games.groupingBy { it.map }.eachCount())
            println("casts: ${casts.size}, with aim: ${casts.count { it.ax != null }}, buy phase: ${casts.count { it.t < 0 }}")
            println("kills: ${kills.size}, operator: ${kills.count { it.weapon == "operator" }}, first kills: ${kills.count { it.first }}")
            println("plants: ${rounds.count { it.plant != null }}, rounds with an Operator: ${rounds.count { it.operators.isNotEmpty() }}")
            println("weapons: " + kills.groupingBy { it.weapon }.eachCount().entries.sortedByDescending { it.value }
                .take(8))
            println("abilities: " + casts.groupingBy { it.ability }.eachCount().entries.sortedByDescending { it.value }
                .take(10))
            println("rounds without attackers: ${rounds.count { it.attackers.isEmpty() }}, without winner: ${rounds.count { it.winner == null }}")
        }

        "report" -> {
            val team = args.getOrNull(1) ?: "79"
            val series = data.load(data.seriesOf(team))
            val a = Analysis(data, series)
            val map = args.getOrNull(2) ?: a.mapsOf(team).first().map
            val attack = (args.getOrNull(3) ?: "attack") == "attack"
            val phase = Phase.valueOf(args.getOrNull(4) ?: "All")
            val s = a.scout(team, map, attack, phase)
            println("${s.teamName} | $map | ${s.side} | ${phase.label} | ${s.games.size} maps, ${s.rounds} rounds")
            s.report.forEach { println("- [${it.kind}] ${it.text}") }
            println("setups: ${s.setups.size}, op players: ${s.operator.size}, op spots: ${s.opSpots.size}, sites: ${s.sites.map { it.label + "=" + it.plants }}")
            println("outline: ${s.outline.size}x${s.outline.firstOrNull()?.length} cells, filled ${s.outline.sumOf { r -> r.count { it == '#' } }}")
        }

        else -> println("usage: index <teamId> | report <teamId> [map] [attack|defense] [Buy|Opening|Mid|Late|PostPlant|All]")
    }
}

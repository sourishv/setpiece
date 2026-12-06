package setpiece

import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.acos
import kotlin.math.atan2
import kotlin.math.hypot
import kotlin.math.roundToInt

/** A phase of the round, in ms after freeze time ends. */
enum class Phase(val label: String) {
    Buy("Buy phase"), Opening("First 20 s"), Mid("20–60 s"), Late("After 60 s"), PostPlant("After the plant"), All("Whole round");

    fun has(t: Int, plantT: Int?): Boolean = when (this) {
        Buy -> t < LIVE_MS
        Opening -> t in LIVE_MS until EARLY_MS
        Mid -> t in 20_000 until 60_000
        Late -> t >= 60_000
        PostPlant -> plantT != null && t > plantT
        All -> true
    }
}

@Serializable
data class Setup(
    val id: Int, val player: String, val agent: String, val ability: String,
    val x: Float, val y: Float, val ax: Float?, val ay: Float?,
    val rounds: Int, val ofRounds: Int, val casts: Int, val medianT: Int,
    val castsXY: List<List<Float>>,
)

@Serializable
data class OpSpot(
    val id: Int,
    val x: Float,
    val y: Float,
    val kills: Int,
    val openingKills: Int,
    val tx: Float,
    val ty: Float,
    val early: Int,
)

@Serializable
data class OpPlayer(
    val player: String, val agent: String, val rounds: Int, val ofRounds: Int, val kills: Int, val openingKills: Int,
    val diedHolding: Int, val lines: List<List<Float>>, val deaths: List<List<Float>>,
    val killTimes: List<Int>,
)

@Serializable
data class Site(
    val id: Int,
    val label: String,
    val x: Float,
    val y: Float,
    val plants: Int,
    val share: Int,
    val wonAfter: Int
)

@Serializable
data class Finding(val kind: String, val text: String, val ref: Int? = null)

@Serializable
data class MapCount(val map: String, val games: Int)

@Serializable
data class GameInfo(
    val series: String,
    val event: String,
    val date: String,
    val opponent: String,
    val score: String,
    val won: Boolean
)

@Serializable
data class Scout(
    val team: String, val teamName: String, val map: String, val side: String, val phase: String,
    val bounds: List<Double>, val outline: List<String>, val cell: Double,
    val maps: List<MapCount>, val games: List<GameInfo>,
    val rounds: Int, val roundsWon: Int, val openingWon: Int, val openingConverted: Int,
    val setups: List<Setup>, val operator: List<OpPlayer>, val opSpots: List<OpSpot>,
    val sites: List<Site>, val postPlant: List<List<Float>>, val report: List<Finding>,
)

/** Turns a team's games into a scouting view for one map, side and phase. */
class Analysis(private val data: Data, private val all: List<SeriesRec>) {

    private val agentNames = runCatching {
        Data.csv(java.io.File(data.dir, "meta/characters.csv")).filter { it["title"] == "val" }
            .associate { it["character_id"]!! to it["name"]!! }
    }.getOrDefault(emptyMap())

    fun agent(id: String) = (agentNames[id] ?: id).replaceFirstChar { it.uppercase() }

    fun ability(id: String) = id.split('-').joinToString(" ") { it.replaceFirstChar { c -> c.uppercase() } }

    fun mapsOf(team: String): List<MapCount> =
        all.flatMap { it.games }.filter { g -> g.teams.any { it.id == team } }
            .groupingBy { it.map }.eachCount().map { MapCount(it.key, it.value) }.sortedByDescending { it.games }

    fun scout(team: String, map: String, attack: Boolean, phase: Phase): Scout {
        val games = all.flatMap { s -> s.games.map { s.id to it } }
            .filter { (_, g) -> g.map == map && g.teams.any { it.id == team } }
            .sortedBy { it.second.startedAt }
        val teamName = games.lastOrNull()?.second?.teams?.firstOrNull { it.id == team }?.name?.trim()
            ?: data.teams.firstOrNull { it.id == team }?.name ?: team
        val players = HashMap<String, PlayerRec>()
        games.forEach { (_, g) -> g.players.forEach { players[it.id] = it } }
        fun mine(pid: String) = players[pid]?.team == team
        fun name(pid: String) = players[pid]?.name ?: pid

        // Rounds of this team on the chosen side.
        val rounds = games.flatMap { (sid, g) -> g.rounds.map { Triple(sid, g, it) } }
            .filter { (_, _, r) -> r.attackers.isNotEmpty() && (r.attackers == team) == attack }
        val roundsWon = rounds.count { it.third.winner == team }

        // Opening duels: who got the round's first kill, and did that team win the round?
        var openingWon = 0
        var openingConverted = 0
        for ((_, _, r) in rounds) {
            val first = r.kills.minByOrNull { it.t } ?: continue
            if (mine(first.k)) {
                openingWon++
                if (r.winner == team) openingConverted++
            }
        }

        // Utility setups: casts by this team in the phase, grouped by caster, ability, place and aim.
        class Cluster(val pid: String, val ability: String) {
            val casts = ArrayList<Pair<Cast, Int>>()   // cast, round key
            var x = 0f
            var y = 0f
            var ax = 0f
            var ay = 0f
            var aimN = 0
            fun add(c: Cast, key: Int) {
                casts.add(c to key)
                val n = casts.size
                x += (c.x - x) / n; y += (c.y - y) / n
                if (c.ax != null && c.ay != null) {
                    aimN++; ax += (c.ax - ax) / aimN; ay += (c.ay - ay) / aimN
                }
            }

            fun fits(c: Cast): Boolean {
                if (hypot(c.x - x, c.y - y) > PLACE_CM) return false
                if (aimN == 0 || c.ax == null || c.ay == null) return true
                val len = hypot(ax, ay)
                if (len < 0.2f) return true
                val cos = ((c.ax * ax + c.ay * ay) / len).coerceIn(-1f, 1f)
                return Math.toDegrees(acos(cos.toDouble())) < AIM_DEG
            }
        }

        val clusters = ArrayList<Cluster>()
        rounds.forEachIndexed { key, (_, _, r) ->
            for (c in r.casts) {
                if (!mine(c.p) || !phase.has(c.t, r.plant?.t)) continue
                val home = clusters.firstOrNull { it.pid == c.p && it.ability == c.ability && it.fits(c) }
                (home ?: Cluster(c.p, c.ability).also { clusters.add(it) }).add(c, key)
            }
        }
        val setups = clusters
            .map { it to it.casts.map { c -> c.second }.toSet().size }
            .filter { it.second >= 2 }
            .sortedWith(compareByDescending<Pair<Cluster, Int>> { it.second }.thenByDescending { it.first.casts.size })
            .take(MAX_SETUPS)
            .mapIndexed { i, (cl, nRounds) ->
                val len = hypot(cl.ax, cl.ay)
                Setup(
                    i + 1, name(cl.pid), agent(players[cl.pid]?.agent ?: "?"), ability(cl.ability), cl.x, cl.y,
                    if (len > 0.2f) cl.ax / len else null, if (len > 0.2f) cl.ay / len else null,
                    nRounds, rounds.size, cl.casts.size, cl.casts.map { it.first.t }.sorted()[cl.casts.size / 2],
                    cl.casts.map { listOf(it.first.x, it.first.y) },
                )
            }

        // Operator: who buys it, where it gets kills, where it is lost.
        val opPlayers = players.values.filter { it.team == team }.mapNotNull { p ->
            val held = rounds.filter { p.id in it.third.operators }
            val kills = rounds.flatMap { (_, _, r) -> r.kills.filter { it.k == p.id && it.weapon == "operator" } }
            if (held.isEmpty() && kills.isEmpty()) return@mapNotNull null
            val died = held.mapNotNull { (_, _, r) -> r.kills.firstOrNull { it.v == p.id } }
            OpPlayer(
                p.name, agent(p.agent), held.size, rounds.size, kills.size, kills.count { it.first },
                died.size, kills.map { listOf(it.kx, it.ky, it.vx, it.vy) }, died.map { listOf(it.vx, it.vy) },
                kills.map { it.t },
            )
        }.sortedByDescending { it.rounds + it.kills }

        val opKills = rounds.flatMap { (_, _, r) -> r.kills.filter { it.weapon == "operator" && mine(it.k) } }
        val spots = ArrayList<MutableList<Kill>>()
        for (k in opKills) {
            val home = spots.firstOrNull { s ->
                hypot(
                    k.kx - s.map { it.kx }.average().toFloat(),
                    k.ky - s.map { it.ky }.average().toFloat()
                ) < OP_SPOT_CM
            }
            if (home != null) home.add(k) else spots.add(mutableListOf(k))
        }
        val opSpots = spots.filter { it.size >= 2 }.sortedByDescending { it.size }.take(6).mapIndexed { i, s ->
            OpSpot(
                i + 1,
                s.map { it.kx }.average().toFloat(),
                s.map { it.ky }.average().toFloat(),
                s.size,
                s.count { it.first },
                s.map { it.vx }.average().toFloat(),
                s.map { it.vy }.average().toFloat(),
                s.count { it.t < EARLY_MS },
            )
        }

        // Plant sites, from every plant on this map in the loaded data (both teams), then this team's share.
        val allPlants =
            all.flatMap { it.games }.filter { it.map == map }.flatMap { g -> g.rounds.mapNotNull { it.plant } }
        val centres = sites(allPlants.map { it.x to it.y }, if (map in THREE_SITES) 3 else 2)
        val myPlants = rounds.filter { attack && it.third.plant != null }
        val siteLabels = labels(centres)
        val sites = centres.mapIndexed { i, c ->
            val here = myPlants.filter { nearest(centres, it.third.plant!!.x to it.third.plant!!.y) == i }
            Site(
                i + 1, siteLabels[i], c.first, c.second, here.size,
                if (myPlants.isEmpty()) 0 else (100.0 * here.size / myPlants.size).roundToInt(),
                here.count { it.third.winner == team },
            )
        }
        val postPlant = if (!attack) emptyList() else myPlants.flatMap { (_, _, r) ->
            r.plant!!.alive.filter { mine(it.p) }.map { listOf(it.x, it.y) }
        }

        // The map's outline, drawn from where players stood in every loaded game on this map.
        val bounds = games.firstOrNull()?.second?.bounds ?: listOf(0.0, 0.0, 1.0, 1.0)
        val outline = outline(map, bounds)

        val gameInfos = games.map { (sid, g) ->
            val opp = g.teams.firstOrNull { it.id != team }
            val mineWon = g.rounds.count { it.winner == team }
            val theirs = g.rounds.count { it.winner != null && it.winner != team }
            GameInfo(
                sid, data.events[sid]?.first ?: "", g.startedAt.take(10), opp?.name?.trim() ?: "?", "$mineWon–$theirs",
                g.winner == team || (g.winner == null && mineWon > theirs),
            )
        }

        val sideWord = if (attack) "attack" else "defense"
        val report = report(
            teamName,
            map,
            sideWord,
            phase,
            rounds.size,
            roundsWon,
            openingWon,
            openingConverted,
            setups,
            opPlayers,
            opSpots,
            sites,
            attack
        )
        return Scout(
            team, teamName, map, sideWord, phase.name, bounds, outline.first, outline.second, mapsOf(team), gameInfos,
            rounds.size, roundsWon, openingWon, openingConverted, setups, opPlayers, opSpots, sites, postPlant, report,
        )
    }

    private val outlines = java.util.concurrent.ConcurrentHashMap<String, Pair<List<String>, Double>>()

    /** Occupancy grid rows ('#' = someone stood or cast here), cached per map. */
    private fun outline(map: String, b: List<Double>): Pair<List<String>, Double> = synchronized(outlines) {
        outlines.getOrPut(map) {
            val cell = 120.0
            val w = ((b[2] - b[0]) / cell).toInt() + 1
            val h = ((b[3] - b[1]) / cell).toInt() + 1
            val grid = Array(h) { CharArray(w) { '.' } }
            fun mark(x: Float, y: Float) {
                val cx = ((x - b[0]) / cell).toInt()
                val cy = ((y - b[1]) / cell).toInt()
                if (cy in 0 until h && cx in 0 until w) grid[cy][cx] = '#'
            }
            for (g in all.flatMap { it.games }.filter { it.map == map }) for (r in g.rounds) {
                r.casts.forEach { mark(it.x, it.y) }
                r.kills.forEach { mark(it.kx, it.ky); mark(it.vx, it.vy) }
                r.plant?.let { p -> mark(p.x, p.y); p.alive.forEach { mark(it.x, it.y) } }
            }
            grid.map { String(it) } to cell
        }
    }

    private fun nearest(cs: List<Pair<Float, Float>>, p: Pair<Float, Float>) =
        cs.indices.minByOrNull { hypot(cs[it].first - p.first, cs[it].second - p.second) } ?: 0

    /** k-means on plant positions, seeded with far-apart points so it is deterministic. */
    private fun sites(points: List<Pair<Float, Float>>, k: Int): List<Pair<Float, Float>> {
        if (points.size < k) return points
        val cs = mutableListOf(points.first())
        while (cs.size < k) cs.add(points.maxBy { p -> cs.minOf { hypot(it.first - p.first, it.second - p.second) } })
        repeat(20) {
            val groups = points.groupBy { nearest(cs, it) }
            for (i in cs.indices) groups[i]?.let { g ->
                cs[i] = g.map { it.first }.average().toFloat() to g.map { it.second }.average().toFloat()
            }
        }
        return cs
    }

    /** Names sites by where they sit relative to each other (the feed has no site letters). */
    private fun labels(cs: List<Pair<Float, Float>>): List<String> {
        if (cs.isEmpty()) return emptyList()
        val mx = cs.map { it.first }.average()
        val my = cs.map { it.second }.average()
        val spreadX = cs.maxOf { it.first } - cs.minOf { it.first }
        val spreadY = cs.maxOf { it.second } - cs.minOf { it.second }
        return cs.map { (x, y) ->
            val dx = x - mx
            val dy = y - my
            when {
                abs(dx) < 0.2 * spreadX && abs(dy) < 0.2 * spreadY -> "Middle site"
                spreadX >= spreadY -> if (dx < 0) "West site" else "East site"
                else -> if (dy < 0) "South site" else "North site"
            }
        }.let { names -> names.mapIndexed { i, n -> if (names.count { it == n } > 1) "$n ${i + 1}" else n } }
    }

    /** When in the round the Operator kills happen, as shares of all of them. */
    private fun timing(ts: List<Int>): String {
        if (ts.size < 3) return ""
        val early = ts.count { it < EARLY_MS }
        val mid = ts.count { it in EARLY_MS until 60_000 }
        val late = ts.size - early - mid
        return " Kills with it: ${pct(early, ts.size)}% in the first 20 s, ${pct(mid, ts.size)}% at 20–60 s " +
                "and ${pct(late, ts.size)}% after 60 s."
    }

    private fun pct(a: Int, b: Int) = if (b == 0) 0 else (100.0 * a / b).roundToInt()

    private fun direction(ax: Float?, ay: Float?): String {
        if (ax == null || ay == null) return ""
        val deg = Math.toDegrees(atan2(ay.toDouble(), ax.toDouble()))
        val names = listOf("east", "north-east", "north", "north-west", "west", "south-west", "south", "south-east")
        return names[(((deg + 360 + 22.5) % 360) / 45).toInt()]
    }

    private fun report(
        team: String, map: String, side: String, phase: Phase, n: Int, won: Int, openWon: Int, openConv: Int,
        setups: List<Setup>, ops: List<OpPlayer>, spots: List<OpSpot>, sites: List<Site>, attack: Boolean,
    ): List<Finding> {
        val out = ArrayList<Finding>()
        val mapName = map.replaceFirstChar { it.uppercase() }
        if (n == 0) return listOf(Finding("record", "No $side rounds for $team on $mapName in the loaded matches."))
        out += Finding("record", "$team on $mapName $side: won $won of $n rounds (${pct(won, n)}%).")
        if (n >= 5) out += Finding(
            "opening",
            "Opening duels: they get the first kill in $openWon of $n rounds (${pct(openWon, n)}%) and convert " +
                    "${pct(openConv, openWon)}% of those into a round win.",
        )
        for (s in setups.take(4)) {
            val dir = direction(s.ax, s.ay).let { if (it.isEmpty()) "" else ", aimed $it" }
            val t = if (s.medianT < LIVE_MS) "set up before the round goes live" else "at about ${s.medianT / 1000} s"
            out += Finding(
                "setup",
                "${s.player} (${s.agent}) uses ${s.ability} from marker ${s.id}$dir in ${s.rounds} of ${s.ofRounds} rounds " +
                        "(${pct(s.rounds, s.ofRounds)}%), $t.",
                s.id,
            )
        }
        if (setups.isEmpty()) out += Finding("setup", "No utility in this phase repeats in two or more rounds.")
        if (phase != Phase.All && phase != Phase.Buy && setups.size < 3) {
            out += Finding(
                "hint",
                "Try “Whole round” or “Buy phase” to see utility placed outside ${phase.label.lowercase()}."
            )
        }
        val op = ops.firstOrNull { it.rounds > 0 }
        if (op != null) {
            val spot = spots.firstOrNull()
            val share = pct(op.rounds, op.ofRounds)
            val kills = count(op.kills, "kill")
            val died = count(op.diedHolding, "time")
            val most = spot?.let {
                " Most Operator kills (${it.kills}) come from Operator spot ${it.id}, " +
                        "${it.early} of them in the first 20 s."
            } ?: ""
            out += Finding(
                "operator",
                "${op.player} (${op.agent}) has the Operator in ${op.rounds} of ${op.ofRounds} rounds ($share%): " +
                        "$kills with it, ${op.openingKills} of them opening kills; died holding it $died." +
                        timing(op.killTimes) + most,
                spot?.id,
            )
        } else out += Finding("operator", "No Operator buys by $team on $mapName $side in the loaded matches.")
        if (attack) {
            val total = sites.sumOf { it.plants }
            if (total > 0) {
                val parts = sites.sortedByDescending { it.plants }.joinToString("; ") {
                    "${it.label} ${it.plants} (${it.share}%, won ${it.wonAfter})"
                }
                out += Finding("plants", "Plants: $total in $n attack rounds. $parts.")
            }
        }
        return out
    }

    companion object {
        const val PLACE_CM = 450f
        const val AIM_DEG = 25.0
        const val OP_SPOT_CM = 600f
        const val MAX_SETUPS = 15
        val THREE_SITES = setOf("haven", "lotus")
    }
}

/**
 * Utility set during the buy phase is reported when the round goes live, so casts in the first 1.5 s count as set-up.
 * (The supplement README notes that buy-phase casts are often missing from, or late in, the GRID feed.)
 */
const val LIVE_MS = 1500
const val EARLY_MS = 20_000

/** "1 kill", "3 kills". */
fun count(n: Int, noun: String) = if (n == 1) "1 $noun" else "$n ${noun}s"

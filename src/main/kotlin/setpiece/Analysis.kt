package setpiece

import kotlinx.serialization.Serializable
import kotlin.math.acos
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

/** A name and how often it came up: "A Heaven", 12 of the 40, 30%. */
@Serializable
data class Share(val name: String, val n: Int, val pct: Int)

@Serializable
data class Setup(
    val id: Int,
    val player: String,
    val agent: String,
    val role: String,
    val ability: String,
    val key: String,
    val ult: Boolean,
    val x: Float,
    val y: Float,
    val ax: Float?,
    val ay: Float?,
    val from: String?,
    val toward: String?,
    val rounds: Int,
    val ofRounds: Int,
    val casts: Int,
    val medianT: Int,
    val castsXY: List<List<Float>>,
)

@Serializable
data class OpSpot(
    val id: Int, val x: Float, val y: Float, val at: String?, val kills: Int, val openingKills: Int,
    val tx: Float, val ty: Float, val victimsAt: String?, val early: Int,
)

@Serializable
data class OpPlayer(
    val player: String, val agent: String, val rounds: Int, val ofRounds: Int, val kills: Int, val openingKills: Int,
    val diedHolding: Int, val lostAt: Share?, val lines: List<List<Float>>, val deaths: List<List<Float>>,
    val killTimes: List<Int>,
)

/** A bomb site: this team's plants there (attack) or the opponents' plants and this team's retakes (defense). */
@Serializable
data class Site(
    val id: Int, val letter: String, val label: String, val x: Float, val y: Float,
    val plants: Int, val share: Int, val wonAfter: Int, val holds: List<Share>,
    val faced: Int, val retaken: Int, val heldOff: Int,
)

/** One player's numbers on this map and side. */
@Serializable
data class PlayerLine(
    val player: String, val agents: List<Share>, val role: String, val rounds: Int,
    val kills: Int, val deaths: Int, val assists: Int, val adr: Int, val hs: Int, val kast: Int,
    val firstKills: Int, val firstDeaths: Int, val guns: List<Share>, val opRounds: Int,
)

@Serializable
data class Comp(val agents: List<String>, val games: Int, val won: Int)

/** Rounds of one buy type (pistol, eco, …) and how many were won. */
@Serializable
data class BuyLine(val kind: String, val rounds: Int, val won: Int)

@Serializable
data class Finding(val kind: String, val text: String, val ref: Int? = null)

@Serializable
data class MapCount(val map: String, val name: String, val games: Int)

@Serializable
data class GameInfo(
    val series: String, val event: String, val date: String, val opponent: String, val score: String,
    val won: Boolean, val patch: String, val comp: List<String>,
)

/** How the page places world points on the minimap image: u = y * xMul + xAdd, v = x * yMul + yAdd (0–1). */
@Serializable
data class Frame(val minimap: String?, val xMul: Double, val yMul: Double, val xAdd: Double, val yAdd: Double)

@Serializable
data class Place(val n: String, val x: Int, val y: Int)

@Serializable
data class Scout(
    val team: String, val teamName: String, val map: String, val mapName: String, val side: String, val phase: String,
    val bounds: List<Double>, val outline: List<String>, val cell: Double, val frame: Frame, val callouts: List<Place>,
    val maps: List<MapCount>, val games: List<GameInfo>, val patches: String,
    val rounds: Int, val roundsWon: Int, val openingWon: Int, val openingConverted: Int,
    val pistolWon: Int, val pistols: Int, val bonusWon: Int, val bonus: Int, val traded: Int, val deaths: Int,
    val buys: List<BuyLine>, val wonBy: List<Share>, val lostBy: List<Share>, val rifles: List<Share>,
    val setups: List<Setup>, val operator: List<OpPlayer>, val opSpots: List<OpSpot>,
    val sites: List<Site>, val postPlant: List<List<Float>>, val players: List<PlayerLine>, val comps: List<Comp>,
    val icons: Map<String, String>, val report: List<Finding>,
)

/** Turns a team's games into a scouting view for one map, side and phase. */
class Analysis(private val data: Data, private val all: List<SeriesRec>) {
    private val ref = Reference.instance

    private val agentNames = runCatching {
        Data.csv(java.io.File(data.dir, "meta/characters.csv")).filter { it["title"] == "val" }
            .associate { it["character_id"]!! to it["name"]!! }
    }.getOrDefault(emptyMap())

    /** The agent's in-game name ("KAY/O", "Viper"). */
    fun agent(id: String) = ref.agent(id)?.name ?: (agentNames[id] ?: id).replaceFirstChar { it.uppercase() }

    fun role(id: String) = ref.agent(id)?.role ?: ""

    fun mapName(id: String) = ref.map(id)?.name ?: id.replaceFirstChar { it.uppercase() }

    fun weapon(id: String) = ref.weapon(id)?.name ?: id.replaceFirstChar { it.uppercase() }

    fun mapsOf(team: String): List<MapCount> =
        all.flatMap { it.games }.filter { g -> g.teams.any { it.id == team } }
            .groupingBy { it.map }.eachCount().map { MapCount(it.key, mapName(it.key), it.value) }
            .sortedByDescending { it.games }

    /** The scouting view of [team] on [map]; [last] keeps only the most recent maps played (0 = all of them). */
    fun scout(team: String, map: String, attack: Boolean, phase: Phase, last: Int = 0): Scout {
        val games = all.flatMap { s -> s.games.map { s.id to it } }
            .filter { (_, g) -> g.map == map && g.teams.any { it.id == team } }
            .sortedBy { it.second.startedAt }
            .let { if (last > 0) it.takeLast(last) else it }
        val teamName = games.lastOrNull()?.second?.teams?.firstOrNull { it.id == team }?.name?.trim()
            ?: data.teams.firstOrNull { it.id == team }?.name ?: team
        val players = HashMap<String, PlayerRec>()
        games.forEach { (_, g) -> g.players.forEach { players[it.id] = it } }
        fun mine(pid: String) = players[pid]?.team == team
        fun name(pid: String) = players[pid]?.name ?: pid
        // A player's agent in each game (players change agents between maps).
        val agentIn = HashMap<String, String>()
        games.forEach { (_, g) -> g.players.forEach { agentIn["${g.id}|${it.id}"] = it.agent } }
        fun mostPlayed(ids: List<String>) = ids.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key ?: "?"
        val places = Places(ref.map(map))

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

        // Trades: a death is traded when a teammate kills the killer within 5 s.
        var deaths = 0
        var traded = 0
        for ((_, _, r) in rounds) for (k in r.kills) {
            if (!mine(k.v) || mine(k.k)) continue
            deaths++
            if (r.kills.any { it.v == k.k && mine(it.k) && it.t >= k.t && it.t - k.t <= TRADE_MS }) traded++
        }

        // Economy: the team's loadout value when the buy phase ended, in the usual bands.
        fun kind(r: RoundRec): String {
            if (r.n == 1 || r.n == 13) return "Pistol"
            if (r.n > 24) return "Overtime"
            val value = r.buys.filter { mine(it.p) }.sumOf { it.value }
            return when {
                r.buys.none { mine(it.p) } -> "Unknown"
                value < 5_000 -> "Eco"
                value < 10_000 -> "Semi-eco"
                value < 20_000 -> "Semi-buy"
                else -> "Full buy"
            }
        }

        val kinds = rounds.associate { it.third to kind(it.third) }
        val buys = BUY_KINDS.map { k ->
            val rs = rounds.filter { kinds[it.third] == k }
            BuyLine(k, rs.size, rs.count { it.third.winner == team })
        }.filter { it.rounds > 0 }
        val pistols = rounds.filter { kinds[it.third] == "Pistol" }
        val bonus = pistols.filter { it.third.winner == team }.mapNotNull { (_, g, r) ->
            g.rounds.firstOrNull { it.n == r.n + 1 }
        }
        val rifleBuys = rounds.flatMap { (_, _, r) -> r.buys.filter { mine(it.p) } }.mapNotNull { it.gun }
            .filter { ref.weapon(it)?.cls == "Rifle" || it == "operator" || ref.weapon(it)?.cls == "Sniper" }
        val rifles = shares(rifleBuys.map { weapon(it) }, rifleBuys.size).take(4)

        // How the rounds ended.
        val wonBy = shares(rounds.filter { it.third.winner == team }.mapNotNull { winType(it.third.win) }, roundsWon)
        val lostBy = shares(
            rounds.filter { it.third.winner != null && it.third.winner != team }.mapNotNull { winType(it.third.win) },
            rounds.size - roundsWon,
        )

        // Utility setups: casts by this team in the phase, grouped by caster, ability, place and aim.
        class Cluster(val pid: String, val ability: String, val slot: String?) {
            val casts = ArrayList<Pair<Cast, Int>>()   // cast, round key
            val agents = ArrayList<String>()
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
        rounds.forEachIndexed { key, (_, g, r) ->
            for (c in r.casts) {
                if (!mine(c.p) || !phase.has(c.t, r.plant?.t)) continue
                val home = clusters.firstOrNull { it.pid == c.p && it.ability == c.ability && it.fits(c) }
                val cl = home ?: Cluster(c.p, c.ability, c.slot).also { clusters.add(it) }
                cl.add(c, key)
                agentIn["${g.id}|${c.p}"]?.let { cl.agents.add(it) }
            }
        }
        val setups = clusters
            .map { it to it.casts.map { c -> c.second }.toSet().size }
            .filter { it.second >= 2 }
            .sortedWith(compareByDescending<Pair<Cluster, Int>> { it.second }.thenByDescending { it.first.casts.size })
            .take(MAX_SETUPS)
            .mapIndexed { i, (cl, nRounds) ->
                val len = hypot(cl.ax, cl.ay)
                val ax = if (len > 0.2f) cl.ax / len else null
                val ay = if (len > 0.2f) cl.ay / len else null
                val agentId = mostPlayed(cl.agents)
                val ab = ref.ability(agentId, cl.ability)
                Setup(
                    i + 1,
                    name(cl.pid),
                    agent(agentId),
                    role(agentId),
                    ab?.name ?: titled(cl.ability),
                    ab?.key ?: "",
                    cl.slot == "ULTIMATE" || ab?.key == "X",
                    cl.x,
                    cl.y,
                    ax,
                    ay,
                    places.at(cl.x, cl.y),
                    places.toward(cl.x, cl.y, ax, ay),
                    nRounds,
                    rounds.size,
                    cl.casts.size,
                    cl.casts.map { it.first.t }.sorted()[cl.casts.size / 2],
                    cl.casts.map { listOf(it.first.x, it.first.y) },
                )
            }

        // Operator: who buys it, where it gets kills, where it is lost.
        val opPlayers = players.values.filter { it.team == team }.mapNotNull { p ->
            val held = rounds.filter { p.id in it.third.operators }
            val kills = rounds.flatMap { (_, _, r) -> r.kills.filter { it.k == p.id && it.weapon == "operator" } }
            if (held.isEmpty() && kills.isEmpty()) return@mapNotNull null
            val died = held.mapNotNull { (_, _, r) -> r.kills.firstOrNull { it.v == p.id } }
            val agentId =
                mostPlayed(rounds.filter { (_, _, r) -> p.id in r.operators || r.kills.any { it.k == p.id && it.weapon == "operator" } }
                    .mapNotNull { (_, g, _) -> agentIn["${g.id}|${p.id}"] })
            OpPlayer(
                p.name, agent(agentId), held.size, rounds.size, kills.size, kills.count { it.first }, died.size,
                shares(died.mapNotNull { places.at(it.vx, it.vy) }, died.size).firstOrNull(),
                kills.map { listOf(it.kx, it.ky, it.vx, it.vy) }, died.map { listOf(it.vx, it.vy) }, kills.map { it.t },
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
            val x = s.map { it.kx }.average().toFloat()
            val y = s.map { it.ky }.average().toFloat()
            OpSpot(
                i + 1,
                x,
                y,
                places.at(x, y),
                s.size,
                s.count { it.first },
                s.map { it.vx }.average().toFloat(),
                s.map { it.vy }.average().toFloat(),
                shares(s.mapNotNull { places.at(it.vx, it.vy) }, s.size).firstOrNull()?.name,
                s.count { it.t < EARLY_MS },
            )
        }

        // Bomb sites, named from the map's site callouts (the feed itself has no site letters).
        val siteRefs: List<Triple<String, Float, Float>> = places.sites.map {
            Triple(it.n.substringBefore(' '), it.x.toFloat(), it.y.toFloat())
        }.ifEmpty { fallbackSites(map) }

        fun siteOf(x: Float, y: Float) =
            siteRefs.indices.minByOrNull { hypot(siteRefs[it].second - x, siteRefs[it].third - y) } ?: 0

        val planted = rounds.filter { it.third.plant != null }
        val myPlants = if (attack) planted else emptyList()
        val sites = siteRefs.mapIndexed { i, (letter, x, y) ->
            val here = planted.filter { siteOf(it.third.plant!!.x, it.third.plant!!.y) == i }
            val holds = if (attack) here.flatMap { (_, _, r) -> r.plant!!.alive.filter { mine(it.p) } } else emptyList()
            Site(
                i + 1, letter, "$letter Site", x, y,
                if (attack) here.size else 0,
                if (myPlants.isEmpty()) 0 else (100.0 * here.size / myPlants.size).roundToInt(),
                if (attack) here.count { it.third.winner == team } else 0,
                shares(holds.mapNotNull { places.at(it.x, it.y) }, holds.size).take(3),
                if (attack) 0 else here.size,
                if (attack) 0 else here.count { it.third.win == "bombDefused" && it.third.winner == team },
                if (attack) 0 else here.count { it.third.winner == team },
            )
        }
        val postPlant = if (!attack) emptyList() else myPlants.flatMap { (_, _, r) ->
            r.plant!!.alive.filter { mine(it.p) }.map { listOf(it.x, it.y) }
        }

        // Players: the usual box-score numbers, on this map and side only.
        val lines = players.values.filter { it.team == team }.map { it.id }.distinct().mapNotNull { pid ->
            val mineRounds = rounds.filter { (_, g, _) -> g.players.any { it.id == pid } }
            if (mineRounds.isEmpty()) return@mapNotNull null
            var k = 0
            var d = 0
            var a = 0
            var dmg = 0
            var head = 0
            var hits = 0
            var fk = 0
            var fd = 0
            var kast = 0
            val gunKills = ArrayList<String>()
            for ((_, _, r) in mineRounds) {
                val mk = r.kills.filter { it.k == pid && !mine(it.v) }
                val death = r.kills.firstOrNull { it.v == pid }
                k += mk.size
                if (death != null) d++
                a += r.kills.count { pid in it.assists && !mine(it.v) }
                r.hits.firstOrNull { it.p == pid }
                    ?.let { dmg += it.dmg; head += it.head; hits += it.head + it.body + it.legs }
                val first = r.kills.minByOrNull { it.t }
                if (first?.k == pid) fk++
                if (first?.v == pid) fd++
                val tradedDeath = death != null && r.kills.any {
                    it.v == death.k && mine(it.k) && it.t >= death.t && it.t - death.t <= TRADE_MS
                }
                if (mk.isNotEmpty() || r.kills.any { pid in it.assists } || death == null || tradedDeath) kast++
                mk.filter { it.weapon != "unknown" }.forEach { gunKills.add(weapon(it.weapon)) }
            }
            val agentGames = games.mapNotNull { (_, g) -> g.players.firstOrNull { it.id == pid }?.agent }
            val n = mineRounds.size
            PlayerLine(
                name(pid), shares(agentGames.map { agent(it) }, agentGames.size),
                role(agentGames.groupingBy { it }.eachCount().maxByOrNull { it.value }?.key ?: ""), n, k, d, a,
                (dmg.toDouble() / n).roundToInt(), pct(head, hits), pct(kast, n), fk, fd,
                shares(gunKills, gunKills.size).take(3), mineRounds.count { pid in it.third.operators },
            )
        }.sortedByDescending { it.kills.toDouble() / maxOf(1, it.deaths) }

        // Compositions: the five agents each game, with the map result.
        val compOf = games.associate { (_, g) ->
            g.id to g.players.filter { it.team == team }.map { agent(it.agent) }
                .sortedWith(compareBy({ roleOrder(it) }, { it }))
        }
        val comps = games.groupBy { compOf[it.second.id]!! }.map { (agents, gs) ->
            Comp(agents, gs.size, gs.count { (_, g) -> wonGame(g, team) })
        }.sortedByDescending { it.games }.take(5)
        val icons = (players.values.map { it.agent } + games.flatMap { (_, g) -> g.players.map { it.agent } })
            .distinct().mapNotNull { id -> ref.agent(id)?.let { agent(id) to it.icon } }.toMap()

        // The map: the official minimap's frame, or (no reference) the outline's bounds.
        val bounds = games.firstOrNull()?.second?.bounds ?: listOf(0.0, 0.0, 1.0, 1.0)
        val outline = outline(map, bounds)
        val mref = ref.map(map)
        val frame = if (mref != null) Frame(mref.minimap, mref.xMul, mref.yMul, mref.xAdd, mref.yAdd) else {
            val span = maxOf(bounds[2] - bounds[0], bounds[3] - bounds[1])
            Frame(null, 1 / span, -1 / span, -bounds[1] / span, bounds[2] / span)
        }

        val gameInfos = games.map { (sid, g) ->
            val opp = g.teams.firstOrNull { it.id != team }
            val mineWon = g.rounds.count { it.winner == team }
            val theirs = g.rounds.count { it.winner != null && it.winner != team }
            GameInfo(
                sid, data.events[sid]?.first ?: "", g.startedAt.take(10), opp?.name?.trim() ?: "?", "$mineWon–$theirs",
                wonGame(g, team), g.patch ?: "", compOf[g.id]!!,
            )
        }
        val patchList = games.mapNotNull { it.second.patch }.distinct().sortedWith(compareBy({ patchKey(it) }))
        val patches = when (patchList.size) {
            0 -> ""
            1 -> "patch ${patchList[0]}"
            else -> "patches ${patchList.first()}–${patchList.last()}"
        }

        val sideWord = if (attack) "attack" else "defense"
        val s = Scout(
            team, teamName, map, mapName(map), sideWord, phase.name, bounds, outline.first, outline.second, frame,
            mref?.callouts.orEmpty().map { Place(it.n, it.x, it.y) }, mapsOf(team), gameInfos, patches,
            rounds.size, roundsWon, openingWon, openingConverted,
            pistols.count { it.third.winner == team }, pistols.size, bonus.count { it.winner == team }, bonus.size,
            traded, deaths, buys, wonBy, lostBy, rifles, setups, opPlayers, opSpots, sites, postPlant, lines, comps,
            icons, emptyList(),
        )
        return s.copy(report = report(s, phase, attack))
    }

    private fun wonGame(g: GameRec, team: String): Boolean {
        val mine = g.rounds.count { it.winner == team }
        val theirs = g.rounds.count { it.winner != null && it.winner != team }
        return g.winner == team || (g.winner == null && mine > theirs)
    }

    private fun roleOrder(agentName: String): Int {
        val role = ref.agents.values.firstOrNull { it.name == agentName }?.role
        return ROLES.indexOf(role).let { if (it < 0) ROLES.size else it }
    }

    private fun patchKey(p: String) =
        p.split('.').map { it.toIntOrNull() ?: 0 }.let { it.getOrElse(0) { 0 } * 1000 + it.getOrElse(1) { 0 } }

    private fun titled(id: String) = id.split('-').joinToString(" ") { it.replaceFirstChar { c -> c.uppercase() } }

    /** Counts of each name, most common first, as shares of [of]. */
    private fun shares(names: List<String>, of: Int): List<Share> =
        names.groupingBy { it }.eachCount().entries.sortedByDescending { it.value }
            .map { Share(it.key, it.value, pct(it.value, of)) }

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

    /** For a map with no reference data: sites from k-means on every plant, numbered instead of lettered. */
    private fun fallbackSites(map: String): List<Triple<String, Float, Float>> {
        val points = all.flatMap { it.games }.filter { it.map == map }.flatMap { g -> g.rounds.mapNotNull { it.plant } }
            .map { it.x to it.y }
        val k = if (map in THREE_SITES) 3 else 2
        if (points.size < k) return emptyList()
        val cs = mutableListOf(points.first())
        fun nearest(p: Pair<Float, Float>) =
            cs.indices.minBy { hypot(cs[it].first - p.first, cs[it].second - p.second) }
        while (cs.size < k) cs.add(points.maxBy { p -> cs.minOf { hypot(it.first - p.first, it.second - p.second) } })
        repeat(20) {
            val groups = points.groupBy { nearest(it) }
            for (i in cs.indices) groups[i]?.let { g ->
                cs[i] = g.map { it.first }.average().toFloat() to g.map { it.second }.average().toFloat()
            }
        }
        return cs.mapIndexed { i, c -> Triple("${i + 1}", c.first, c.second) }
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

    private fun report(s: Scout, phase: Phase, attack: Boolean): List<Finding> {
        val out = ArrayList<Finding>()
        val team = s.teamName
        val side = s.side
        val n = s.rounds
        if (n == 0) return listOf(Finding("record", "No $side rounds for $team on ${s.mapName} in the loaded matches."))
        val maps = count(s.games.size, "map")
        out += Finding(
            "record",
            "$team on ${s.mapName} $side: won ${s.roundsWon} of $n rounds (${pct(s.roundsWon, n)}%) over $maps" +
                    (if (s.patches.isNotEmpty()) ", ${s.patches}." else "."),
        )
        if (s.pistols > 0) {
            val bonus =
                if (s.bonus > 0) " After a pistol win they won the next round ${s.bonusWon} of ${s.bonus} times." else ""
            out += Finding("economy", "Pistol rounds: won ${s.pistolWon} of ${s.pistols}.$bonus")
        }
        val full = s.buys.firstOrNull { it.kind == "Full buy" }
        val light = s.buys.filter { it.kind == "Eco" || it.kind == "Semi-eco" || it.kind == "Semi-buy" }
        if (full != null && full.rounds >= 5) {
            val lightRounds = light.sumOf { it.rounds }
            val lightWon = light.sumOf { it.won }
            out += Finding(
                "economy",
                "Full buys: won ${full.won} of ${full.rounds} (${pct(full.won, full.rounds)}%)." +
                        (if (lightRounds > 0) " Eco and force buys: won $lightWon of $lightRounds (${
                            pct(
                                lightWon,
                                lightRounds
                            )
                        }%)." else ""),
            )
        }
        if (n >= 5) out += Finding(
            "opening",
            "Opening duels: they get the first kill in ${s.openingWon} of $n rounds (${pct(s.openingWon, n)}%) and " +
                    "convert ${pct(s.openingConverted, s.openingWon)}% of those into a round win." +
                    (if (s.deaths >= 10) " ${pct(s.traded, s.deaths)}% of their deaths are traded within 5 s." else ""),
        )
        s.players.firstOrNull { it.rounds >= 10 }?.let { p ->
            val agent = p.agents.firstOrNull()?.name ?: ""
            out += Finding(
                "player",
                "Highest K/D: ${p.player} ($agent), ${kd(p.kills, p.deaths)}, ${p.adr} damage a round, " +
                        "${p.firstKills} first kills and ${p.firstDeaths} first deaths in ${p.rounds} rounds.",
            )
        }
        s.players.filter { it.rounds >= 10 }.maxByOrNull { it.firstKills + it.firstDeaths }?.let { p ->
            val duels = p.firstKills + p.firstDeaths
            if (duels >= 5) out += Finding(
                "player",
                "${p.player} takes the most opening duels: ${count(duels, "duel")} in ${p.rounds} rounds, " +
                        "won ${p.firstKills} (${pct(p.firstKills, duels)}%).",
            )
        }
        for (u in s.setups.take(4)) {
            val from = u.from?.let { " from $it" } ?: " from marker ${u.id}"
            val toward = u.toward?.let { ", aimed toward $it" } ?: ""
            val t = if (u.medianT < LIVE_MS) "set before the round goes live" else "at about ${u.medianT / 1000} s"
            val key = if (u.key.isNotEmpty()) " (${u.key})" else ""
            out += Finding(
                "setup",
                "${u.player} (${u.agent}) uses ${u.ability}$key$from$toward in ${u.rounds} of ${u.ofRounds} rounds " +
                        "(${pct(u.rounds, u.ofRounds)}%), $t. Marker ${u.id}.",
                u.id,
            )
        }
        if (s.setups.isEmpty()) out += Finding("setup", "No utility in this phase repeats in two or more rounds.")
        if (phase != Phase.All && phase != Phase.Buy && s.setups.size < 3) {
            out += Finding(
                "hint",
                "Try “Whole round” or “Buy phase” to see utility placed outside ${phase.label.lowercase()}."
            )
        }
        val op = s.operator.firstOrNull { it.rounds > 0 }
        if (op != null) {
            val spot = s.opSpots.firstOrNull()
            val most = spot?.let {
                val at = it.at?.let { a -> " at $a" } ?: ""
                val victims = it.victimsAt?.let { v -> ", mostly onto $v" } ?: ""
                " Most Operator kills (${it.kills}) come from spot O${it.id}$at$victims, ${it.early} of them in the first 20 s."
            } ?: ""
            val lost = op.lostAt?.takeIf { op.diedHolding >= 3 }?.let { " (most often at ${it.name}, ${it.n})" } ?: ""
            out += Finding(
                "operator",
                "${op.player} (${op.agent}) has the Operator in ${op.rounds} of ${op.ofRounds} rounds " +
                        "(${pct(op.rounds, op.ofRounds)}%): ${
                            count(
                                op.kills,
                                "kill"
                            )
                        } with it, ${op.openingKills} of them " +
                        "opening kills; died holding it ${
                            count(
                                op.diedHolding,
                                "time"
                            )
                        }$lost." + timing(op.killTimes) + most,
                spot?.id,
            )
        } else out += Finding("operator", "No Operator buys by $team on ${s.mapName} $side in the loaded matches.")
        if (attack) {
            val total = s.sites.sumOf { it.plants }
            if (total > 0) {
                val parts = s.sites.sortedByDescending { it.plants }.filter { it.plants > 0 }.joinToString("; ") {
                    "${it.label} ${it.plants} (${it.share}%), won ${it.wonAfter} (${pct(it.wonAfter, it.plants)}%)"
                }
                out += Finding("plants", "Plants: $total in $n attack rounds. $parts.")
                for (site in s.sites.sortedByDescending { it.plants }.take(2)) {
                    if (site.plants < 5 || site.holds.isEmpty()) continue
                    val holds = site.holds.joinToString(", ") { "${it.name} (${it.pct}%)" }
                    out += Finding("plants", "After planting ${site.label}, they hold from $holds.")
                }
            }
        } else {
            val faced = s.sites.sumOf { it.faced }
            if (faced > 0) {
                val parts = s.sites.sortedByDescending { it.faced }.filter { it.faced > 0 }.joinToString("; ") {
                    "${it.label} ${it.faced} plants, retook ${it.retaken} (${pct(it.retaken, it.faced)}%)"
                }
                val won = s.sites.sumOf { it.retaken }
                out += Finding(
                    "plants",
                    "Retakes: opponents planted in $faced of $n rounds; they defused $won (${
                        pct(
                            won,
                            faced
                        )
                    }%). $parts."
                )
            }
        }
        if (s.wonBy.isNotEmpty() || s.lostBy.isNotEmpty()) {
            fun list(xs: List<Share>) = xs.joinToString(", ") { "${it.name.lowercase()} ${it.n}" }
            out += Finding("rounds", "Rounds won by ${list(s.wonBy)}. Lost by ${list(s.lostBy)}.")
        }
        s.comps.firstOrNull()?.let { c ->
            out += Finding(
                "comp",
                "Most played composition: ${c.agents.joinToString(", ")} (${count(c.games, "map")}, " +
                        "${c.won}–${c.games - c.won}).",
            )
        }
        return out
    }

    companion object {
        const val PLACE_CM = 450f
        const val AIM_DEG = 25.0
        const val OP_SPOT_CM = 600f
        const val MAX_SETUPS = 15
        const val TRADE_MS = 5_000
        val THREE_SITES = setOf("haven", "lotus")
        val BUY_KINDS = listOf("Pistol", "Eco", "Semi-eco", "Semi-buy", "Full buy", "Overtime")
        val ROLES = listOf("Duelist", "Initiator", "Controller", "Sentinel")

        fun winType(w: String?) = when (w) {
            "opponentEliminated" -> "Elimination"
            "bombExploded" -> "Spike detonated"
            "bombDefused" -> "Spike defused"
            "timeExpired" -> "Time ran out"
            else -> null
        }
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

fun pct(a: Int, b: Int) = if (b == 0) 0 else (100.0 * a / b).roundToInt()

/** "1.24". */
fun kd(k: Int, d: Int) = if (d == 0) "$k.00" else "%.2f".format(java.util.Locale.ROOT, k.toDouble() / d)

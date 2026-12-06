package setpiece

import com.github.luben.zstd.ZstdInputStream
import kotlinx.serialization.json.*
import java.io.File
import java.time.Instant

/** Streams one series (GRID feed + ability supplement) straight from the .zst files and builds compact records. */
object Extract {

    private class Aim(val x: Float, val y: Float, val ax: Float?, val ay: Float?, val slot: String?)

    private class RoundBuild(val n: Int, val attackers: String) {
        var liveAt: Long? = null
        var startedAt: Long = 0
        var winner: String? = null
        val casts = ArrayList<Cast>()
        val kills = ArrayList<Kill>()
        var plant: Plant? = null
        val operators = ArrayList<String>()
        var win: String? = null
        var buys: List<Buy> = emptyList()
        val hits = LinkedHashMap<String, IntArray>()   // player -> damage, head, body, leg hits
        var defuse: Defuse? = null
        fun t(at: Long) = (at - (liveAt ?: (startedAt + 30_000))).toInt()
        fun build() = RoundRec(
            n, attackers, winner, casts.toList(), kills.toList(), plant, operators.toList(), win, buys,
            hits.map { (p, h) -> Hits(p, h[0], h[1], h[2], h[3]) }, defuse,
        )
    }

    private class GameBuild(
        val id: String, val map: String, val bounds: List<Double>, val startedAt: String, val patch: String?,
    ) {
        val teams = LinkedHashMap<String, String>()
        val players = LinkedHashMap<String, PlayerRec>()
        val rounds = LinkedHashMap<Int, RoundBuild>()
        var winner: String? = null
        fun build() = GameRec(
            id, map, bounds, startedAt, teams.map { TeamRec(it.key, it.value) }, players.values.toList(),
            rounds.values.map { it.build() }, winner, patch,
        )
    }

    fun lines(f: File): Sequence<String> = sequence {
        ZstdInputStream(f.inputStream().buffered(1 shl 16)).reader(Charsets.UTF_8).buffered(1 shl 16).use { r ->
            while (true) yield(r.readLine() ?: break)
        }
    }

    private fun JsonElement?.obj() = this as? JsonObject
    private fun JsonElement?.arr() = this as? JsonArray
    private fun JsonElement?.str() = (this as? JsonPrimitive)?.contentOrNull
    private fun JsonElement?.num() = (this as? JsonPrimitive)?.doubleOrNull
    private fun JsonObject.pos(): Pair<Float, Float>? {
        val p = this["position"].obj() ?: return null
        return Pair((p["x"].num() ?: return null).toFloat(), (p["y"].num() ?: return null).toFloat())
    }

    private fun supplement(f: File): Map<String, Aim> {
        if (!f.exists()) return emptyMap()
        val out = HashMap<String, Aim>()
        for (line in lines(f)) {
            val o = Json.parseToJsonElement(line).jsonObject
            val id = o["grid_event_id"].str() ?: continue
            val quality = o["quality"].str()
            val frame: JsonObject? = when (quality) {
                "gap_exceeded" -> listOfNotNull(o["frame_before"].obj(), o["frame_after"].obj())
                    .minByOrNull { kotlin.math.abs(it["offset_ms"].num() ?: 1e9) }

                "missing_both" -> null
                else -> o["interpolated"].obj()
            }
            if (frame == null) continue
            val p = frame["position"].obj() ?: continue
            val v = frame["view"].obj()
            var ax = v?.get("x").num()
            var ay = v?.get("y").num()
            if (ax != null && ay != null) {
                val len = kotlin.math.sqrt(ax * ax + ay * ay)
                if (len > 1e-3) {
                    ax /= len; ay /= len
                } else {
                    ax = null; ay = null
                }
            }
            out[id] = Aim(
                p["x"].num()!!.toFloat(), p["y"].num()!!.toFloat(), ax?.toFloat(), ay?.toFloat(), o["slot"].str(),
            )
        }
        return out
    }

    fun series(dataDir: File, sid: String): SeriesRec {
        val aims = supplement(File(dataDir, "val-ability-supplements/$sid.jsonl.zst"))
        val games = LinkedHashMap<String, GameBuild>()
        val rolledBack = HashSet<String>()
        var cur: GameBuild? = null
        var round: RoundBuild? = null

        fun gameFrom(state: JsonObject?): JsonObject? {
            val id = cur?.id ?: return null
            return state?.get("games").arr()?.firstOrNull { it.obj()?.get("id").str() == id }.obj()
        }

        fun playersOf(game: JsonObject): Sequence<Pair<String, JsonObject>> = sequence {
            for (t in game["teams"].arr().orEmpty()) {
                val team = t.obj() ?: continue
                val tid = team["id"].str() ?: continue
                for (p in team["players"].arr().orEmpty()) p.obj()?.let { yield(tid to it) }
            }
        }

        for (line in lines(File(dataDir, "val/events_${sid}_grid.jsonl.zst"))) {
            val env = Json.parseToJsonElement(line).jsonObject
            val at = env["occurredAt"].str()?.let { Instant.parse(it).toEpochMilli() } ?: continue
            for (e in env["events"].arr().orEmpty()) {
                val o = e.obj() ?: continue
                val type = o["type"].str() ?: continue
                val actor = o["actor"].obj() ?: JsonObject(emptyMap())
                val target = o["target"].obj() ?: JsonObject(emptyMap())
                if (type.endsWith("-!started-game")) {
                    target["id"].str()?.let { rolledBack.add(it) }
                    continue
                }
                when (type) {
                    "game-started-round" -> {
                        val st = actor["state"].obj() ?: continue
                        val gid = st["id"].str() ?: continue
                        val g = games.getOrPut(gid) {
                            val map = st["map"].obj()
                            val b = map?.get("bounds").obj()
                            val min = b?.get("min").obj()
                            val max = b?.get("max").obj()
                            GameBuild(
                                gid, map?.get("name").str() ?: "unknown",
                                listOf(
                                    min?.get("x").num() ?: 0.0,
                                    min?.get("y").num() ?: 0.0,
                                    max?.get("x").num() ?: 0.0,
                                    max?.get("y").num() ?: 0.0
                                ),
                                st["startedAt"].str() ?: env["occurredAt"].str()!!,
                                st["titleVersion"].obj()?.get("name").str(),
                            )
                        }
                        cur = g
                        var attackers: String? = null
                        for (t in st["teams"].arr().orEmpty()) {
                            val team = t.obj() ?: continue
                            val tid = team["id"].str() ?: continue
                            g.teams[tid] = team["name"].str() ?: tid
                            if (team["side"].str() == "attacker") attackers = tid
                            for (p in team["players"].arr().orEmpty()) {
                                val po = p.obj() ?: continue
                                val pid = po["id"].str() ?: continue
                                val agent = po["character"].obj()?.get("id").str() ?: "unknown"
                                g.players[pid] = PlayerRec(pid, po["name"].str() ?: pid, tid, agent)
                            }
                        }
                        val n = actor["stateDelta"].obj()?.get("segments").arr()?.firstOrNull().obj()
                            ?.get("sequenceNumber")?.jsonPrimitive?.intOrNull ?: (g.rounds.size + 1)
                        round = RoundBuild(n, attackers ?: "").also { it.startedAt = at; g.rounds[n] = it }
                    }

                    "round-ended-freezetime" -> {
                        val r = round ?: continue
                        r.liveAt = at
                        val game = gameFrom(o["seriesState"].obj()) ?: continue
                        val buys = ArrayList<Buy>()
                        for ((_, p) in playersOf(game)) {
                            val pid = p["id"].str() ?: continue
                            val items = p["inventory"].obj()?.get("items").arr().orEmpty()
                                .mapNotNull { it.obj()?.get("id").str() }
                            if ("operator" in items) r.operators.add(pid)
                            val gun = items.mapNotNull { Reference.instance.weapon(it)?.let { w -> it to w } }
                                .filter { it.second.cls != "Melee" }.maxByOrNull { it.second.cost }?.first
                            buys.add(
                                Buy(
                                    pid, p["loadoutValue"].num()?.toInt() ?: 0, p["money"].num()?.toInt() ?: 0, gun,
                                    p["currentArmor"].num()?.toInt() ?: 0,
                                ),
                            )
                        }
                        r.buys = buys
                    }

                    "player-used-ability" -> {
                        val r = round ?: continue
                        val pid = actor["id"].str() ?: continue
                        val ability = target["id"].str() ?: continue
                        val aim = aims[o["id"].str()]
                        val p = actor["state"].obj()?.get("game").obj()?.pos()
                        val x = aim?.x ?: p?.first ?: continue
                        val y = aim?.y ?: p?.second ?: continue
                        r.casts.add(Cast(r.t(at), pid, ability, aim?.slot, x, y, aim?.ax, aim?.ay))
                    }

                    "player-killed-player" -> {
                        val r = round ?: continue
                        val ks = actor["state"].obj()
                        val vs = target["state"].obj()
                        val kp = ks?.get("game").obj()?.pos() ?: continue
                        val vp = vs?.get("game").obj()?.pos() ?: continue
                        val delta = actor["stateDelta"].obj()
                        val weapon = delta?.get("game").obj()?.get("weaponKills").obj()?.keys?.firstOrNull()
                            ?: delta?.get("round").obj()?.get("weaponKills").obj()?.keys?.firstOrNull() ?: "unknown"
                        val first = delta?.get("round").obj()?.get("firstKill")?.jsonPrimitive?.booleanOrNull == true
                        val assists = delta?.get("round").obj()?.get("killAssistsReceivedFromPlayer").arr().orEmpty()
                            .mapNotNull { it.obj()?.get("playerId").str() }
                        r.kills.add(
                            Kill(
                                r.t(at), actor["id"].str()!!, kp.first, kp.second, target["id"].str()!!,
                                vp.first, vp.second, weapon, first, assists,
                            ),
                        )
                    }

                    "player-damaged-player" -> {
                        val r = round ?: continue
                        val pid = actor["id"].str() ?: continue
                        val targets = actor["stateDelta"].obj()?.get("round").obj()?.get("damageDealtTargets").arr()
                        for (t in targets.orEmpty()) {
                            val to = t.obj() ?: continue
                            val enemy = to["damageTypes"].arr().orEmpty().map { it.obj() }
                                .firstOrNull { it?.get("type").str() == "enemyDamage" } ?: continue
                            val h = r.hits.getOrPut(pid) { IntArray(4) }
                            h[0] += enemy["damageAmount"].num()?.toInt() ?: 0
                            val n = enemy["occurrenceCount"].num()?.toInt() ?: 1
                            when (to["target"].obj()?.get("name").str()) {
                                "head" -> h[1] += n
                                "body" -> h[2] += n
                                "leg" -> h[3] += n
                            }
                        }
                    }

                    "player-completed-defuseBomb" -> {
                        val r = round ?: continue
                        val pid = actor["id"].str() ?: continue
                        val p = actor["state"].obj()?.get("game").obj()?.pos() ?: continue
                        r.defuse = Defuse(r.t(at), pid, p.first, p.second)
                    }

                    "player-completed-plantBomb" -> {
                        val r = round ?: continue
                        val pid = actor["id"].str() ?: continue
                        val p = actor["state"].obj()?.get("game").obj()?.pos() ?: continue
                        val alive = ArrayList<Pos>()
                        gameFrom(o["seriesState"].obj())?.let { game ->
                            for ((_, pl) in playersOf(game)) {
                                if (pl["alive"]?.jsonPrimitive?.booleanOrNull != true) continue
                                val pp = pl.pos() ?: continue
                                alive.add(Pos(pl["id"].str()!!, pp.first, pp.second))
                            }
                        }
                        r.plant = Plant(r.t(at), pid, p.first, p.second, alive)
                    }

                    "team-won-round" -> round?.let { r ->
                        r.winner = actor["id"].str()
                        r.win = actor["stateDelta"].obj()?.get("round").obj()?.get("winType").str()
                    }

                    "team-won-game" -> cur?.winner = actor["id"].str()
                }
            }
        }
        val kept = games.values.filter { it.id !in rolledBack && it.rounds.isNotEmpty() }.map { it.build() }
        return SeriesRec(sid, kept, RECORD_VERSION)
    }
}

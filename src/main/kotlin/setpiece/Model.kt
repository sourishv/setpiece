package setpiece

import kotlinx.serialization.Serializable

/*
 * Compact records extracted from one GRID series feed and its ability supplement.
 * They are derived from the licensed data, so they live only in the local cache/ folder and are never committed.
 * Positions are in game units (cm), in the game's world x/y frame. Times are milliseconds after the round's
 * freeze time ended (negative = during the buy phase).
 */

/** Bump when the records gain fields, so caches written by an older version are read again from the data files. */
const val RECORD_VERSION = 2

@Serializable
data class SeriesRec(val id: String, val games: List<GameRec>, val v: Int = 0)

@Serializable
data class GameRec(
    val id: String,
    val map: String,
    val bounds: List<Double>,          // minX, minY, maxX, maxY
    val startedAt: String,
    val teams: List<TeamRec>,
    val players: List<PlayerRec>,
    val rounds: List<RoundRec>,
    val winner: String? = null,
    val patch: String? = null,         // game version, e.g. "10.04"
)

@Serializable
data class TeamRec(val id: String, val name: String)

@Serializable
data class PlayerRec(val id: String, val name: String, val team: String, val agent: String)

@Serializable
data class RoundRec(
    val n: Int,
    val attackers: String,             // team id on attack this round
    val winner: String? = null,
    val casts: List<Cast> = emptyList(),
    val kills: List<Kill> = emptyList(),
    val plant: Plant? = null,
    val operators: List<String> = emptyList(),   // player ids holding an Operator when the round went live
    val win: String? = null,           // how it was won: opponentEliminated, bombExploded, bombDefused, timeExpired
    val buys: List<Buy> = emptyList(), // every player's loadout when the buy phase ended
    val hits: List<Hits> = emptyList(),// damage each player dealt to enemies this round
    val defuse: Defuse? = null,
)

@Serializable
data class Cast(
    val t: Int,
    val p: String,
    val ability: String,
    val slot: String? = null,
    val x: Float,
    val y: Float,
    val ax: Float? = null,             // aim direction (unit vector, 2D part) from the supplement
    val ay: Float? = null,
)

@Serializable
data class Kill(
    val t: Int,
    val k: String,
    val kx: Float,
    val ky: Float,
    val v: String,
    val vx: Float,
    val vy: Float,
    val weapon: String,
    val first: Boolean,
    val assists: List<String> = emptyList(),
)

@Serializable
data class Plant(val t: Int, val p: String, val x: Float, val y: Float, val alive: List<Pos> = emptyList())

@Serializable
data class Pos(val p: String, val x: Float, val y: Float)

/** A player's loadout when the buy phase ended: its value, credits left, best gun and armor. */
@Serializable
data class Buy(val p: String, val value: Int, val money: Int, val gun: String? = null, val armor: Int = 0)

/** Damage a player dealt to enemies in one round, and how many hits landed on the head, body and legs. */
@Serializable
data class Hits(val p: String, val dmg: Int, val head: Int, val body: Int, val legs: Int)

@Serializable
data class Defuse(val t: Int, val p: String, val x: Float, val y: Float)

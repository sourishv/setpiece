package setpiece

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlin.math.acos
import kotlin.math.hypot

/*
 * VALORANT reference data: map callouts and minimap transforms, agent roles and ability names, weapon classes and
 * prices. Built by tools/reference.mjs from valorant-api.com (Riot's game data). GRID positions are in the game's own
 * world coordinates, so a callout's position can be compared with them directly.
 */

@Serializable
data class Callout(val n: String, val x: Int, val y: Int)

@Serializable
data class MapRef(
    val name: String, val minimap: String,
    val xMul: Double, val yMul: Double, val xAdd: Double, val yAdd: Double,
    val callouts: List<Callout>,
)

@Serializable
data class AbilityRef(val name: String, val key: String)

@Serializable
data class AgentRef(val name: String, val role: String, val icon: String, val abilities: Map<String, AbilityRef>)

@Serializable
data class WeaponRef(val name: String, val cls: String, val cost: Int)

@Serializable
data class Reference(
    val source: String, val built: String,
    val maps: Map<String, MapRef>, val agents: Map<String, AgentRef>, val weapons: Map<String, WeaponRef>,
) {
    fun map(id: String): MapRef? = maps[id.lowercase()]
    fun agent(id: String): AgentRef? = agents[id.lowercase()]
    fun weapon(id: String): WeaponRef? = weapons[id.lowercase().replace("'", "")]

    /** The ability's in-game name and key (C, Q, E or X), from the agent's kit or, failing that, any agent's. */
    fun ability(agent: String, id: String): AbilityRef? {
        val key = id.lowercase().replace("'", "")
        return agent(agent)?.abilities?.get(key) ?: agents.values.firstNotNullOfOrNull { it.abilities[key] }
    }

    companion object {
        val instance: Reference by lazy {
            val text =
                Reference::class.java.getResourceAsStream("/reference.json")!!.readBytes().toString(Charsets.UTF_8)
            Json { ignoreUnknownKeys = true }.decodeFromString(serializer(), text)
        }
    }
}

/** Names places on one map by their callouts. */
class Places(ref: MapRef?) {
    private val callouts = ref?.callouts.orEmpty()
    val sites: List<Callout> = callouts.filter { it.n.endsWith(" Site") }.sortedBy { it.n }

    /** The callout nearest to a world point (the map is split into the regions closest to each callout). */
    fun at(x: Float, y: Float): String? = callouts.minByOrNull { hypot(it.x - x, it.y - y) }?.n

    /**
     * The callout an aim direction points at: among callouts 8 to 45 m away within 22° of the aim, the one closest
     * to the line of aim. Null when nothing lines up (or there is no aim).
     */
    fun toward(x: Float, y: Float, ax: Float?, ay: Float?): String? {
        if (ax == null || ay == null) return null
        val here = at(x, y)
        return callouts.asSequence().filter { it.n != here }.mapNotNull { c ->
            val dx = c.x - x
            val dy = c.y - y
            val d = hypot(dx, dy)
            if (d < 800 || d > 4500) return@mapNotNull null
            val cos = ((dx * ax + dy * ay) / d).coerceIn(-1f, 1f)
            val deg = Math.toDegrees(acos(cos.toDouble()))
            if (deg > 22) null else c to deg + d / 1000.0   // prefer the straightest, then the nearer
        }.minByOrNull { it.second }?.first?.n
    }
}

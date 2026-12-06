package setpiece

import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicInteger

/** One row of meta/games.csv: a map played in a series. */
data class GameRow(
    val seriesId: String, val gameId: String, val map: String, val startedAt: String,
    val team1: String, val team1Name: String, val team2: String, val team2Name: String,
    val winner: String, val valid: Boolean,
)

data class TeamRow(val id: String, val name: String, val seriesCount: Int, val events: String)

/**
 * The local data clone (read only) and Setpiece's cache of compact records derived from it.
 * The clone lives outside this project: STL_DATA_DIR, or ../stl-hackathon-2026-grid-starter by default.
 * The cache is ./cache, or SETPIECE_CACHE (the demo recording uses an empty one to show a first read).
 */
class Data(
    val dir: File = File(System.getenv("STL_DATA_DIR") ?: "../stl-hackathon-2026-grid-starter"),
    private val cacheDir: File = File(System.getenv("SETPIECE_CACHE") ?: "cache"),
) {
    private val json = Json { ignoreUnknownKeys = true }

    init {
        require(File(dir, "val/series.csv").exists()) {
            "GRID data not found at ${dir.absolutePath}. Clone https://github.com/cloud9esports/stl-hackathon-2026-grid-starter " +
                    "next to this project, or set STL_DATA_DIR."
        }
    }

    val events: Map<String, Pair<String, String>> by lazy {   // series id -> (event, scheduled start)
        csv(File(dir, "val/series.csv")).associate { it["series_id"]!! to Pair(it["event"]!!, it["scheduled_start"]!!) }
    }

    val games: List<GameRow> by lazy {
        csv(File(dir, "meta/games.csv")).filter { it["title"] == "val" }.map {
            GameRow(
                it["series_id"]!!, it["game_id"]!!, it["map"]!!, it["started_at"]!!,
                it["team1_id"]!!, it["team1_name"]!!.trim(), it["team2_id"]!!, it["team2_name"]!!.trim(),
                it["winner_team_id"]!!, it["session_valid"]?.lowercase() != "false",
            )
        }
    }

    val teams: List<TeamRow> by lazy {
        csv(File(dir, "meta/teams.csv")).filter { it["title"] == "val" }.map {
            TeamRow(it["team_id"]!!, it["name"]!!.trim(), it["series_count"]?.toIntOrNull() ?: 0, it["events"] ?: "")
        }.sortedByDescending { it.seriesCount }
    }

    fun seriesOf(teamId: String): List<String> =
        games.filter { it.valid && (it.team1 == teamId || it.team2 == teamId) }.map { it.seriesId }.distinct()

    /** Reads a series from the cache, extracting it from the .zst files first if needed. */
    fun series(sid: String): SeriesRec {
        val cached = File(cacheDir, "$sid.json")
        val src = File(dir, "val/events_${sid}_grid.jsonl.zst")
        if (cached.exists() && cached.lastModified() >= src.lastModified()) {
            runCatching { json.decodeFromString(SeriesRec.serializer(), cached.readText()) }.getOrNull()
                ?.takeIf { it.v == RECORD_VERSION }?.let { return it }
        }
        val rec = Extract.series(dir, sid)
        cacheDir.mkdirs()
        val tmp = File(cacheDir, "$sid.json.tmp")
        tmp.writeText(json.encodeToString(SeriesRec.serializer(), rec))
        tmp.renameTo(cached) || run { cached.delete(); tmp.renameTo(cached) }
        return rec
    }

    /** Whether a series is in the cache from this version (an older cache file is read again from the data). */
    fun isCached(sid: String): Boolean {
        val f = File(cacheDir, "$sid.json")
        if (!f.exists()) return false
        // The version field is written last; read only the end of the file instead of parsing it all.
        val tail =
            f.inputStream().use { s -> s.skip(maxOf(0, f.length() - 32)); s.readBytes() }.toString(Charsets.UTF_8)
        return tail.contains("\"v\":$RECORD_VERSION}")
    }

    /** Loads many series in parallel; [progress] gets (done, total). */
    fun load(ids: List<String>, progress: (Int, Int) -> Unit = { _, _ -> }): List<SeriesRec> {
        val pool = Executors.newFixedThreadPool(Runtime.getRuntime().availableProcessors().coerceIn(2, 12))
        val done = AtomicInteger()
        try {
            val futures: List<Future<SeriesRec?>> = ids.map { sid ->
                pool.submit<SeriesRec?> {
                    val r = runCatching { series(sid) }.onFailure { System.err.println("series $sid: $it") }.getOrNull()
                    progress(done.incrementAndGet(), ids.size)
                    r
                }
            }
            return futures.mapNotNull { it.get() }
        } finally {
            pool.shutdown()
        }
    }

    companion object {
        /** Minimal RFC 4180 reader: quoted fields, doubled quotes, commas and newlines inside quotes. */
        fun csv(f: File): List<Map<String, String>> {
            val text = f.readText(Charsets.UTF_8).removePrefix("﻿")
            val rows = ArrayList<List<String>>()
            var row = ArrayList<String>()
            val cell = StringBuilder()
            var quoted = false
            var i = 0
            while (i < text.length) {
                val c = text[i]
                if (quoted) {
                    if (c == '"') {
                        if (i + 1 < text.length && text[i + 1] == '"') {
                            cell.append('"'); i++
                        } else quoted = false
                    } else cell.append(c)
                } else when (c) {
                    '"' -> quoted = true
                    ',' -> {
                        row.add(cell.toString()); cell.clear()
                    }

                    '\r' -> {}
                    '\n' -> {
                        row.add(cell.toString()); cell.clear(); rows.add(row); row = ArrayList()
                    }

                    else -> cell.append(c)
                }
                i++
            }
            if (cell.isNotEmpty() || row.isNotEmpty()) {
                row.add(cell.toString()); rows.add(row)
            }
            val head = rows.firstOrNull() ?: return emptyList()
            return rows.drop(1).filter { it.size > 1 }
                .map { r -> head.indices.associate { head[it] to r.getOrElse(it) { "" } } }
        }
    }
}

package setpiece

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.awt.Desktop
import java.net.InetSocketAddress
import java.net.URI
import java.net.URLDecoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

@Serializable
data class TeamInfo(val id: String, val name: String, val series: Int, val cached: Int, val events: String)

@Serializable
data class Progress(val team: String, val done: Int, val total: Int, val ready: Boolean, val error: String? = null)

/**
 * A local web app on 127.0.0.1: the browser shows the scouting view, and every number comes from the GRID data clone
 * on this machine. Nothing is sent anywhere else.
 */
/** The team the page opens on when its address names none: Cloud9, the hackathon's host team. */
const val DEFAULT_TEAM = "79"

class Server(private val data: Data, private val port: Int) {
    private val json = Json { encodeDefaults = true }
    private val loaded = ConcurrentHashMap<String, SeriesRec>()
    private val progress = ConcurrentHashMap<String, Progress>()
    private val loader = Executors.newSingleThreadExecutor()

    /** Finished scouting views, so switching back and forth between filters is instant. Cleared when a team loads. */
    private val views = ConcurrentHashMap<String, String>()
    private val prefetched = ConcurrentHashMap.newKeySet<String>()
    private val prefetcher = Executors.newSingleThreadExecutor { r ->
        Thread(r, "prefetch").apply { isDaemon = true; priority = Thread.MIN_PRIORITY }
    }

    @Volatile
    private var analysis: Analysis = Analysis(data, emptyList())

    fun start(open: Boolean) {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", port), 0)
        server.executor = Executors.newFixedThreadPool(4)
        server.createContext("/") { ex -> handle(ex) }
        server.start()
        // Cloud9 is the opponent the page opens on: start reading it now, before the browser asks.
        if (data.seriesOf(DEFAULT_TEAM).isNotEmpty()) load(DEFAULT_TEAM)
        val url = "http://127.0.0.1:$port/"
        println("Setpiece is running at $url  (data: ${data.dir.canonicalPath})")
        println("Press Ctrl+C to stop.")
        if (open) runCatching { if (Desktop.isDesktopSupported()) Desktop.getDesktop().browse(URI(url)) }
    }

    private fun handle(ex: HttpExchange) {
        try {
            val path = ex.requestURI.path
            val q = query(ex.requestURI.rawQuery)
            when {
                path == "/api/teams" -> send(ex, json.encodeToString(teams()))
                path == "/api/load" -> send(ex, json.encodeToString(Progress.serializer(), load(q["team"] ?: "")))
                path == "/api/scout" -> {
                    val team = q["team"] ?: error("team?")
                    val p = progress[team]
                    if (p == null || !p.ready) return send(ex, "{\"error\":\"not loaded\"}", 409)
                    val map = q["map"] ?: analysis.mapsOf(team).firstOrNull()?.map ?: error("no maps for team $team")
                    val phase = runCatching { Phase.valueOf(q["phase"] ?: "All") }.getOrDefault(Phase.All)
                    val attack = q["side"] != "defense"
                    val last = q["last"]?.toIntOrNull()?.coerceAtLeast(0) ?: 0
                    send(ex, view(team, map, attack, phase, last))
                    prefetch(team, map, last)
                }

                path.startsWith("/api/") -> send(ex, "{\"error\":\"unknown\"}", 404)
                else -> static(ex, if (path == "/") "index.html" else path.removePrefix("/"))
            }
        } catch (e: Exception) {
            send(ex, json.encodeToString(mapOf("error" to (e.message ?: e.toString()))), 500)
        }
    }

    private fun view(team: String, map: String, attack: Boolean, phase: Phase, last: Int): String {
        val a = analysis   // the key names this analysis, so a view finished after a newer team loads is never served
        return views.getOrPut("${System.identityHashCode(a)}|$team|$map|$attack|$phase|$last") {
            json.encodeToString(Scout.serializer(), a.scout(team, map, attack, phase, last))
        }
    }

    /** Works out the other sides and phases of a map in the background, so the next click is answered at once. */
    private fun prefetch(team: String, map: String, last: Int) {
        if (!prefetched.add("$team|$map|$last")) return
        prefetcher.submit {
            for (attack in listOf(true, false)) for (phase in Phase.entries) runCatching {
                view(
                    team,
                    map,
                    attack,
                    phase,
                    last
                )
            }
        }
    }

    private fun teams(): List<TeamInfo> = data.teams.filter { it.seriesCount > 0 }.map { t ->
        val ids = data.seriesOf(t.id)
        TeamInfo(t.id, t.name, ids.size, ids.count { data.isCached(it) }, t.events)
    }.filter { it.series > 0 }

    /** Starts loading a team's series in the background (extracting any that aren't cached yet). */
    private fun load(team: String): Progress {
        progress[team]?.let { return it }
        val ids = data.seriesOf(team)
        val start = Progress(team, 0, ids.size, false)
        if (progress.putIfAbsent(team, start) != null) return progress[team]!!
        val done = AtomicInteger()
        loader.submit {
            try {
                val todo = ids.filter { !loaded.containsKey(it) }
                done.set(ids.size - todo.size)
                data.load(todo) { _, _ -> progress[team] = Progress(team, done.incrementAndGet(), ids.size, false) }
                    .forEach { loaded[it.id] = it }
                analysis = Analysis(data, loaded.values.sortedBy { it.id })
                views.clear()
                prefetched.clear()
                progress[team] = Progress(team, ids.size, ids.size, true)
            } catch (e: Exception) {
                progress[team] = Progress(team, done.get(), ids.size, false, e.message ?: e.toString())
            }
        }
        return start
    }

    private fun static(ex: HttpExchange, name: String) {
        if (name.contains("..")) return send(ex, "no", 400)
        val bytes = javaClass.getResourceAsStream("/web/$name")?.readBytes() ?: return send(ex, "not found", 404)
        val type = when (name.substringAfterLast('.')) {
            "html" -> "text/html; charset=utf-8"
            "js" -> "text/javascript; charset=utf-8"
            "css" -> "text/css; charset=utf-8"
            "svg" -> "image/svg+xml"
            else -> "application/octet-stream"
        }
        ex.responseHeaders.add("Content-Type", type)
        ex.responseHeaders.add("Cache-Control", "no-store")
        ex.sendResponseHeaders(200, bytes.size.toLong())
        ex.responseBody.use { it.write(bytes) }
    }

    private fun send(ex: HttpExchange, body: String, code: Int = 200) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        ex.responseHeaders.add("Content-Type", "application/json; charset=utf-8")
        ex.responseHeaders.add("Cache-Control", "no-store")
        ex.sendResponseHeaders(code, bytes.size.toLong())
        ex.responseBody.use { it.write(bytes) }
    }

    private fun query(raw: String?): Map<String, String> =
        raw.orEmpty().split('&').filter { it.contains('=') }.associate {
            val (k, v) = it.split('=', limit = 2)
            URLDecoder.decode(k, Charsets.UTF_8) to URLDecoder.decode(v, Charsets.UTF_8)
        }
}

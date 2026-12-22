package com.moningi.oneballatatime.planner

import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

data class PlannerEvent(val id: String, val kind: String, val blockId: String?, val dueAt: Long,
    val expiresAt: Long, val lateUntil: Long, val title: String, val body: String)

data class PlannerSnapshot(val generatedAt: Long, val zone: String, val quietStart: Int,
    val quietEnd: Int, val events: List<PlannerEvent>) {
    fun isQuiet(now: Long): Boolean {
        val time = Instant.ofEpochMilli(now).atZone(ZoneId.of(zone))
        val minute = time.hour * 60 + time.minute
        return if (quietStart == quietEnd) false else if (quietStart < quietEnd)
            minute >= quietStart && minute < quietEnd else minute >= quietStart || minute < quietEnd
    }

    companion object {
        fun parse(raw: String, now: Long = System.currentTimeMillis()): PlannerSnapshot? = runCatching {
            require(raw.length <= 160_000)
            val root = JSONObject(raw)
            require(root.getInt("version") == 1)
            val generated = root.getLong("generatedAt")
            require(generated in (now - 5 * 60_000)..(now + 5 * 60_000))
            val zone = root.getString("timeZone").also { ZoneId.of(it) }
            val quietStart = root.getInt("quietStart").also { require(it in 0..1439) }
            val quietEnd = root.getInt("quietEnd").also { require(it in 0..1439) }
            val list = root.getJSONArray("events"); require(list.length() <= 252)
            val ids = mutableSetOf<String>()
            fun text(value: String, max: Int): String {
                require(value.isNotBlank() && value.length <= max && value.none { it.code < 32 || it.code == 127 })
                return value
            }
            val events = (0 until list.length()).map { i ->
                val e = list.getJSONObject(i)
                val id = text(e.getString("id"), 180); require(ids.add(id))
                val kind = e.getString("kind"); require(kind in setOf("block", "summary"))
                val blockId = if (e.isNull("blockId")) null else text(e.getString("blockId"), 100)
                require((kind == "block") == (blockId != null))
                val due = e.getLong("dueAt"); val expires = e.getLong("expiresAt"); val late = e.getLong("lateUntil")
                require(due in (now - 13 * 60 * 60_000)..(now + 2 * 86_400_000))
                require(expires > due && expires <= due + 13 * 60 * 60_000 && late in due..expires)
                PlannerEvent(id, kind, blockId, due, expires, late, text(e.getString("title"), 160), text(e.getString("body"), 300))
            }
            PlannerSnapshot(generated, zone, quietStart, quietEnd, events)
        }.getOrNull()
    }
}

object PlannerDelivery {
    fun nextAt(event: PlannerEvent, delivered: Boolean, snooze: Long?, now: Long): Long? {
        if (event.expiresAt <= now) return null
        if (snooze != null) return snooze.takeIf { it < event.expiresAt }
        if (delivered || event.lateUntil <= now) return null
        return event.dueAt
    }
}

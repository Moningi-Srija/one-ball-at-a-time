package com.moningi.oneballatatime.planner

import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId

data class PlannerEvent(val id: String, val kind: String, val blockId: String?, val dueAt: Long,
    val expiresAt: Long, val lateUntil: Long, val title: String, val body: String, val taskId: String? = null) {
    val targetTab: String get() = when (kind) {
        "cp-reading" -> "cp-notebook"
        "pending-tasks", "waiting-task" -> "board"
        "spending-limit" -> "expenses-day"
        else -> "goal-calendar"
    }
    val actionLabel: String get() = when (kind) {
        "cp-reading" -> "Read one idea"
        "pending-tasks" -> "See my Top 5"
        "waiting-task" -> "Take it up"
        "spending-limit" -> "See today’s spending"
        "block" -> "Open block"
        else -> "Open planner"
    }
}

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
            val version = root.getInt("version"); require(version in 1..2)
            val generated = root.getLong("generatedAt")
            require(generated in (now - 5 * 60_000)..(now + 5 * 60_000))
            val zone = root.getString("timeZone").also { ZoneId.of(it) }
            val quietStart = root.getInt("quietStart").also { require(it in 0..1439) }
            val quietEnd = root.getInt("quietEnd").also { require(it in 0..1439) }
            val list = root.getJSONArray("events"); require(list.length() <= if (version == 1) 252 else 260)
            val ids = mutableSetOf<String>()
            fun text(value: String, max: Int): String {
                require(value.isNotBlank() && value.length <= max && value.none { it.code < 32 || it.code == 127 })
                return value
            }
            val events = (0 until list.length()).map { i ->
                val e = list.getJSONObject(i)
                val id = text(e.getString("id"), 180); require(ids.add(id))
                val kind = e.getString("kind")
                require(kind in if (version == 1) setOf("block", "summary") else setOf("block", "summary", "cp-reading", "pending-tasks", "waiting-task", "spending-limit"))
                val blockId = if (e.isNull("blockId")) null else text(e.getString("blockId"), 100)
                require((kind == "block") == (blockId != null))
                val taskId = if (e.isNull("taskId")) null else text(e.getString("taskId"), 100)
                require((kind == "waiting-task") == (taskId != null))
                val due = e.getLong("dueAt"); val expires = e.getLong("expiresAt"); val late = e.getLong("lateUntil")
                if (kind == "spending-limit") require(due <= generated)
                require(due in (now - 13 * 60 * 60_000)..(now + 2 * 86_400_000))
                require(expires > due && expires <= due + 13 * 60 * 60_000 && late in due..expires)
                PlannerEvent(id, kind, blockId, due, expires, late, text(e.getString("title"), 160), text(e.getString("body"), 300), taskId)
            }
            PlannerSnapshot(generated, zone, quietStart, quietEnd, events)
        }.getOrNull()
    }
}

object PlannerDelivery {
    fun nextAt(event: PlannerEvent, delivered: Boolean, snooze: Long?, now: Long): Long? {
        if (event.expiresAt <= now) return null
        if (snooze != null && event.kind == "block") return snooze.takeIf { it < event.expiresAt }
        if (delivered || event.lateUntil <= now) return null
        // A spending event means the threshold is already reached. Small server
        // clock skew must not keep rescheduling a freshly generated "now" event.
        return if (event.kind == "spending-limit") minOf(event.dueAt, now) else event.dueAt
    }
}

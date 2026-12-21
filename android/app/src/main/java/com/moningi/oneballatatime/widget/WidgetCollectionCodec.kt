package com.moningi.oneballatatime.widget

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

/** Strict display-only protocol. Never serialize API objects or their private note/history fields. */
internal object WidgetCollectionCodec {
  private val uuid = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

  fun syncedAt(json: JSONObject, generatedAt: Long): Long = integer(json, "syncedAt", 1, generatedAt)

  private fun integer(json: JSONObject, field: String, min: Long, max: Long): Long {
    val value = (json.opt(field) as? Number)?.toDouble() ?: error("Missing $field")
    if (!value.isFinite() || value < min || value > max || value != value.toLong().toDouble()) error("Invalid $field")
    return value.toLong()
  }

  private fun text(json: JSONObject, field: String, max: Int, empty: Boolean = false, multiline: Boolean = false): String {
    val value = (json.opt(field) as? String)?.trim() ?: error("Missing $field")
    if ((!empty && value.isEmpty()) || value.codePointCount(0, value.length) > max || value.codePoints().anyMatch {
      (it < 32 && !(multiline && it == 10)) || it in 127..159 || it in 0xD800..0xDFFF
    }) error("Invalid $field")
    return value
  }

  private fun date(json: JSONObject): String = text(json, "dateKey", 10).also {
    if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(it)) error("Invalid date")
    LocalDate.parse(it)
  }

  private fun items(json: JSONObject, max: Int): List<JSONObject> {
    val array = json.optJSONArray("items") ?: error("Missing items")
    if (array.length() > max) error("Too many items")
    return List(array.length()) { array.optJSONObject(it) ?: error("Invalid item") }
  }

  fun progress(json: JSONObject, generatedAt: Long): WidgetCollection<ProgressSnapshot> {
    val seen = mutableSetOf<String>()
    return WidgetCollection(syncedAt(json, generatedAt), items(json, 100).map {
      val id = text(it, "id", 36)
      if (!uuid.matches(id) || !seen.add(id)) error("Invalid tracker ID")
      fun quantity(key: String): Double {
        val value = (it.opt(key) as? Number)?.toDouble() ?: error("Missing quantity")
        if (!value.isFinite() || value < 0 || value > 1e9) error("Invalid quantity")
        return value
      }
      val current = quantity("current")
      val target = quantity("target")
      if (target <= 0) error("Invalid target")
      val style = text(it, "style", 4)
      if (style !in listOf("bar", "ring")) error("Invalid style")
      ProgressSnapshot(id, text(it, "title", 120), text(it, "unit", 40, empty = true), current, target, style)
    })
  }

  fun notes(json: JSONObject, generatedAt: Long): WidgetCollection<PhilNoteSnapshot> {
    val seen = mutableSetOf<String>()
    return WidgetCollection(syncedAt(json, generatedAt), items(json, 30).map {
      val id = text(it, "id", 100)
      if (!seen.add(id)) error("Duplicate note")
      PhilNoteSnapshot(id, text(it, "text", 1000, multiline = true))
    })
  }

  fun study(json: JSONObject, generatedAt: Long): StudyPlanSnapshot {
    val total = integer(json, "total", 0, 1000).toInt()
    val completed = integer(json, "completed", 0, total.toLong()).toInt()
    val rows = items(json, 5).map {
      StudyGoalSnapshot(text(it, "title", 160), it.opt("completed") as? Boolean ?: error("Invalid completion"))
    }
    if (rows.size != minOf(total, 5) || rows.count { it.completed } > completed || rows.count { !it.completed } > total - completed) error("Invalid checklist counts")
    return StudyPlanSnapshot(syncedAt(json, generatedAt), date(json), total, completed, rows)
  }

  fun focus(json: JSONObject, generatedAt: Long) = FocusTodaySnapshot(syncedAt(json, generatedAt), date(json),
    integer(json, "seconds", 0, 1_000_000_000_000), integer(json, "count", 0, 1_000_000).toInt())

  fun expenses(json: JSONObject, generatedAt: Long): ExpenseTotalsSnapshot {
    fun total(key: String): ExpensePeriodSnapshot {
      val value = json.optJSONObject(key) ?: error("Missing expense total")
      val paise = integer(value, "paise", 0, 9_007_199_254_740_991)
      val count = integer(value, "count", 0, 1_000_000).toInt()
      if ((count == 0) != (paise == 0L)) error("Inconsistent expense total")
      return ExpensePeriodSnapshot(paise, count)
    }
    val result = ExpenseTotalsSnapshot(syncedAt(json, generatedAt), date(json), total("day"), total("week"), total("month"), total("all"))
    for (part in listOf(result.day, result.week, result.month)) {
      if (part.paise > result.all.paise || part.count > result.all.count) error("Invalid expense period")
    }
    return result
  }

  fun write(snapshot: WidgetSnapshot, root: JSONObject) {
    snapshot.progress?.let { collection ->
      root.put("progress", JSONObject().put("syncedAt", collection.syncedAt).put("items", JSONArray().also { array ->
        collection.items.forEach { array.put(JSONObject().put("id", it.id).put("title", it.title).put("unit", it.unit)
          .put("current", it.current).put("target", it.target).put("style", it.style)) }
      }))
    }
    snapshot.philNotes?.let { collection ->
      root.put("philNotes", JSONObject().put("syncedAt", collection.syncedAt).put("items", JSONArray().also { array ->
        collection.items.forEach { array.put(JSONObject().put("id", it.id).put("text", it.text)) }
      }))
    }
    snapshot.studyPlan?.let { plan ->
      root.put("studyPlan", JSONObject().put("syncedAt", plan.syncedAt).put("dateKey", plan.dateKey)
        .put("total", plan.total).put("completed", plan.completed).put("items", JSONArray().also { array ->
          plan.items.forEach { array.put(JSONObject().put("title", it.title).put("completed", it.completed)) }
        }))
    }
    snapshot.focusToday?.let {
      root.put("focusToday", JSONObject().put("syncedAt", it.syncedAt).put("dateKey", it.dateKey).put("seconds", it.seconds).put("count", it.count))
    }
    snapshot.expenses?.let { totals ->
      val json = JSONObject().put("syncedAt", totals.syncedAt).put("dateKey", totals.dateKey)
      for (period in listOf("day", "week", "month", "all")) {
        val value = totals.period(period)
        json.put(period, JSONObject().put("paise", value.paise).put("count", value.count))
      }
      root.put("expenses", json)
    }
  }
}

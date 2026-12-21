package com.moningi.oneballatatime.widget

import android.annotation.SuppressLint
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.util.Locale

/** SharedPreferences-backed storage for the widget's sanitized foreground snapshot. */
@SuppressLint("UseKtx")
object WidgetStore {
  private const val PREFS_NAME = "one_ball_widget"
  private const val KEY_SNAPSHOT = "snapshot_v1"
  private const val MODE_PREFIX = "mode_"
  private const val COUNTDOWN_PREFIX = "countdown_"
  private const val THEME_PREFIX = "theme_"
  private const val HIDE_TITLE_PREFIX = "hide_title_"
  private const val PROGRESS_PREFIX = "progress_"
  private const val PROGRESS_STYLE_PREFIX = "progress_style_"
  private const val NOTE_OFFSET_PREFIX = "note_offset_"

  private const val MAX_COUNTDOWNS = 100
  // Fits all bounded collections together, including 30 full Unicode reminders.
  private const val MAX_SNAPSHOT_CHARS = 262_144
  private const val MAX_ID_LENGTH = 100
  private const val MAX_TITLE_LENGTH = 120
  private const val MAX_TASK_TITLE_LENGTH = 240
  private const val MAX_INTENTION_LENGTH = 140
  private const val MAX_EMOJI_LENGTH = 32
  private const val MAX_TIME_ZONE_LENGTH = 80
  private const val MAX_DATE_KEY_LENGTH = 32
  private const val MAX_EPOCH_MILLIS = 253_402_300_799_000L // 9999-12-31T23:59:59Z
  private val hexColor = Regex("^#[0-9a-fA-F]{6}$")
  private val dateKey = Regex("^\\d{4}-\\d{2}-\\d{2}$")
  private val supportedStyles = setOf("ball-ring", "court-grid", "clean-bar")

  /**
   * Parses and stores a sanitized widget-only snapshot.
   *
   * Returning false leaves the last valid snapshot intact. Unknown JSON fields (including task
   * notes and credentials) are never persisted; only the typed display projections are retained.
   */
  fun saveSnapshot(context: Context, rawJson: String): Boolean {
    val parsed = parseSnapshot(rawJson) ?: return false
    return preferences(context).edit().putString(KEY_SNAPSHOT, serializeSnapshot(parsed)).commit()
  }

  fun readSnapshot(context: Context): WidgetSnapshot? {
    val raw = preferences(context).getString(KEY_SNAPSHOT, null) ?: return null
    return parseSnapshot(raw)
  }

  /** Clear private display data on session expiry without removing placed widget settings. */
  fun clearSnapshot(context: Context): Boolean = preferences(context).edit().remove(KEY_SNAPSHOT).commit()

  internal fun isClearMessage(rawJson: String): Boolean = rawJson.length <= 128 && runCatching {
    val json = JSONObject(rawJson)
    json.length() == 1 && json.opt("type") == "clear"
  }.getOrDefault(false)

  fun saveConfiguration(context: Context, appWidgetId: Int, configuration: WidgetConfiguration) {
    preferences(context)
      .edit()
      .putString(MODE_PREFIX + appWidgetId, configuration.mode.name)
      .putString(COUNTDOWN_PREFIX + appWidgetId, configuration.countdownId?.take(MAX_ID_LENGTH))
      .putString(THEME_PREFIX + appWidgetId, configuration.theme.name)
      .putBoolean(HIDE_TITLE_PREFIX + appWidgetId, configuration.hideCountdownTitle)
      .putString(PROGRESS_PREFIX + appWidgetId, configuration.progressId)
      .putString(PROGRESS_STYLE_PREFIX + appWidgetId, configuration.progressStyle)
      .apply()
  }

  fun readConfiguration(context: Context, appWidgetId: Int, fixedMode: WidgetMode? = null): WidgetConfiguration {
    val prefs = preferences(context)
    return WidgetConfiguration(
      mode = parseMode(prefs.getString(MODE_PREFIX + appWidgetId, null), fixedMode),
      countdownId = prefs.getString(COUNTDOWN_PREFIX + appWidgetId, null),
      theme = prefs.getString(THEME_PREFIX + appWidgetId, null).toEnumOrDefault(WidgetTheme.NOTEBOOK),
      hideCountdownTitle = prefs.getBoolean(HIDE_TITLE_PREFIX + appWidgetId, false),
      progressId = prefs.getString(PROGRESS_PREFIX + appWidgetId, null),
      progressStyle = prefs.getString(PROGRESS_STYLE_PREFIX + appWidgetId, "ring").takeIf { it == "bar" } ?: "ring",
    )
  }

  /** New widgets use task-first mode; existing explicit score/countdown choices stay intact. */
  internal fun parseMode(savedMode: String?, fixedMode: WidgetMode? = null): WidgetMode =
    fixedMode ?: savedMode.toEnumOrDefault(WidgetConfiguration().mode)

  fun deleteConfiguration(context: Context, appWidgetId: Int) {
    preferences(context)
      .edit()
      .remove(MODE_PREFIX + appWidgetId)
      .remove(COUNTDOWN_PREFIX + appWidgetId)
      .remove(THEME_PREFIX + appWidgetId)
      .remove(HIDE_TITLE_PREFIX + appWidgetId)
      .remove(PROGRESS_PREFIX + appWidgetId)
      .remove(PROGRESS_STYLE_PREFIX + appWidgetId)
      .remove(NOTE_OFFSET_PREFIX + appWidgetId)
      .apply()
  }

  internal fun parseSnapshot(rawJson: String): WidgetSnapshot? =
    if (rawJson.length > MAX_SNAPSHOT_CHARS) {
      null
    } else {
      runCatching {
        val root = JSONObject(rawJson)
        val now = System.currentTimeMillis()
        val generatedAt = root.safeEpoch("generatedAt", now)
        val timeZone = root.optString("timeZone", "").trim().take(MAX_TIME_ZONE_LENGTH)
        val todayJson = root.optJSONObject("today") ?: error("Missing today snapshot")
        val countdownArray = root.optJSONArray("countdowns") ?: error("Missing countdown list")
        val today = parseToday(todayJson) ?: error("Invalid today snapshot")
        val countdowns = parseCountdowns(countdownArray)
        WidgetSnapshot(
          generatedAt = generatedAt,
          timeZone = timeZone,
          today = today,
          countdowns = countdowns,
          frog = if (root.has("frog") && !root.isNull("frog")) {
            parseFrog(root.optJSONObject("frog") ?: error("Invalid frog snapshot"))
          } else null,
          frogSupported = root.has("frog"),
          workingOn = if (root.has("workingOn") && !root.isNull("workingOn")) {
            parseWorkingOn(root.optJSONObject("workingOn") ?: error("Invalid current task snapshot"), generatedAt)
          } else null,
          workingOnSupported = root.has("workingOn"),
          dailyIntention = if (root.has("dailyIntention")) {
            parseDailyIntention(root.optJSONObject("dailyIntention") ?: error("Invalid daily intention"))
          } else null,
          topFive = if (root.has("topFive")) {
            parseTopFive(root.optJSONObject("topFive") ?: error("Invalid Top 5"), generatedAt)
          } else null,
          progress = root.optionalObject("progress")?.let { WidgetCollectionCodec.progress(it, generatedAt) },
          philNotes = root.optionalObject("philNotes")?.let { WidgetCollectionCodec.notes(it, generatedAt) },
          studyPlan = root.optionalObject("studyPlan")?.let { WidgetCollectionCodec.study(it, generatedAt) },
          focusToday = root.optionalObject("focusToday")?.let { WidgetCollectionCodec.focus(it, generatedAt) },
          expenses = root.optionalObject("expenses")?.let { WidgetCollectionCodec.expenses(it, generatedAt) },
        )
      }
      .getOrNull()
    }

  private fun parseFrog(json: JSONObject): FrogSnapshot {
    val day = json.opt("dateKey") as? String ?: error("Missing frog day")
    if (!dateKey.matches(day)) error("Invalid frog day")
    LocalDate.parse(day)
    val title = parseTaskTitle(json)
    val completed = json.opt("completed") as? Boolean ?: error("Invalid frog completion")
    return FrogSnapshot(day, title, completed)
  }

  private fun parseDailyIntention(json: JSONObject): DailyIntentionSnapshot {
    val day = json.opt("dateKey") as? String ?: error("Missing intention day")
    if (!dateKey.matches(day)) error("Invalid intention day")
    LocalDate.parse(day)
    val text = json.opt("text") as? String ?: error("Missing intention text")
    if (text.codePointCount(0, text.length) > MAX_INTENTION_LENGTH || text.codePoints().anyMatch {
        it < 32 || it in 127..159 || it == 0x2028 || it == 0x2029 || it in 0xD800..0xDFFF
      }) error("Invalid intention text")
    return DailyIntentionSnapshot(day, text.trim())
  }

  private fun parseTopFive(json: JSONObject, generatedAt: Long): TopFiveSnapshot {
    val syncedAt = WidgetCollectionCodec.syncedAt(json, generatedAt)
    val tasks = json.optJSONArray("tasks") ?: error("Missing Top 5 tasks")
    if (tasks.length() > 5) error("Too many Top 5 tasks")
    return TopFiveSnapshot(syncedAt, List(tasks.length()) { index ->
      val task = tasks.optJSONObject(index) ?: error("Invalid Top 5 task")
      TopFiveTaskSnapshot(parseTaskTitle(task), task.opt("started") as? Boolean ?: error("Invalid task status"))
    })
  }

  private fun parseWorkingOn(json: JSONObject, generatedAt: Long): WorkingOnSnapshot {
    val title = parseTaskTitle(json)
    val startedAt = (json.opt("startedAt") as? Number)?.toDouble() ?: error("Missing task start")
    if (!startedAt.isFinite() || startedAt <= 0 || startedAt > generatedAt ||
      startedAt > MAX_EPOCH_MILLIS || startedAt != startedAt.toLong().toDouble()) error("Invalid task start")
    val paused = json.opt("paused") as? Boolean ?: error("Missing focus pause state")
    return WorkingOnSnapshot(title, startedAt.toLong(), paused)
  }

  private fun parseTaskTitle(json: JSONObject): String {
    val title = (json.opt("title") as? String)?.trim() ?: error("Missing task title")
    if (title.isBlank() || title.codePointCount(0, title.length) > MAX_TASK_TITLE_LENGTH) error("Invalid task title")
    return title
  }

  private fun parseToday(json: JSONObject): TodaySnapshot? {
    val parsedDateKey = json.optString("dateKey", "").trim().take(MAX_DATE_KEY_LENGTH)
    val points = json.optDouble("points", Double.NaN)
    val target = json.optDouble("target", Double.NaN)
    val dayEndsAt = json.safeEpoch("dayEndsAt", 0L)
    if (!dateKey.matches(parsedDateKey) || !points.isFinite() || !target.isFinite() || dayEndsAt <= 0L) return null
    return TodaySnapshot(
      dateKey = parsedDateKey,
      points = points.coerceIn(0.0, 1_000_000.0),
      target = target.coerceIn(0.0, 1_000_000.0),
      completedCount = json.optInt("completedCount", 0).coerceIn(0, 100_000),
      dayEndsAt = dayEndsAt,
    )
  }

  private fun parseCountdowns(array: JSONArray?): List<CountdownSnapshot> {
    if (array == null) return emptyList()
    val parsed = ArrayList<CountdownSnapshot>(minOf(array.length(), MAX_COUNTDOWNS))
    val seenIds = HashSet<String>()
    for (index in 0 until minOf(array.length(), MAX_COUNTDOWNS)) {
      val json = array.optJSONObject(index) ?: continue
      val id = json.optString("id", "").trim().take(MAX_ID_LENGTH)
      val title = json.optString("title", "").trim().take(MAX_TITLE_LENGTH)
      val targetAt = json.safeEpoch("targetAt", 0L)
      val startAt = json.safeEpoch("startAt", targetAt)
      if (id.isBlank() || title.isBlank() || targetAt <= startAt || !seenIds.add(id)) continue

      val candidateColor = json.optString("color", "").trim()
      val candidateStyle = json.optString("style", "clean-bar").trim().lowercase(Locale.ROOT)
      parsed +=
        CountdownSnapshot(
          id = id,
          title = title,
          emoji = json.optString("emoji", "").trim().take(MAX_EMOJI_LENGTH).ifBlank { "🎯" },
          color = candidateColor.takeIf(hexColor::matches) ?: "#D43F73",
          style = candidateStyle.takeIf(supportedStyles::contains) ?: "clean-bar",
          startAt = startAt,
          targetAt = targetAt,
        )
    }
    return parsed
  }

  internal fun serializeSnapshot(snapshot: WidgetSnapshot): String =
    JSONObject()
      .put("generatedAt", snapshot.generatedAt)
      .put("timeZone", snapshot.timeZone)
      .put(
        "today",
        snapshot.today?.let {
          JSONObject()
            .put("dateKey", it.dateKey)
            .put("points", it.points)
            .put("target", it.target)
            .put("completedCount", it.completedCount)
            .put("dayEndsAt", it.dayEndsAt)
        },
      )
      .put(
        "countdowns",
        JSONArray().also { array ->
          snapshot.countdowns.forEach { countdown ->
            array.put(
              JSONObject()
                .put("id", countdown.id)
                .put("title", countdown.title)
                .put("emoji", countdown.emoji)
                .put("color", countdown.color)
                .put("style", countdown.style)
                .put("startAt", countdown.startAt)
                .put("targetAt", countdown.targetAt),
            )
          }
        },
      )
      .also { root ->
        WidgetCollectionCodec.write(snapshot, root)
        if (snapshot.frogSupported) {
          root.put("frog", snapshot.frog?.let {
            JSONObject().put("dateKey", it.dateKey).put("title", it.title).put("completed", it.completed)
          } ?: JSONObject.NULL)
        }
        if (snapshot.workingOnSupported) {
          root.put("workingOn", snapshot.workingOn?.let {
            JSONObject().put("title", it.title).put("startedAt", it.startedAt).put("paused", it.paused)
          } ?: JSONObject.NULL)
        }
        snapshot.dailyIntention?.let {
          root.put("dailyIntention", JSONObject().put("dateKey", it.dateKey).put("text", it.text))
        }
        snapshot.topFive?.let { topFive ->
          root.put("topFive", JSONObject().put("syncedAt", topFive.syncedAt).put("tasks", JSONArray().also { tasks ->
            topFive.tasks.forEach { task ->
              tasks.put(JSONObject().put("title", task.title).put("started", task.started))
            }
          }))
        }
      }
      .toString()

  private fun JSONObject.safeEpoch(name: String, fallback: Long): Long =
    optLong(name, fallback).coerceIn(0L, MAX_EPOCH_MILLIS)

  private fun JSONObject.optionalObject(key: String): JSONObject? =
    if (has(key)) optJSONObject(key) ?: error("Invalid $key") else null

  fun noteOffset(context: Context, id: Int): Int = preferences(context).getInt(NOTE_OFFSET_PREFIX + id, 0)

  fun nextNote(context: Context, id: Int) {
    preferences(context).edit().putInt(NOTE_OFFSET_PREFIX + id, (noteOffset(context, id) + 1) % 1_000_000).apply()
  }

  private inline fun <reified T : Enum<T>> String?.toEnumOrDefault(default: T): T =
    this?.let { value -> enumValues<T>().firstOrNull { it.name == value } } ?: default

  private fun preferences(context: Context) =
    context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}

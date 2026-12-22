package com.moningi.oneballatatime.planner

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.CookieManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import android.net.Uri
import com.moningi.oneballatatime.MainActivity
import com.moningi.oneballatatime.R
import org.json.JSONObject
import java.net.URL
import java.util.concurrent.Executors
import javax.net.ssl.HttpsURLConnection

/** Native scheduling uses the existing signed-in WebView session, never the PIN.
 * No credentials are copied into preferences, notifications or logs. */
object PlannerReminders {
    private const val STORE = "day_plan_reminders_v1"
    private const val CHANNEL = "day_plan_reminders"
    private const val JOB = 42101
    private const val ALARM = 42102
    const val ACTION_SYNC = "com.moningi.oneballatatime.PLANNER_SYNC"
    const val ACTION_SNOOZE = "com.moningi.oneballatatime.PLANNER_SNOOZE"
    private val executor = Executors.newSingleThreadExecutor()
    private val lock = Any()
    private var epoch = 0L
    private fun prefs(c: Context) = c.getSharedPreferences(STORE, Context.MODE_PRIVATE)
    fun enabled(c: Context) = prefs(c).getBoolean("enabled", false)
    fun allowed(c: Context) = (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
        && NotificationManagerCompat.from(c).areNotificationsEnabled()
    fun exact(c: Context) = Build.VERSION.SDK_INT < 31 || c.getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

    fun enable(c: Context) {
        synchronized(lock) { epoch++; prefs(c).edit { putBoolean("enabled", true) } }
        c.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Gentle reminders", NotificationManager.IMPORTANCE_DEFAULT).apply {
            description = "Time blocks, CP reading, spending limits and optional daily check-ins"
            lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
        })
        val job = JobInfo.Builder(JOB, ComponentName(c, PlannerSyncJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15 * 60_000L).setPersisted(true).build()
        c.getSystemService(JobScheduler::class.java).schedule(job)
        refresh(c)
    }

    fun disable(c: Context) = synchronized(lock) {
        epoch++
        prefs(c).edit { clear() }
        c.getSystemService(JobScheduler::class.java).cancel(JOB)
        c.getSystemService(AlarmManager::class.java).cancel(alarmIntent(c))
        cancelNotifications(c, emptySet())
    }

    private fun alarmIntent(c: Context) = PendingIntent.getBroadcast(c, ALARM,
        Intent(c, PlannerReceiver::class.java).setAction(ACTION_SYNC), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun schedule(c: Context, at: Long?) {
        val manager = c.getSystemService(AlarmManager::class.java)
        val intent = alarmIntent(c); manager.cancel(intent)
        if (at == null || !enabled(c) || !allowed(c)) return
        val trigger = maxOf(at, System.currentTimeMillis() + 1_000)
        try {
            if (exact(c)) manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, intent)
            else manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, intent)
        } catch (_: SecurityException) {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, intent)
        }
    }

    fun status(c: Context): String {
        if (!enabled(c)) return "Phone reminders are off. Tap Enable on this phone to opt in."
        if (!allowed(c)) return "Notifications are blocked in Android settings."
        val synced = prefs(c).getLong("synced", 0)
        val sync = if (synced == 0L) "Waiting for a successful sync. Open the app while online." else "Last sync: ${java.text.DateFormat.getTimeInstance(java.text.DateFormat.SHORT).format(java.util.Date(synced))}."
        return "Reminders on. $sync ${if (exact(c)) "Precise alarm timing allowed." else "Timing may be delayed. Allow precise timing for calendar alerts."}"
    }

    fun refresh(context: Context, finished: () -> Unit = {}) {
        val c = context.applicationContext
        val ticket = synchronized(lock) { epoch }
        executor.execute {
            try {
                if (!enabled(c) || !allowed(c)) return@execute
                val cookie = CookieManager.getInstance().getCookie(MainActivity.APP_URL)
                if (cookie.isNullOrBlank()) { synchronized(lock) { if (epoch == ticket) disable(c) }; return@execute }
                val connection = URL("${MainActivity.APP_ORIGIN}/api/day-plan/reminders?v=2").openConnection() as HttpsURLConnection
                try {
                    connection.instanceFollowRedirects = false
                    connection.connectTimeout = 3_000; connection.readTimeout = 3_000
                    connection.setRequestProperty("Cookie", cookie)
                    connection.setRequestProperty("Accept", "application/json")
                    val status = connection.responseCode
                    if (status == 401) { synchronized(lock) { if (epoch == ticket) disable(c) }; return@execute }
                    check(status == 200)
                    val raw = connection.inputStream.bufferedReader().use { reader ->
                        val text = StringBuilder(); val chars = CharArray(4096)
                        while (true) { val n = reader.read(chars); if (n < 0) break; text.append(chars, 0, n); check(text.length <= 160_000) }
                        text.toString()
                    }
                    val snapshot = PlannerSnapshot.parse(raw) ?: error("Invalid reminder response")
                    synchronized(lock) {
                        if (epoch != ticket || !enabled(c)) return@synchronized
                        prefs(c).edit { putLong("synced", System.currentTimeMillis()) }
                        reconcile(c, snapshot)
                    }
                } finally { connection.disconnect() }
            } catch (_: Exception) {
                // Never notify from an unverified cache: an offline laptop edit may
                // have moved/completed this block. Periodic sync will recover later.
                synchronized(lock) {
                    if (epoch == ticket && enabled(c)) schedule(c, null)
                }
            } finally { finished() }
        }
    }

    private fun reconcile(c: Context, snapshot: PlannerSnapshot) {
        val store = prefs(c); val now = System.currentTimeMillis()
        val delivered = runCatching { JSONObject(store.getString("delivered", "{}")!!) }.getOrDefault(JSONObject())
        val snoozes = runCatching { JSONObject(store.getString("snoozes", "{}")!!) }.getOrDefault(JSONObject())
        val present = snapshot.events.map { it.id }.toSet()
        delivered.keys().asSequence().toList().filter { delivered.optLong(it) < now - 7 * 86_400_000L }.forEach(delivered::remove)
        snoozes.keys().asSequence().toList().filter { it !in present }.forEach(snoozes::remove)
        cancelNotifications(c, present)
        var next: Long? = null
        for (event in snapshot.events) {
            val snooze = if (snoozes.has(event.id)) snoozes.getLong(event.id) else null
            val at = PlannerDelivery.nextAt(event, delivered.has(event.id), snooze, now) ?: continue
            if (at <= now) {
                if (!snapshot.isQuiet(now) && allowed(c)) notify(c, event)
                delivered.put(event.id, now); snoozes.remove(event.id)
            } else next = minOf(next ?: Long.MAX_VALUE, at)
        }
        store.edit { putString("delivered", delivered.toString()); putString("snoozes", snoozes.toString()) }
        schedule(c, next)
    }

    private fun cancelNotifications(c: Context, keep: Set<String>) {
        val manager = c.getSystemService(NotificationManager::class.java)
        manager.activeNotifications.filter { it.tag?.startsWith("plan:") == true && it.tag.removePrefix("plan:") !in keep }
            .forEach { manager.cancel(it.tag, it.id) }
    }

    @android.annotation.SuppressLint("MissingPermission")
    private fun notify(c: Context, event: PlannerEvent) {
        if (!allowed(c)) return
        val open = Intent(c, MainActivity::class.java).putExtra(MainActivity.EXTRA_TAB, event.targetTab)
            .putExtra(MainActivity.EXTRA_ITEM_ID, event.taskId)
            .setData(Uri.Builder().scheme("oneball-plan").authority("open").appendPath(event.id).build())
            .putExtra(MainActivity.EXTRA_PLAN_BLOCK, event.blockId ?: "")
            .putExtra(MainActivity.EXTRA_PLAN_DAY_VIEW, true)
        val tap = PendingIntent.getActivity(c, event.id.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder = NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_planner_notification)
            .setContentTitle(event.title).setContentText(event.body).setStyle(NotificationCompat.BigTextStyle().bigText(event.body))
            .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_planner_notification)
                .setContentTitle("A gentle reminder").setContentText("Open One Ball to check in.").build())
            .addAction(0, event.actionLabel, tap)
        if (event.kind == "block") {
            val snooze = Intent(c, PlannerReceiver::class.java).setAction(ACTION_SNOOZE).putExtra("event", event.id)
                .setData(Uri.Builder().scheme("oneball-plan").authority("snooze").appendPath(event.id).build())
            builder.addAction(0, "Snooze 10 min", PendingIntent.getBroadcast(c, event.id.hashCode(), snooze,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        }
        NotificationManagerCompat.from(c).notify("plan:${event.id}", 1, builder.build())
    }

    fun snooze(c: Context, id: String?) {
        if (id == null || id.length > 180 || !enabled(c)) return
        synchronized(lock) {
            val store = prefs(c)
            val snoozes = runCatching { JSONObject(store.getString("snoozes", "{}")!!) }.getOrDefault(JSONObject())
            if (snoozes.length() >= 252 && !snoozes.has(id)) return
            snoozes.put(id, System.currentTimeMillis() + 10 * 60_000)
            store.edit { putString("snoozes", snoozes.toString()) }
            c.getSystemService(NotificationManager::class.java).cancel("plan:$id", 1)
        }
    }
}

package com.moningi.oneballatatime

import android.annotation.SuppressLint
import android.Manifest
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Build
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewClientCompat
import androidx.webkit.WebViewFeature
import com.moningi.oneballatatime.widget.OneBallWidgetProvider
import com.moningi.oneballatatime.widget.WidgetStore
import com.moningi.oneballatatime.planner.PlannerReminders
import org.json.JSONObject

/**
 * A deliberately small native shell around the private One Ball at a Time site.
 *
 * Authentication stays in WebView's cookie jar. Widgets accept validated snapshots;
 * the planner accepts only fixed commands and fetches its own authenticated data.
 */
class MainActivity : ComponentActivity() {
    private lateinit var webView: WebView
    private var webViewDestroyed = false
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) PlannerReminders.enable(applicationContext)
        Toast.makeText(this, if (granted) "Reminders enabled. Syncing your plan…" else "Notifications stay off. You can enable them later.", Toast.LENGTH_LONG).show()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.rgb(255, 249, 252))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.mediaPlaybackRequiresUserGesture = true
            settings.setGeolocationEnabled(false)
            settings.safeBrowsingEnabled = true
            webChromeClient = WebChromeClient()
            webViewClient = OneBallWebViewClient()
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, false)
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
            )
            val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, keyboard.bottom))
            insets
        }

        installWidgetBridge()
        installPlannerBridge()
        setContentView(webView)
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (!webViewDestroyed && webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            },
        )

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(urlForIntent(intent))
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        webView.loadUrl(urlForIntent(intent))
    }

    override fun onResume() {
        super.onResume()
        if (!::webView.isInitialized || webViewDestroyed) return
        webView.onResume()
        if (PlannerReminders.enabled(applicationContext)) PlannerReminders.refresh(applicationContext)
        val page = webView.url?.toUri() ?: return
        if (isAllowedAppUrl(page) && page.path == "/") {
            // The web app owns authenticated fetching and save/race guards.
            webView.evaluateJavascript("window.dispatchEvent(new Event('oneball:foreground'));", null)
        }
    }

    override fun onPause() {
        if (::webView.isInitialized && !webViewDestroyed) webView.onPause()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        if (!webViewDestroyed) webView.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            if (!webViewDestroyed && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.removeWebMessageListener(webView, WIDGET_BRIDGE_NAME)
                WebViewCompat.removeWebMessageListener(webView, PLANNER_BRIDGE_NAME)
            }
            if (!webViewDestroyed) webView.destroy()
        }
        super.onDestroy()
    }

    private fun installWidgetBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return

        WebViewCompat.addWebMessageListener(
            webView,
            WIDGET_BRIDGE_NAME,
            setOf(APP_ORIGIN),
        ) { sourceView, message, sourceOrigin, isMainFrame, _ ->
            if (!isMainFrame || sourceOrigin.toString() != APP_ORIGIN) return@addWebMessageListener
            val sourcePage = sourceView.url?.toUri() ?: return@addWebMessageListener
            if (!isAllowedAppUrl(sourcePage) || sourcePage.path != "/") return@addWebMessageListener
            val data = message.data ?: return@addWebMessageListener
            val changed = if (WidgetStore.isClearMessage(data)) {
                PlannerReminders.disable(applicationContext)
                WidgetStore.clearSnapshot(applicationContext)
            } else {
                WidgetStore.saveSnapshot(applicationContext, data)
            }
            if (changed) {
                OneBallWidgetProvider.updateAll(applicationContext)
            }
        }
    }

    private fun installPlannerBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        WebViewCompat.addWebMessageListener(webView, PLANNER_BRIDGE_NAME, setOf(APP_ORIGIN)) { sourceView, message, sourceOrigin, isMainFrame, _ ->
            if (!isMainFrame || sourceOrigin.toString() != APP_ORIGIN) return@addWebMessageListener
            val page = sourceView.url?.toUri() ?: return@addWebMessageListener
            if (!isAllowedAppUrl(page) || page.path != "/") return@addWebMessageListener
            val raw = message.data ?: return@addWebMessageListener
            if (raw.length > 100) return@addWebMessageListener
            val action = runCatching { JSONObject(raw).getString("action") }.getOrNull() ?: return@addWebMessageListener
            when (action) {
                "enable" -> AlertDialog.Builder(this)
                    .setTitle("Enable phone reminders?")
                    .setMessage("Your phone will check your saved plan and selected daily nudges using your existing sign-in. Enabled reminders can notify you while the app is closed. Android may delay sync; open the app after last-minute laptop edits. Offline alerts are skipped. You can turn this off anytime.")
                    .setNegativeButton("Not now", null)
                    .setPositiveButton("Enable") { _, _ ->
                        CookieManager.getInstance().flush()
                        if (Build.VERSION.SDK_INT >= 33 && !PlannerReminders.allowed(this)) notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                        else { PlannerReminders.enable(applicationContext); showReminderStatus() }
                    }.show()
                "disable", "clear" -> PlannerReminders.disable(applicationContext)
                "sync" -> if (PlannerReminders.enabled(applicationContext)) PlannerReminders.refresh(applicationContext)
                "status" -> showReminderStatus()
                "exact" -> if (Build.VERSION.SDK_INT >= 31 && !PlannerReminders.exact(this)) {
                    AlertDialog.Builder(this).setTitle("Precise calendar reminders")
                        .setMessage("Allow Alarms & reminders in Android so time-block alerts can be scheduled precisely. Internet is still needed to verify your latest plan.")
                        .setNegativeButton("Not now", null)
                        .setPositiveButton("Open settings") { _, _ ->
                            runCatching { startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, "package:$packageName".toUri())) }
                        }.show()
                } else showReminderStatus()
            }
        }
    }

    private fun showReminderStatus() {
        AlertDialog.Builder(this).setTitle("Phone reminders").setMessage(PlannerReminders.status(this))
            .setPositiveButton("OK", null).show()
    }

    private fun urlForIntent(intent: Intent): String {
        val requestedTab = intent.getStringExtra(EXTRA_TAB)
            ?.takeIf { it in setOf("board", "countdowns", "focus", "progress", "notes", "cp-notebook", "goal-calendar", "focus-today",
                "expenses-day", "expenses-week", "expenses-month", "expenses-all") }
        val countdownId = intent.getStringExtra(EXTRA_COUNTDOWN_ID)
            ?.take(80)
            ?.takeIf { requestedTab == "countdowns" }

        return APP_URL.toUri().buildUpon().apply {
            requestedTab?.let { appendQueryParameter("tab", when {
                it == "focus-today" -> "focus"
                it.startsWith("expenses-") -> "expenses"
                else -> it
            }) }
            if (requestedTab?.startsWith("expenses-") == true) appendQueryParameter("period", requestedTab.removePrefix("expenses-"))
            countdownId?.let { appendQueryParameter("countdown", it) }
            if (requestedTab == "focus-today") appendQueryParameter("period", "day")
            if (requestedTab == "goal-calendar") appendQueryParameter("day", "today")
            if (requestedTab == "goal-calendar" && intent.getBooleanExtra(EXTRA_PLAN_DAY_VIEW, false)) {
                appendQueryParameter("view", "day")
                intent.getStringExtra(EXTRA_PLAN_BLOCK)?.take(100)?.let { appendQueryParameter("block", it) }
            }
            val itemId = intent.getStringExtra(EXTRA_ITEM_ID)?.take(100)
            if (requestedTab == "progress" && itemId != null && Regex("^[0-9a-fA-F-]{36}$").matches(itemId)) appendQueryParameter("tracker", itemId)
            if (requestedTab == "notes" && itemId != null) appendQueryParameter("note", itemId)
            if (requestedTab == "board" && itemId != null) appendQueryParameter("task", itemId)
        }.build().toString()
    }

    @SuppressLint("MissingOnRenderProcessGone")
    private inner class OneBallWebViewClient : WebViewClientCompat() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            openExternallyUnlessAllowed(request.url)

        @Deprecated("Used for old WebView callbacks")
        override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean =
            openExternallyUnlessAllowed(url.toUri())

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Toast.makeText(
                this@MainActivity,
                "One Ball needs a quick reload.",
                Toast.LENGTH_SHORT,
            ).show()
            view.destroy()
            webViewDestroyed = true
            recreate()
            return true
        }
    }

    private fun openExternallyUnlessAllowed(uri: Uri): Boolean {
        if (isAllowedAppUrl(uri)) return false
        if (uri.scheme == "http" || uri.scheme == "https") {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        }
        return true
    }

    private fun isAllowedAppUrl(uri: Uri): Boolean =
        uri.scheme == "https" && uri.host == APP_HOST && (uri.port == -1 || uri.port == 443)

    companion object {
        const val APP_HOST = "one-ball-at-a-time.onrender.com"
        const val APP_ORIGIN = "https://$APP_HOST"
        const val APP_URL = "$APP_ORIGIN/"
        const val WIDGET_BRIDGE_NAME = "oneBallWidget"
        const val PLANNER_BRIDGE_NAME = "oneBallPlanner"
        const val EXTRA_PLAN_BLOCK = "one_ball_plan_block"
        const val EXTRA_PLAN_DAY_VIEW = "one_ball_plan_day_view"
        const val EXTRA_TAB = "one_ball_target_tab"
        const val EXTRA_COUNTDOWN_ID = "one_ball_countdown_id"
        const val EXTRA_ITEM_ID = "one_ball_widget_item_id"
    }
}

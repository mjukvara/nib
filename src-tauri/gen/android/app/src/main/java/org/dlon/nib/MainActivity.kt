package org.dlon.nib

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import java.util.concurrent.atomic.AtomicReference

/**
 * What the page asks of the app: the home-screen shortcut waiting for it,
 * and a note pinned to the home screen.
 *
 * The page asks rather than being told, so that a shortcut which started the
 * app waits until the editor is there to act on it. Taking it clears it: the
 * page calls this from a thread of the webview's, hence the atomic.
 */
class ShortcutBridge(
  private val waiting: AtomicReference<String?>,
  private val pins: NotePins,
) {
  @JavascriptInterface
  fun takeShortcut(): String? = waiting.getAndSet(null)

  @JavascriptInterface
  fun canPinNotes(): Boolean = pins.supported()

  @JavascriptInterface
  fun pinNote(path: String, title: String): Boolean = pins.request(path, title)
}

/**
 * One note on the home screen, which opens it.
 *
 * Android asks the launcher, and the launcher asks the user, so this only
 * says whether the question was put. The shortcut names the note by its
 * path, so one pinned before a rename still opens the old path.
 */
class NotePins(private val activity: Activity) {
  fun supported(): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
      activity.getSystemService(ShortcutManager::class.java).isRequestPinShortcutSupported

  fun request(path: String, title: String): Boolean {
    if (!supported() || path.isEmpty()) return false
    val shortcut = ShortcutInfo.Builder(activity, NOTE_PREFIX + path)
      .setShortLabel(title.ifEmpty { path })
      .setLongLabel(path)
      .setIcon(Icon.createWithResource(activity, R.drawable.shortcut_note))
      .setIntent(
        Intent(activity, MainActivity::class.java)
          .setAction(MainActivity.SHORTCUT_ACTION + NOTE)
          .putExtra(NOTE_PATH, path)
      )
      .build()
    return activity.getSystemService(ShortcutManager::class.java).requestPinShortcut(shortcut, null)
  }

  companion object {
    /** The word a pinned note's intent carries, beside the note's path. */
    const val NOTE = "note"
    const val NOTE_PATH = "org.dlon.nib.note"
    /** Its id: a note pinned twice is one shortcut, not two. */
    const val NOTE_PREFIX = "note:"
  }
}

class MainActivity : TauriActivity() {
  private val waitingShortcut = AtomicReference<String?>(null)
  private var page: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    // Only a fresh start: an activity the system is restoring still holds
    // the intent it was first started with, long since acted on.
    if (savedInstanceState == null) waitingShortcut.set(shortcutIn(intent))
    super.onCreate(savedInstanceState)
    publishShortcuts()
    askForAllFiles()
  }

  override fun onWebViewCreate(webView: WebView) {
    page = webView
    webView.addJavascriptInterface(ShortcutBridge(waitingShortcut, NotePins(this)), "nibAndroid")
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    val shortcut = shortcutIn(intent) ?: return
    waitingShortcut.set(shortcut)
    page?.evaluateJavascript("dispatchEvent(new Event('nib-shortcut'))", null)
  }

  /**
   * The shortcut an intent is a fresh pick of, if any: one of the three
   * words, or `note:` and the path of a note pinned to the home screen.
   *
   * Recents starts a task that has gone again with the intent that began it,
   * flagged as coming from history, so a shortcut that started nib would
   * otherwise be acted on again each time.
   */
  private fun shortcutIn(intent: Intent?): String? {
    if (intent == null) return null
    if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null
    val word = intent.action?.takeIf { it.startsWith(SHORTCUT_ACTION) }
      ?.removePrefix(SHORTCUT_ACTION) ?: return null
    if (word == NotePins.NOTE) {
      val path = intent.getStringExtra(NotePins.NOTE_PATH)
      return if (path.isNullOrEmpty()) null else NotePins.NOTE_PREFIX + path
    }
    return word.takeIf { SHORTCUTS.any { it.word == word } }
  }

  /**
   * Offer today's note, a new note and search on a long press of the icon.
   *
   * Published from here rather than declared in the manifest because of what
   * Android does on launching one: a shortcut from the manifest always clears
   * the task, which would restart the webview and every open tab with it. One
   * published at run time comes back through `onNewIntent` to the window
   * already open. Publishing the same three again each start costs nothing.
   */
  private fun publishShortcuts() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N_MR1) return
    getSystemService(ShortcutManager::class.java).dynamicShortcuts =
      SHORTCUTS.mapIndexed { rank, shortcut ->
        ShortcutInfo.Builder(this, shortcut.word)
          .setShortLabel(getString(shortcut.label))
          .setIcon(Icon.createWithResource(this, shortcut.icon))
          .setRank(rank)
          .setIntent(
            Intent(this, MainActivity::class.java).setAction(SHORTCUT_ACTION + shortcut.word)
          )
          .build()
      }
  }

  /**
   * Ask for all-files access, once ever.
   *
   * The vault is `/sdcard/nib/notes` rather than the app's own storage, so
   * that a sync client can hold it level with the desktop; reaching it needs
   * a permission no dialog can give, only the settings screen this opens.
   *
   * Asked once and then left alone: a settings screen at every launch is a
   * worse app than one keeping its notes to itself, and nothing is lost by
   * waiting -- granting it later, from Android's own settings, is picked up
   * as soon as the window comes back to the front. Below Android 11 there is
   * no such permission to ask for, and the app stays in its own storage.
   */
  private fun askForAllFiles() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    if (Environment.isExternalStorageManager()) return

    val asked = getSharedPreferences("nib", MODE_PRIVATE)
    if (asked.getBoolean(ASKED_FOR_ALL_FILES, false)) return
    asked.edit().putBoolean(ASKED_FOR_ALL_FILES, true).apply()

    try {
      startActivity(
        Intent(
          Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
          Uri.parse("package:$packageName"),
        )
      )
    } catch (missing: ActivityNotFoundException) {
      // A phone whose settings have no such screen. Nothing to do about it,
      // and nothing worth saying: the app opens on its own storage.
    }
  }

  private class Shortcut(val word: String, val label: Int, val icon: Int)

  companion object {
    private const val ASKED_FOR_ALL_FILES = "asked-for-all-files"
    const val SHORTCUT_ACTION = "org.dlon.nib.shortcut."
    private val SHORTCUTS = listOf(
      Shortcut("today", R.string.shortcut_today, R.drawable.shortcut_today),
      Shortcut("new", R.string.shortcut_new, R.drawable.shortcut_new),
      Shortcut("search", R.string.shortcut_search, R.drawable.shortcut_search),
    )
  }
}

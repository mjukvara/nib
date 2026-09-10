package org.dlon.nib

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    askForAllFiles()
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

  private companion object {
    const val ASKED_FOR_ALL_FILES = "asked-for-all-files"
  }
}

package com.heytamobile

import android.content.Intent
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun onNewIntent(intent: Intent) {
    // After process reclaim, singleTask may receive a widget link before JS subscribes.
    // Keep getInitialURL() and the live Linking event on the same launch intent.
    setIntent(intent)
    super.onNewIntent(intent)
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    com.heytamobile.reminder.ReminderModule.resolvePermissionResult(requestCode, grantResults)
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "heyta"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      object : DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled) {
        override fun getLaunchOptions() = android.os.Bundle().apply {
          putString("nativeVersion", BuildConfig.VERSION_NAME)
          putString("nativeBuild", BuildConfig.VERSION_CODE.toString())
        }
      }
}

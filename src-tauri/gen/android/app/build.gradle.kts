import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Android tells apps apart by their ID, and takes no APK signed with another
// key over an installed one. Only release.yml, which signs with nib's release
// key, sets this and builds `org.dlon.nib`. Every other build is a test build,
// with an ID, a name and an icon of its own, and installs beside the release.
val releaseId = providers.environmentVariable("NIB_RELEASE_ID").orNull == "1"

android {
    compileSdk = 36
    namespace = "org.dlon.nib"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "org.dlon.nib"
        manifestPlaceholders["appName"] = "@string/app_name_test"
        manifestPlaceholders["appIcon"] = "@mipmap/ic_launcher_test"
        minSdk = 24
        targetSdk = 36
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
        // Lets `check:android` drive the page over DevTools on a system that
        // is not debuggable; Waydroid's `userdebug` image allows it anyway.
        // Only the check's build sets this; the phone's APK never does.
        buildConfigField(
            "boolean",
            "WEBVIEW_DEBUG",
            (providers.environmentVariable("NIB_WEBVIEW_DEBUG").orNull == "1").toString(),
        )
    }
    buildTypes {
        // Each build type sets the suffix itself, as Gradle would add one in
        // `defaultConfig` to it. The Tauri CLI writes the debug one, from
        // `debugApplicationIdSuffix` in tauri.conf.json, for `tauri android dev`.
        getByName("debug") {
            applicationIdSuffix = ".test"
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            if (releaseId) {
                manifestPlaceholders["appName"] = "@string/app_name"
                manifestPlaceholders["appIcon"] = "@mipmap/ic_launcher"
            } else {
                applicationIdSuffix = ".test"
            }
            isMinifyEnabled = true
            proguardFiles(
                *fileTree(".") { include("**/*.pro") }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    kotlinOptions {
        jvmTarget = "1.8"
    }
    buildFeatures {
        buildConfig = true
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = "tauri.build.gradle.kts")
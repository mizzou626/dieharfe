import java.util.Properties

plugins {
    id("com.android.application")
}

// The app is the website's own manager screens (../dieharfe/manage) bundled into the APK, so it
// works like any installed app. The only change: files that live on the public site (photos,
// the live products.json) are fetched from https://dieharfe.shop instead of "one folder up".
val webSource = rootProject.projectDir.resolve("../manage")
val webOut = layout.buildDirectory.dir("generated/web")

val syncWeb by tasks.registering(Sync::class) {
    from(webSource) {
        include("index.html", "manifest.webmanifest", "css/**", "js/**", "fonts/*.woff2", "icons/icon-192.png", "icons/icon-512.png")
        filesMatching("js/config.js") {
            filter { line -> line.replace("siteBase: ''", "siteBase: 'https://dieharfe.shop/'") }
        }
    }
    into(webOut.map { it.dir("web") })
}

android {
    namespace = "shop.dieharfe.manager"
    compileSdk = 37

    defaultConfig {
        applicationId = "shop.dieharfe.manager"
        minSdk = 26
        targetSdk = 36
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = (findProperty("versionName") as String?) ?: "1.0"
    }

    val keystoreProps = Properties().apply {
        val f = rootProject.file("signing/keystore.properties")
        if (f.exists()) f.inputStream().use { load(it) }
    }
    signingConfigs {
        if (keystoreProps.isNotEmpty()) {
            create("release") {
                storeFile = rootProject.file("signing/${keystoreProps["file"]}")
                storePassword = keystoreProps["storePassword"] as String
                keyAlias = keystoreProps["keyAlias"] as String
                keyPassword = keystoreProps["keyPassword"] as String
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }
    sourceSets["main"].assets.directories.add(layout.buildDirectory.dir("generated/web").get().asFile.path)
}

tasks.named("preBuild") { dependsOn(syncWeb) }

dependencies {
    implementation("androidx.webkit:webkit:1.18.0")
    implementation("androidx.activity:activity:1.13.0")
    implementation("androidx.core:core:1.20.0")
}

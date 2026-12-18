# Die Harfe Manager: Android app

A thin native shell that bundles the web app in `../manage` (full-screen, camera and photo picker, no browser bar).
Build output: `app/build/outputs/apk/release/app-release.apk`.

## Build on GitHub (`.github/workflows/android.yml`)

| Trigger | Result |
|---|---|
| Push to `main` touching `android/` or `manage/`, or *Actions → Build Android app → Run workflow* | Runs the web tests, builds the APK, attaches it to the run as **die-harfe-manager-apk** (kept 30 days). |
| Push a tag such as `v1.0.0` (`git tag v1.0.0 && git push origin v1.0.0`) | Same, then publishes the signed APK as a **GitHub Release**. |

### One-time: signing secrets
Updates only install over the old app if every build is signed with the **same key**, so keep it out of the repo and back it up
(`android/signing/dieharfe-release.jks` on the machine that built it; losing it means she must uninstall and reinstall).

In the repo: *Settings → Secrets and variables → Actions → New repository secret*:

1. `ANDROID_KEYSTORE_BASE64`: run this in PowerShell, then paste from the clipboard:
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\dev\dieharfe\android\signing\dieharfe-release.jks")) | Set-Clipboard
   ```
2. `ANDROID_KEYSTORE_PASSWORD`: the `storePassword=` value in `android/signing/keystore.properties`.

Without these secrets the workflow still runs and produces a **debug-signed** APK (installable, but it cannot update a release-signed install).

> The public repo means anyone can download Release APKs. That is fine: the app contains no secrets (the shop key is typed in on the phone).

## Build locally
```powershell
. C:\dev\android-toolchain\env.ps1      # JDK + SDK paths
cd android; .\gradlew.bat assembleRelease
```
`local.properties` (SDK path) and `signing/` are git-ignored.

## Install on her phone
Send her the APK, open it, and allow "install unknown apps" for the app she opened it from. Then follow `../manage/README.md` to connect with the shop key.

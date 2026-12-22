# Builds the Android development app on Windows.
#
# Why a copy: the C++ part of the React Native build (CMake and Ninja) writes object files under paths that mirror the source path, and with
# a project under C:\Users\<you>\... they pass Windows' 260 character limit ("ninja: error: mkdir(...): No such file or directory").
# So the project is copied to a short folder (C:\og) and the C++ build directory is moved to C:\c with a Gradle init script. Nothing in the
# repository changes. Run `npx expo prebuild --platform android` first. The result is C:\og\android\app\build\outputs\apk\debug\app-debug.apk.
param(
  [string]$Jdk = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot',
  [string]$Short = 'C:\og',
  [string]$Abi = 'arm64-v8a'
)
$ErrorActionPreference = 'Stop'
$src = (Resolve-Path "$PSScriptRoot\..").Path
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
New-Item -ItemType Directory -Force $Short | Out-Null
robocopy $src $Short /E /MT:32 /R:1 /W:1 /NFL /NDL /NJH /NJS /NP `
  /XD "$src\.git" "$src\android\app\.cxx" "$src\android\app\build" "$src\android\build" "$src\android\.gradle" "$src\contracts\node_modules" "$src\contracts\artifacts" "$src\contracts\cache" | Out-Null
@"
allprojects { p ->
  p.afterEvaluate {
    if (p.plugins.hasPlugin('com.android.application') && p.android.externalNativeBuild.cmake != null) {
      p.android.externalNativeBuild.cmake.buildStagingDirectory = new File('C:/c')
    }
  }
}
"@ | Set-Content -Encoding ascii "$Short\shortcxx.init.gradle"
"sdk.dir=$($sdk -replace '\\','/')" | Set-Content -Encoding ascii "$Short\android\local.properties"
$env:ANDROID_HOME = $sdk; $env:ANDROID_SDK_ROOT = $sdk; $env:JAVA_HOME = $Jdk
Push-Location "$Short\android"
try { & .\gradlew.bat assembleDebug -x lint "-PreactNativeArchitectures=$Abi" -I "$Short\shortcxx.init.gradle" --console=plain }
finally { Pop-Location }
Write-Host "APK: $Short\android\app\build\outputs\apk\debug\app-debug.apk"

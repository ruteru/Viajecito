# Building the app

Expo Go is enough for most of the interface, but it cannot load code of our own that talks to the phone's secure hardware. Hardware key
attestation (SAF-082, SAF-153) needs a **development build**: the same app, compiled for Android with our native module
(`modules/viajecito-attestation`), which then loads the JavaScript from Metro exactly like Expo Go does.

## One time, on Windows

1. JDK 21 (Temurin) and the Android SDK (`platform-tools`, `platforms;android-36`, `build-tools;36.0.0`, `ndk;27.1.12297006`, `cmake;3.22.1`).
   Installing the SDK means accepting Google's Android SDK license: `sdkmanager --licenses`.
2. `npm install`
3. `npx expo prebuild --platform android` creates `android/` from `app.json` and `modules/` (it is generated, not committed).
4. `android/local.properties` with `sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk`.

## Every time (Windows)

```powershell
npx expo prebuild --platform android          # first time, and after changing app.json or modules/
powershell -File scripts/build-android-windows.ps1
adb install -r C:\og\android\app\build\outputs\apk\debug\app-debug.apk
npx expo start --dev-client                    # the app finds Metro; over a cable: adb reverse tcp:8081 tcp:8081
```

The script builds from a copy of the project in `C:\og` because the C++ part of the build overflows Windows' 260 character path limit under
`C:\Users\<you>\...` (it also moves CMake's build directory to `C:\c`). It builds only arm64, which is every recent phone.
On Linux or macOS build in place:

```bash
export ANDROID_HOME="$LOCALAPPDATA/Android/Sdk" JAVA_HOME="<jdk 21>"
cd android && ./gradlew assembleDebug        # android/app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/debug/app-debug.apk
cd .. && npx expo start --dev-client           # then open the app, it finds Metro (adb reverse tcp:8081 tcp:8081 over a cable)
```

## What attestation needs to work end to end

- The release is **signed with the official key** and that certificate's SHA-256 is listed in the release registry (`platformCerts`). A debug build is
  signed with a debug key, so peers that require attestation refuse it: this is intended. Use `REQUIRE_ATTESTATION = false` in `src/release/config.js`
  only for local development.
- The phone must have a locked bootloader and a system that booted verified. Custom ROMs and unlocked phones are refused.
- Google rotates its attestation roots. They are pinned in `src/release/googleRoots.js`; check them at https://android.googleapis.com/attestation/root.
  Google also publishes a post quantum root that this code cannot verify, so phones whose chain ends there are refused until support is added.
- iOS needs App Attest, which is not built.

## Road packs (routing)

The app routes on a file of roads kept on the phone (docs/ROUTING.md). To make one from an OpenStreetMap extract:

```
npm run build:roads -- --pbf argentina-latest.osm.pbf --bbox -34.95,-58.95,-34.35,-58.15 --region amba --out amba.roads
```

It prints the SHA-256 and the size. Put them, the bounding box and the download addresses in `src/routing/manifest.js` (`ROAD_PACKS`): the hash in the app is what makes a downloaded file trusted. To try a pack on a phone before publishing, serve it (`npx http-server`) and add a manifest entry that points to your computer.

## Screenshots with made up data

The pictures in the README are taken on a development build with a made up person (Cosme Fulanito) and a fixed position (the Obelisco), so nothing
of whoever is testing is on a screen. Start Metro like this, and open the app with the phone awake and unlocked:

```bash
EXPO_PUBLIC_SAMPLE_IDENTITY=1 EXPO_PUBLIC_FAKE_POSITION=1 npx expo start --dev-client
```

The verification screen then offers "Usar identidad de ejemplo (solo desarrollo)", and the position is the fixed one. Both exist only when `__DEV__` is true
(`src/ui/sample.js`). `npm run e2e:android` (`scripts/e2e-android.js`) drives a phone over adb through the screens and saves a picture of each into
`e2e-screens/`; `npm run e2e:shrink` makes the small ones for `docs/screenshots/`. It stops if the phone is asleep, locked or showing another app, and it never
types the PIN of the phone. It has not yet completed a full run in one go (the pictures in the README were taken screen by screen); fix what it reports.

## The web site

The site (FAQ and technical documentation, in English and Spanish) is plain static pages built by `npm run build:site` into `_site/` and published with GitHub Pages
(`.github/workflows/pages.yml`; in the repository settings, Pages must use "GitHub Actions" as its source).

- The English technical documentation **is** `docs/*.md`, rendered as it is: edit the document, not the site.
- The home, the FAQ and the documentation index are in `site/content/en/` and `site/content/es/`. The Spanish summaries of the main documents are in
  `site/content/es/docs/`, one file per English document with the same name, so the language switch lands on the equivalent page. A document with no
  Spanish summary is linked in English from the Spanish index.
- Write links between site pages as `.html`; `{{REPO}}` stands for the address of the repository.
- The build fails on a link that leads nowhere (a page or a section), so a renamed heading or document is noticed in the pull request.
- Nothing on the site calls another host (no fonts, no analytics), and the pages carry a content security policy that forbids it.

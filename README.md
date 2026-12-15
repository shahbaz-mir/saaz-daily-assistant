# Saaz – Daily Assistant

Saaz handles everyday commands on your phone. For optional AI conversation, type or speak a question after configuring a free-tier service.

## Set up AI chat

1. Open **Settings → AI chat**. Paste at least one personal free-tier key, or turn on a previously saved key. Old keys stay inactive until you enable them.
2. Select **Save**. Ask a question such as “Explain binary search in Hinglish”.
3. To stop using a service, turn it off and save. To erase keys and old voice server addresses from this device, use **Remove saved keys and server addresses**. This does not revoke a key at its provider.

| Order | Provider and key setup | Chat model |
|---|---|---|
| 1 | [Groq](https://console.groq.com/keys) | `openai/gpt-oss-20b` |
| 2 | [Gemini](https://aistudio.google.com/apikey) | `gemini-3.1-flash-lite` |
| 3 | [OpenRouter Free](https://openrouter.ai/keys) | `openrouter/free` with zero input and output price limits |

Saaz skips missing or disabled keys. A timeout, failed request or exhausted quota advances to the next enabled provider. Stop cancels fallback. A provider safety block ends the request. If all services are unavailable, local commands still work. Offline mode cannot generate general AI answers.

Use a free Groq account and a Gemini project without billing. Saaz cannot verify your provider’s plan. Paid providers, hosted voices, cloud image analysis, paid search tools and model-controlled actions stay disabled.

## Try it

Try these commands without an API key.

| What you want | Example |
|---|---|
| Add or read a task | “Add to my list: practice SQL” or “my tasks” |
| Save or read notes | “Yaad rakhna exam on Monday” or “my notes” |
| Hear open tasks and today's reminders | “Morning brief” |
| Set a timer | “25 minute ka timer lagao” or “stop timer” |
| Check local bank and UPI totals on Android | “Expenses this week” with SMS access |
| Use Android Clock or open an app | “Subah 7 baje alarm lagao” or “YouTube kholo” |
| Get the weather | Set a city in Profile & location, then ask “weather” |

Web timers need the app to stay open. A note only saves text. It does not schedule an alarm.

## Saaz Personal and local transfer

Saaz Personal uses a different Android application ID, signing certificate and release channel. Both apps can stay installed. The wake word starts off in Personal so two copies do not listen at once.

1. Open the original app online to load the updated screens. Under **Settings → Transfer data → Send**, choose **Create encrypted copy**. Write down the 12-digit code, then use **Copy encrypted text**. If necessary, expand **Copy manually**.
2. Open **Saaz Personal → Settings → Transfer data → Receive**. Paste the copy, enter the code and choose **Check copy**. Review the counts and tap **Import new items**.
3. Check Tasks and ask “my notes”. Clear the clipboard after use. Check the original app before removing anything. A new copy has a new code.

The copy includes task completion states and regular notes. It excludes birthdays, reminders, chats, credentials, profile data, permissions and voice packs. Old items stay in place. Repeating the same import skips already imported IDs. The clipboard holds encrypted text, so keep the code separate. Clipboard sync and keyboard history depend on device settings.

## Data and network use

- The Android APK contains its screens, system font styles, icons and local camera models. It can open for the first time in airplane mode. Type commands for tasks, notes and timers even when speech is unavailable.
- Weather, location lookup, app updates, voice pack downloads and some phone speech services need a connection. Automatic location is off for new installs. Use Settings → About → Check for updates to check manually. The wake service also checks after six hours and every six hours while it stays running.
- New Android screens ship in APK updates. Browser installs and older Android wrappers continue to use GitHub Pages and the web service worker.
- Phone and cartoon voices use the device speech service or an installed pack. Download Tara or Veer under Voices → Offline for on-device playback.
- Keys are stored in the browser or WebView’s local storage on this device. Use a trusted device. Each key is sent only to its provider in a request header. Never commit a key or put one in a URL.
- For chat, each attempted service can receive the question and up to three recent AI exchanges. The app keeps the last 16 successful chat turns locally. Use **Settings → About & updates → Clear chat history** to remove them. Older histories, camera frames, contact lists, task lists, saved notes and SMS records are excluded from chat context.
- The full-access provider adapter stays disabled. Tests use simulated providers to check cancellation, message previews and approval.

## Development

Run the following from the project root with Node 22 or newer and Bash.

```bash
npm ci
npm test
npm run build
```

GitHub Pages serves the project root. Commit the rebuilt app.js, index.html and version.json together, and bump the service worker cache when releasing a new version.

### Android offline UI

After `npm ci`, preview the APK file list with `node scripts/android-ui.cjs android/app/build/generated/saazAssets`. Gradle runs this step before building Android. For a full local build use JDK 17, Android SDK 35 and the Gradle version in the Android workflow. Prepare the Vosk assets as in that workflow. On Linux, run `bash scripts/install-android-voice.sh` for the verified arm64 libraries and Kotlin API, then run `gradle -p android :app:assembleRelease`. The result stays unsigned without a local signing identity.

`ApkUi` maps the HTTPS path `/__saaz_apk__/` to files inside the APK. It keeps Build 51's WebView storage origin so an in-place update can reuse saved data. The new path falls outside the legacy service worker scope. A missing local file returns an error. The WebView allows weather and location lookups plus POST and CORS preflight for the three exact chat endpoints.

Before release, test both paths on a phone.

1. Use a clean test install in airplane mode. Open the app, save a note and task, set a timer, close and reopen the app, and try the camera. Check that reopening preserves both entries.
2. On a separate test install, create a task, note and birthday reminder in Build 51. Install a newer APK with the same signing identity over it without clearing data. Open offline and verify the original entries and a single reminder. Reconnect and check for app updates manually.

### Offline Hindi speech check

The Android installer pins sherpa-onnx v1.13.8. With the current Kokoro pack, 2.0.4 can produce a short sound while skipping Devanagari. Before changing versions, check both Tara and Veer with real voice packs.

After the release build on Linux x64, extract the [matching Linux JNI archive](https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.8/sherpa-onnx-v1.13.8-linux-x64-jni.tar.bz2) and [Kokoro pack](https://github.com/shahbaz-mir/saaz-daily-assistant/releases/download/voices/kokoro-hi.zip). Set `JNI_LIB` to the extracted directory containing the two shared libraries and `KOKORO` to the directory containing `voices.bin`. Set `ANDROID_HOME` and `GRADLE_HOME` to the SDK and Gradle installation directories.

```bash
classes=$(mktemp -d)
cp="android/app/build/tmp/kotlin-classes/release:$ANDROID_HOME/platforms/android-35/android.jar:$GRADLE_HOME/lib/*"
javac -encoding UTF-8 -cp "$cp" -d "$classes" test/VoiceSmoke.java android/app/src/main/java/io/github/shahbazmir/saaz/Polish.java
java -Djava.library.path="$JNI_LIB" -cp "$classes:$cp" io.github.shahbazmir.saaz.VoiceSmoke "$KOKORO"
```

Optionally append extracted Piper pack directories to the last command. The test checks audio energy and duration, including the extra speech from a Hindi prefix before an English sentence. On a phone, listen for the complete sentence and check pronunciation in airplane mode after downloading the pack.

### "Hey Siri, Saaz" (iPhone)
1. Open the **Shortcuts** app → **+** → *Add Action* → search **Open URLs**.
2. Paste `https://shahbaz-mir.github.io/saaz-daily-assistant/?listen=1`.
3. Rename the shortcut to **Saaz** → Done.
4. Now say **"Hey Siri, Saaz"**. Saaz opens and starts listening (tap the circle if iPhone asks for a tap first).

### "Hey Google, open Saaz" (Android)
Install the app to your home screen (Chrome ⋮ → *Install app*), then say "Hey Google, open Saaz".

Note: web apps can't listen when the phone is locked or the app is closed. The wake word works while Saaz is open on screen.

### Build and sign Personal

Use the same web dependencies, Vosk assets and verified voice installer as above. The Personal build adds x86_64 for emulator testing. Run the unsigned build with a new increasing version number. Keep the Personal keystore and its password outside the repository and outside Gradle. Run the signing step on a trusted machine with JDK 17, OpenSSL and Android build tools on PATH.

```bash
GITHUB_RUN_NUMBER=55 gradle -p android -PsaazPersonal=true :app:assembleRelease
bash scripts/sign-personal.sh android/app/build/outputs/apk/release/app-release-unsigned.apk \
  "$PERSONAL_KEYSTORE_PATH" "$PERSONAL_PASSWORD_FILE" 55 Saaz-Personal.apk
```

The signing helper checks the package, version and pinned certificate. The existing automated workflow continues to target the original package. Personal checks the separate GitHub release tag `android-personal-latest` on opening the app and at six-hour intervals while its wake service runs. Future Personal updates require an explicitly published release containing the exact asset `Saaz-Personal.apk` and a description with `Build N` where N matches that APK’s increasing version code. Until the first Personal release exists, the app reports no published update. The user approves installation in Android.

## Android release checklist

Before merging a release change, confirm that the existing signing identity has an encrypted backup. Assess any previous exposure privately. If the key cannot be recovered or its integrity is uncertain, pause releases and plan recovery with the repository owner. Never paste a keystore or password into an issue, PR or log.

1. Restrict the GitHub environment `android-release` to trusted releases from `main`. Set `SAAZ_KEYSTORE_B64` to the Base64-encoded existing keystore and `SAAZ_KEYSTORE_PASS` to its password as environment secrets. The alias is `saaz`. Base64 is only an encoding.
2. Check the public signer independently against [Build 51](https://github.com/shahbaz-mir/saaz-daily-assistant/actions/runs/49153367025) using `apksigner verify --print-certs Saaz.apk`. The pinned SHA-256 is in `scripts/sign-android.sh`. Never change that pin just to pass a failed build.
3. After preserving the identity and retiring the legacy signing workflow, remove obsolete cached signing material and check that no old run can recreate it.
4. The default manual run on main verifies the APK without publishing it. Install the signed test artifact over Build 51 on a test phone without uninstalling. Verify that tasks, notes and reminders survive. Discard the unsigned build input.
5. Build and signing use separate runners. Only the publish job has write access. Pushes build and verify only. To publish, run the workflow manually on main with the verification-only option turned off. A failed signing or identity check blocks publishing.

See [GitHub secrets](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) and [Android app signing](https://developer.android.com/studio/publish/app-signing).

## Code structure (for developers)

| Path | What it does |
|---|---|
| `src/main.js` | App wiring: UI, voice loop (wake → listen → think → speak → follow-up), AI tool calls |
| `src/lib/local.js` | Exact local task, note, time, weather and brief commands |
| `src/lib/budget.js` and `src/lib/transport.js` | Voice choices, local credential removal and disabled legacy adapter |
| `src/lib/free-chat.js` | Text chat, provider selection, timeouts and fallback |
| `src/lib/intents.js` | Fast on-phone intents with no AI call: timers/alarms, "X kholo", "call uthao", yes/no/stop |
| `src/lib/expenses.js` | Bank/UPI SMS → spend entry parser |
| `src/lib/drafts.js` | Creates the single-use message preview for local approval |
| `test/*.test.mjs` | Parser and app tests with simulated phone and AI responses (`npm test`) |
| `android/` | Native app: `WakeService` (offline wake word, barge-in, call-ringing listener), `MainActivity` (WebView bridge `window.SaazNative`), `NotifService`, `SaazAccess`, `SaazTile` |
| `scripts/android-ui.cjs` | Builds the Android-only entry point, script, icons, styles and camera assets |
| `sw.js` | Browser offline cache. Bump `CACHE` on each web release. |

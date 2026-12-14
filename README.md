# Saaz – Daily Assistant

Saaz handles supported commands on your phone. In the ₹0 build, SAAZ makes no requests to hosted AI providers for chat, image analysis or speech synthesis. An old API key cannot trigger a fallback. General AI chat and model-generated actions are unavailable in this build.

## Try it

Open Saaz and speak or type. An API key is unnecessary.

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

## Data and network use

- The Android app still loads GitHub Pages. Updates, fonts, voice pack downloads, system speech services, location and weather may use the internet. Automatic location is off for new installs.
- Phone and cartoon voices use the device speech service or an installed pack. Download Tara or Veer under Voices → Offline for on-device playback.
- Old credentials can remain in this device's browser storage. Settings → ₹0 mode lets you explicitly remove saved keys and voice server addresses. This does not revoke keys at the provider.
- The absent provider transport and the page connection allowlist guard separate layers. Tests simulate providers in memory to check the existing confirmation and cancellation logic. Hosted voice deployment jobs are disabled.

## Development

Run the following from the project root with Node 22 or newer and Bash.

```bash
npm ci
npm test
npm run build
```

GitHub Pages serves the project root. Commit the rebuilt app.js, index.html and version.json together, and bump the service worker cache when releasing a new version.

### "Hey Siri, Saaz" (iPhone)
1. Open the **Shortcuts** app → **+** → *Add Action* → search **Open URLs**.
2. Paste `https://shahbaz-mir.github.io/saaz-daily-assistant/?listen=1`.
3. Rename the shortcut to **Saaz** → Done.
4. Now say **"Hey Siri, Saaz"**. Saaz opens and starts listening (tap the circle if iPhone asks for a tap first).

### "Hey Google, open Saaz" (Android)
Install the app to your home screen (Chrome ⋮ → *Install app*), then say "Hey Google, open Saaz".

Note: web apps can't listen when the phone is locked or the app is closed. The wake word works while Saaz is open on screen.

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
| `src/lib/budget.js` and `src/lib/transport.js` | Voice choices, local credential removal and disabled AI transport |
| `src/lib/intents.js` | Fast on-phone intents with no AI call: timers/alarms, "X kholo", "call uthao", yes/no/stop |
| `src/lib/expenses.js` | Bank/UPI SMS → spend entry parser |
| `src/lib/drafts.js` | Creates the single-use message preview for local approval |
| `test/*.test.mjs` | Parser and app tests with simulated phone and AI responses (`npm test`) |
| `android/` | Native app: `WakeService` (offline wake word, barge-in, call-ringing listener), `MainActivity` (WebView bridge `window.SaazNative`), `NotifService`, `SaazAccess`, `SaazTile` |
| `sw.js` | Offline cache; bump `CACHE` on every release |

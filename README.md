# Saaz – Daily Assistant

A personal, Alexa-style assistant that runs on your phone. Talk to it (or type), and it answers out loud.
Runs free on Groq (fastest) or Google Gemini's free API tier, or on Claude if you have API credits.

## What it can do
- **Voice**: tap 🎤 and speak; replies are read aloud (English, Hindi, Urdu).
- **To-dos**: "Add pay electricity bill to my list", "What's on my list?", "Mark the bill as done".
- **Reminders**: "Remind me at 6 pm to call Ammi". You get a notification while the app is open.
- **Morning brief**: weather in your city, top headlines, your to-dos and today's reminders.
- **Anything current** via web search: weather, news, cricket scores, gold price, prayer times.

## Use it on your phone
1. Open the app link (GitHub Pages) in Chrome (Android) or Safari (iPhone).
2. Get a free Groq key: go to https://console.groq.com/keys, sign in with Google, tap *Create API Key*, copy it.
   Settings → AI brain: *Groq (free, fastest)* → paste the key → Save. (Optional: also add a Gemini key below as a backup.)
   Or use a free Gemini key instead: go to https://aistudio.google.com/apikey, sign in with Google, tap *Create API key*, copy it.
   Settings → AI brain: *Google Gemini (free)* → paste the key, your name and city → Save.
   (Optional: switch AI brain to *Claude* and paste a Claude API key if you have paid credits.)
3. Settings → *Allow reminder notifications*.
4. Add to home screen: Chrome menu ⋮ → *Install app* / Safari Share → *Add to Home Screen*.

Your API key, tasks and chat history are stored only on your phone (browser storage). They are never put in this repo.

## Development
The app is plain HTML/CSS/JS. `src/main.js` is bundled with the Anthropic SDK into `app.js`:

```bash
npm install
npm run build
```

Commit the rebuilt `app.js`; GitHub Pages serves the repo root.

## Limits
- Reminders fire only while the app is open (or recently open) on the phone. Phones stop web apps in the background.
- The free Gemini tier has daily limits; if you hit one, wait and try again. Claude usage is billed to your Claude API account.

## Talk to it like Siri / Alexa
- **Voice tab**: tap the big circle and speak. Saaz answers out loud and keeps listening for a follow-up.
- **Wake word**: with *Wake word* switched on and the app open on screen, just say **"Saaz"** (or "Hey Saaz, play Kun Faya Kun").
- **Actions**: "play …" (YouTube / YouTube Music), "call +91…", "WhatsApp …", "directions to …", "set a 10 minute timer".
- **Open with a link that starts listening**: `https://shahbaz-mir.github.io/saaz-daily-assistant/?listen=1`

### "Hey Siri, Saaz" (iPhone)
1. Open the **Shortcuts** app → **+** → *Add Action* → search **Open URLs**.
2. Paste `https://shahbaz-mir.github.io/saaz-daily-assistant/?listen=1`.
3. Rename the shortcut to **Saaz** → Done.
4. Now say **"Hey Siri, Saaz"**. Saaz opens and starts listening (tap the circle if iPhone asks for a tap first).

### "Hey Google, open Saaz" (Android)
Install the app to your home screen (Chrome ⋮ → *Install app*), then say "Hey Google, open Saaz".

Note: web apps can't listen when the phone is locked or the app is closed. The wake word works while Saaz is open on screen.

## Message approval on Android

Saaz previews one recipient, channel and message at a time. A clear yes on the next turn approves that draft once. Stop, another request or three minutes without approval clears it. WhatsApp text auto-send requires the updated Android app and a matching chat and draft. Check WhatsApp before retrying an unconfirmed send. For voice notes, check the chat and tap Send in WhatsApp.

## Code structure (for developers)
| Path | What it does |
|---|---|
| `src/main.js` | App wiring: UI, voice loop (wake → listen → think → speak → follow-up), AI tool calls |
| `src/lib/intents.js` | Fast on-phone intents with no AI call: timers/alarms, "X kholo", "call uthao", yes/no/stop |
| `src/lib/expenses.js` | Bank/UPI SMS → spend entry parser |
| `src/lib/drafts.js` | Creates the single-use message preview for local approval |
| `test/*.test.mjs` | Parser and app tests with simulated phone and AI responses (`npm test`) |
| `android/` | Native app: `WakeService` (offline wake word, barge-in, call-ringing listener), `MainActivity` (WebView bridge `window.SaazNative`), `NotifService`, `SaazAccess`, `SaazTile` |
| `sw.js` | Offline cache; bump `CACHE` on every release |

Build: `npm run build` (bundles to `app.js`). Test: `npm test`. Pushing to `main` deploys the web app (GitHub Pages) and, for `android/` changes, builds `Saaz.apk`.

Voice UX follows smart-speaker patterns: a clear listening earcon and a softer "got it" earcon, music pauses while you speak, a very clear "Saaz" cuts in while Saaz is talking (barge-in), quick end-of-speech detection, and follow-up listening after every answer.

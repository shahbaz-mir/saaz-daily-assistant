# Saaz – Daily Assistant

A personal, Alexa-style assistant that runs on your phone. Talk to it (or type), and it answers out loud.
Powered by Claude.

## What it can do
- **Voice**: tap 🎤 and speak; replies are read aloud (English, Hindi, Urdu).
- **To-dos**: "Add pay electricity bill to my list", "What's on my list?", "Mark the bill as done".
- **Reminders**: "Remind me at 6 pm to call Ammi". You get a notification while the app is open.
- **Morning brief**: weather in your city, top headlines, your to-dos and today's reminders.
- **Anything current** via web search: weather, news, cricket scores, gold price, prayer times.

## Use it on your phone
1. Open the app link (GitHub Pages) in Chrome (Android) or Safari (iPhone).
2. Settings → paste your Claude API key (from console.anthropic.com → API Keys), your name and city → Save.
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
- API usage is billed to your Claude API account.

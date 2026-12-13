---
title: Saaz Voice
emoji: 🎙️
colorFrom: yellow
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

Free Hindi voice server for the Saaz assistant, using AI4Bharat Indic Parler-TTS (Apache 2.0).

POST /tts with JSON {"text": "...", "description": "..."} returns a WAV file.
Secrets: HF_TOKEN (a Hugging Face token whose account accepted the model terms), optional SAAZ_KEY (then send it as the x-saaz-key header).

# Submission answers (IRIS 5 Hackathon form)

Each block is plain text, ready to paste. Limited fields are under 1,000 characters.

## Project name

```text
Firsthand
```

## Short description

```text
Firsthand is a Chrome extension that lets Deaf people speak for themselves in Google Meet. You sign to your camera, IRIS 5 turns it into English, and your words are spoken into the call. A Sign-Speak avatar signs what everyone else says.
```

## What problem does it solve, and who is it for?

```text
Meetings run on speech. Captions let a Deaf signer follow along, but not answer. They type in chat while the conversation moves on, or need an interpreter booked in advance, and many everyday meetings never get one.

Firsthand is for Deaf and hard of hearing ASL users who work with hearing colleagues. It adds a small panel to Google Meet:

- Sign to your camera, hands-free. When you stop, your sentence is spoken into the call from your own tile and posted in chat with your name.
- When colleagues talk, an avatar signs their words, with the English underneath.
- You stay in control. If IRIS 5 is unsure, the sentence waits for you to check it. If a spoken line was wrong, you can correct it.

So a Deaf person can introduce themselves, ask a question or disagree at the moment it matters. Colleagues install nothing.

Firsthand does not replace a qualified interpreter. It is for the meetings that don't have one.
```

## Which parts are new?

```text
All of it. The first commit is dated 19 Dec 2026, after API access opened, and everything was built during the Submission Period:

- The Google Meet extension: the panel, speaking through the user's Meet microphone, and hearing the call through tab capture
- Hands-free signing to speech, using IRIS 5 and Sign Activity Detection
- Speech to signing: each sentence colleagues say is sent to the live avatar
- The safeguards: a check for unsure sentences, corrections, pause
- A slower backup mode for networks that block live video connections
- The server that keeps the API key private
- The website, browser demo and automated tests

Earlier work: the tab-capture approach follows a pattern from my earlier extension, Signvrse. No code was copied. Third-party parts: ElevenLabs (optional voice), Hono, esbuild and the Atkinson Hyperlegible font.
```

## Working prototype

```text
In your browser, nothing to install (1 minute):
https://firsthand-74uy.onrender.com/try.html
Sample mode needs no camera. Live mode uses yours. The first load can take up to a minute while the free server wakes.

In Google Meet (about 3 minutes, Chrome or Edge 116+):
1. Download and unzip the extension from https://firsthand-74uy.onrender.com/#install (steps with pictures).
2. Open chrome://extensions, turn on Developer mode, click Load unpacked and choose the folder.
3. Enter your name in the settings page that opens, and click Save.
4. Join a Meet call and click the Firsthand icon once. It shows ON.
5. Sign a sentence, then lower your hands. When someone else talks, the avatar signs.

Testing alone? Join the same call from your phone and talk there to see the avatar. To hear your own signed words, turn on "Also play my Firsthand voice on this computer" in settings.

No account or API key needed. Free through January 5, 2027.
```

## How is Sign-Speak's technology integrated?

```text
IRIS 5 is how the user speaks. Without it there is no product.

Each user has one Sign-Speak realtime session over WebRTC. It does three jobs:
- slr: IRIS 5 View reads each whole sentence, with IRIS 5 Glimpse for the live preview. Sign Activity Detection starts and stops it, so there is no button to press.
- asr: asr.1 turns the meeting's audio into text.
- slg: slg.3.md signs each finished sentence as a live avatar.

Endpoints: POST /v1/realtime/client_secrets (our server) and /v1/realtime/calls (the browser). If WebRTC is blocked, Firsthand switches to /v1/sign/translations with IRIS 5 and /v1/sign/generations.

Voice: the hosted version uses ElevenLabs because it starts faster, and falls back to Sign-Speak's /v1/audio/speech (tts.1).

We chose whole sentences over continuous mode because accuracy matters more when the words are spoken in your name. The API key never leaves our server.
```

## Technical verification

```text
Public repository, with full history from 19 Dec 2026:
https://github.com/moses946/firsthand

Hosted demo: https://firsthand-74uy.onrender.com/try.html

Where Sign-Speak is used:
- shared/src/session-config.ts: the realtime session (IRIS 5, asr, slg, Sign Activity Detection)
- shared/src/realtime.ts: the WebRTC connection and events
- shared/src/controller.ts: from IRIS 5 text to speech
- shared/src/relay.ts: from meeting speech to the avatar
- server/src/app.ts: client secrets and the REST backup

Tests: 59 unit tests (npm test) and 7 browser tests (npm run smoke). Two browser tests play a clip of Sign-Speak's avatar signing through a fake camera to the real IRIS 5, and check that speech comes out of the microphone. In the 21 Dec run, speech started about 2 to 4 seconds after the hands went down.

Our API usage should show realtime sessions with slr, asr and slg, plus translations, generations and speech calls.
```

## Code repository link

```text
https://github.com/moses946/firsthand
```

## Product feedback

**How easy was the API to use?** Suggested: 4. It's your call.

**What worked well?**

```text
One realtime session carries recognition, speech recognition and the avatar, so we had one connection to manage instead of three. Sign Activity Detection with autotrigger gave us hands-free signing with very little code. Client secrets made it simple to keep the key off the browser.
```

**What should we improve?**

```text
- Document the realtime events in the spec, especially slr.transcript.delta segments and whether a final segment can still change.
- Publish speed and accuracy for each eagerness level. We dropped continuous mode after seeing its accuracy cost with Glance.
- Add streaming and more voices to text to speech. Sentences took 1.2 to 3.6 seconds before any audio could play, so we added a second provider.
- Accept WebM in sign/translations. Chrome's recorder makes WebM by default, and our clips were rejected.
```

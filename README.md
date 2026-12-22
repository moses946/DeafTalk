# 🤟 DeafTalk: a two-way ASL voice in Google Meet

**Sign to your camera and the meeting hears you. Everything said in the meeting is captioned and signed by an avatar, right beside the call.**

DeafTalk is a Chrome extension for **Google Meet**, plus a small server, built on the [Sign-Speak API](https://docs.sign-speak.com): **IRIS 5** sign recognition, the live signing avatar, speech recognition and text to speech. It is an entry to the [IRIS 5 Hackathon](https://www.sign-speak.com/hackathon).

> **Judges, start here**
> - **Try it in your browser, no install:** https://deaftalk-hbc0.onrender.com/try.html. Turn your sound on.
>   - *Sample mode* needs no camera: a clip signed by Sign-Speak's avatar (not a person) stands in for you, and IRIS 5 really reads it.
>   - *Live mode* uses your own camera.
> - **Try it in Google Meet:** [install the extension](#install-and-first-call) (2 minutes, load unpacked).
> - **Demo video (3 min):** _link added at submission_

![DeafTalk web demo: the signer's tile, the avatar signing a colleague's words, live captions and the Sign button](docs/screenshot-signing.png)

---

## Contents
1. [The problem](#the-problem)
2. [What DeafTalk does](#what-deaftalk-does)
3. [How it integrates with Google Meet](#how-it-integrates-with-google-meet)
4. [Install and first call](#install-and-first-call)
5. [Architecture](#architecture)
6. [The two flows, step by step](#the-two-flows-step-by-step)
7. [Three modes: live, clip, sample](#three-modes-live-clip-sample)
8. [How it uses the Sign-Speak API](#how-it-uses-the-sign-speak-api)
9. [Measured results](#measured-results)
10. [Server API](#server-api)
11. [Accessibility](#accessibility)
12. [Privacy and safety](#privacy-and-safety)
13. [Development and tests](#development-and-tests)
14. [Project layout](#project-layout)
15. [Limitations](#limitations)
16. [Troubleshooting](#troubleshooting)

---

## The problem

Meetings run on speech. A Deaf professional in a Google Meet call can read captions, if they're on. They can't **take the floor** or **be heard** without an interpreter. Interpreters are booked days ahead, and most meetings never get one. Typing in chat is slow and easy to miss, and it leaves Deaf colleagues a step behind, working in their second language.

## What DeafTalk does

| | |
|---|---|
| **Hands-free** | Just sign toward your camera. Sign-Speak's **Sign Activity Detection** notices when you start and stop signing (it watches your gaze, so other hand movements mostly don't count), so there's nothing to press. |
| **Be heard** | When you stop signing, IRIS 5 reads the whole sentence and it's spoken into the call **through your own Meet microphone**, in a natural voice, so Meet's speaking indicator shows it's you. The whole sentence is also posted in the chat as *“James (via ASL): …”*. |
| **Stay in control** | Every line you said is listed in the panel with a **Correct** button, which says *“Correction: …”*. Each sentence is shown for 1.5 seconds before it is spoken, and <kbd>Esc</kbd> stops it. If IRIS 5 is unsure (confidence below 60%), it waits for you to check it. **Pause** stops detection (for example while you stretch or talk to someone in the room). |
| **Follow along** | Click the DeafTalk icon once per meeting and DeafTalk hears the call. The Sign-Speak avatar signs each sentence colleagues say, with the sentence written under it. |
| **Nothing for colleagues to install, nothing hidden from them** | Hearing colleagues hear a voice and read a chat line, in plain Google Meet. When DeafTalk starts, one chat line says it is on, that an AI speaks for the signer and can be wrong, and that the meeting's sound goes to Sign-Speak. |

Optional settings bring back the older, more deliberate style: **check each sentence before it's spoken**, **announce me first** (raise hand + chime + “James has something to say”), and **push-to-sign** (<kbd>Alt</kbd>+<kbd>S</kbd> to start and finish). The Sign button always works as a manual override. DeafTalk is **not a replacement for a qualified interpreter**: for important meetings, book one.

---

### How it differs from similar IRIS 5 projects

- **[Sign On-Call](https://github.com/kartikey54/sign-on-call)** helps Deaf engineers during incidents, with live signing, captions and an avatar in its own web app, where teammates open its page to hear replies. DeafTalk works inside the Google Meet call people are already in, and colleagues open nothing.
- **[SignMinutes](https://github.com/ClearRaZ/signminutes)** turns signing and speech into one written timeline and meeting minutes. DeafTalk gives the signer a voice during the meeting, and signs the meeting back to them.

---

## How it integrates with Google Meet

### Why a Chrome extension

There were three ways to plug into Meet. We tested the facts behind each one (sources in [docs/RESEARCH.md](docs/RESEARCH.md)).

| Option | Hears the meeting? | Can speak into the meeting? | Can judges and users install it today? | Verdict |
|---|---|---|---|---|
| **Meet Media API** | Yes, receive-only WebRTC | **No**, receive-only | **No**: every participant must be in Google's Developer Preview, and the API **shuts down on 15 Jan 2027** | Rejected |
| **Meet add-on** (side panel / main stage) | **No** access to call audio or captions | **No** | Needs a Workspace account, and Google review to publish | Deferred |
| **Chrome extension** | **Yes**, by capturing the Meet tab's sound | **Yes**, through Meet's own microphone | Yes: load unpacked in 2 minutes | **Chosen** |

### What happens inside a Meet tab

The extension runs two content scripts on `https://meet.google.com/*` from `document_start`, before Meet asks for the microphone or opens any connection.

0. **Hands-free signing.** The realtime session is created with Sign-Speak's `sign_activity_detection: { enabled: true, autotrigger: true }` (beta `sign-activity-detection`). Sign-Speak sends `sign_activity_detection.activity` (`signing` / `idle`) and starts and stops IRIS 5 recognition itself, so DeafTalk only listens for the resulting `slr.transcript.done`.
1. **Microphone hook (`getUserMedia`).** When Meet asks for the mic, DeafTalk returns a **mixed track**: your real mic (off by default) plus DeafTalk's speech bus. Meet sends that track to everyone, so DeafTalk's voice simply *is* your microphone. Each request gets its own clone of the mix, so Meet stopping or swapping a track never breaks DeafTalk (`MicMixer`, [`shared/src/audio.ts`](shared/src/audio.ts)).
2. **Meeting audio (toolbar icon → `chrome.tabCapture`).** Clicking the DeafTalk icon on the Meet tab (or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>) lets Chrome capture that tab, with no picker. An offscreen document opens the tab's audio, plays it back to your speakers (capture mutes the tab), and streams it as 16 kHz PCM to the Meet tab, where it becomes a local track for Sign-Speak speech recognition (`extension/src/offscreen.ts`, `PcmTrack`). Hooking Meet's own `RTCPeerConnection` audio is kept as a fallback, and a tab share from the panel as a last resort.
3. **The panel.** Once you're in a call (Meet's "Leave call" button exists), a floating, draggable DeafTalk panel mounts in a shadow root, so Meet's styles and DeafTalk's can't collide ([`shared/src/panel.ts`](shared/src/panel.ts)).
4. **Meet helpers** ([`extension/src/meet-dom.ts`](extension/src/meet-dom.ts)) find Meet's buttons by their accessible labels:
   - **Unmute only to speak:** many Deaf users keep Meet muted. DeafTalk unmutes, speaks, then mutes again 1.2 s after the last line. The chime and the words share one unmute.
   - **Raise and lower hand** around your turn.
   - **Post to chat:** "James (via ASL): …", so there's a written record.

   Each helper fails quietly if Meet changes its layout. The voice and the panel keep working.
5. **Network requests go through the extension's background worker**, which only fetches an allowlist: the DeafTalk server's routes and Sign-Speak's call endpoints. Requests from the Meet page itself would hit mixed-content and private-network rules, and Meet's Content Security Policy.

### What hearing colleagues experience

- They install nothing.
- When you finish a signed sentence, they hear it (*“Can we go back to the last slide?”*) from **your tile**: Meet's speaking indicator shows it's you, exactly as if you'd spoken.
- The same line appears in the **chat** as *“James (via ASL): …”*, a written record that also makes clear the voice is synthetic.
- With *Announce me first* on, they also see your hand go up and hear a chime and *“James has something to say.”* before your first sentence of a turn.

### Permissions the extension asks for

| Permission | Why |
|---|---|
| `https://meet.google.com/*` | Run the hooks and the panel in Meet. |
| `https://api.sign-speak.com/*` | The realtime call endpoints (WebRTC offer and answer). |
| `https://deaftalk-hbc0.onrender.com/*` | The hosted DeafTalk server. |
| `storage` | Your settings (name, voice, model, caption size). |
| `tabCapture` | Hear the meeting when you click the DeafTalk icon on the Meet tab. |
| `offscreen` | A hidden page that captures the tab's sound and keeps playing it to your speakers. |
| Optional: your own server's address | Asked only if you set a self-hosted server in settings. |

The camera and microphone use Meet's existing permission, so DeafTalk doesn't ask for its own. Tab capture needs no prompt: clicking the icon is the permission.

---

## Install and first call

1. **Get the extension.** Download `deaftalk-extension.zip` from [the DeafTalk website](https://deaftalk-hbc0.onrender.com/#install) (it has the same steps with pictures) or the [Releases](../../releases) page, and unzip it. Or build it yourself: `npm ci && npm run build` (output in `dist/extension`).
2. Open `chrome://extensions`, turn on **Developer mode** (top right), click **Load unpacked** and choose the folder. Chrome or Edge 116+ is required; no Chrome Web Store account is needed.
3. The **DeafTalk settings** page opens.
   - Enter **your name** (used in the chat line, and in the announcement if you turn it on).
   - Choose a voice.
   - The defaults are hands-free on, review off, announcement off.
   - Press **Save**. The hosted server address is already filled in.
4. **Join a Google Meet call.** The DeafTalk panel appears at the bottom right. Press **Start DeafTalk** and wait for **Ready**.
5. **Sign:** the panel says *“Hands-free on: just sign toward the camera.”* Sign, and the panel shows *“Signing detected…”* and a live preview of your words. When you stop, the sentence is spoken to the meeting. Use **Correct** to fix a line, or **Pause** to stop detection. <kbd>Alt</kbd>+<kbd>S</kbd> still starts and finishes signing by hand.
6. **Listen:** click the **DeafTalk icon** in Chrome's toolbar once per meeting (or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>). It shows **ON**, and DeafTalk hears the meeting through `chrome.tabCapture`, with no share picker. If DeafTalk wasn't started yet, the same click starts it. When colleagues talk, the avatar signs and the line it is signing appears under it. Click the icon again to stop. (Pin the icon: puzzle-piece menu → pin DeafTalk.)

Settings you can change later:
- the recognition model: View (default), Glance (a little faster, a little less accurate) or Gaze (slowest)
- hands-free mode, where signing toward the camera starts and stops recognition
- **speak while I sign** (off by default, needs review off): words IRIS 5 has locked are spoken a few at a time while you are still signing, and the rest when you stop. It only helps long sentences and costs accuracy, because IRIS 5 commits to words before it has seen the whole sentence. Chat and the *Said to the meeting* list get the whole sentence once
- the avatar
- caption size, from 18 to 40 px
- whether your real mic sound is also sent
- sample mode

---

## Architecture

```mermaid
flowchart LR
  subgraph TAB["Google Meet tab"]
    direction TB
    GUM["getUserMedia hook<br/>Meet mic = real mic + DeafTalk speech<br/>MicMixer"]
    RPC["RTCPeerConnection hook<br/>colleagues' audio<br/>RemoteAudioCollector"]
    UI["DeafTalk panel<br/>avatar, captions, Sign, review"]
    CTRL["Controller<br/>turn-taking state machine"]
    ENG["FallbackEngine<br/>live first, clip if needed"]
    DOM["Meet helpers<br/>unmute, raise hand, chat"]
    UI <--> CTRL
    CTRL --> ENG
    CTRL --> DOM
    CTRL -- "speech MP3" --> GUM
    RPC -- "meeting audio" --> ENG
  end
  BG["Extension background worker<br/>allowlisted fetch"]
  SRV["DeafTalk server on Render<br/>holds the Sign-Speak key"]
  SS[("Sign-Speak API")]
  PEOPLE(("Hearing colleagues"))

  CTRL -. "session, speak, recognize, sign" .-> BG
  BG --> SRV
  SRV -- "client secrets, TTS, IRIS 5 clips, avatar clips" --> SS
  ENG == "live: camera and meeting audio up, avatar and events down" ==> SS
  GUM == "Meet's own WebRTC" ==> PEOPLE
```

| Component | File | Job |
|---|---|---|
| **Server** | [`server/src/app.ts`](server/src/app.ts) | Holds the Sign-Speak secret key. Mints one-session realtime secrets (session config fixed on the server), text to speech, IRIS 5 clip recognition, avatar clips. Origin allowlist and per-client rate limits. Also serves the web demo. |
| **Sign-Speak client** | [`shared/src/signspeak.ts`](shared/src/signspeak.ts) | REST calls: client secrets, `audio/speech`, `sign/translations` (polled), `sign/generations` (polled). |
| **Session config** | [`shared/src/session-config.ts`](shared/src/session-config.ts) | One realtime session with `slr` (IRIS 5 View on whole sentences, Glimpse live preview at 4 updates a second; continuous mode only with *speak while I sign*) + `asr` (`asr.1`) + `slg` (`slg.3.md`, solid backdrop). The announcement lines. |
| **Realtime client** | [`shared/src/realtime.ts`](shared/src/realtime.ts) | WebRTC as in Sign-Speak's realtime guide: audio section first, trickle ICE, `sign-speak-events` data channel, events queued until `session.admitted`. |
| **Clip engine and fallback** | [`shared/src/clip-engine.ts`](shared/src/clip-engine.ts) | Clip mode: records the camera (MP4), IRIS 5 via REST, avatar as rendered clips. `FallbackEngine` switches to it if the live session can't connect. |
| **Controller** | [`shared/src/controller.ts`](shared/src/controller.ts) | Turn-taking: ready → signing → reviewing → speaking. The listen flow runs alongside. Knows nothing about Meet or the DOM. |
| **Relay** | [`shared/src/relay.ts`](shared/src/relay.ts) | Meeting sentence (`asr.transcript.done`) → avatar (`slg.render`), with `AUTO_SLG` detection so nothing is signed twice. |
| **Audio** | [`shared/src/audio.ts`](shared/src/audio.ts) | `MicMixer` (mixed mic, chime, MP3 playback, level meter), `RemoteAudioCollector`. |
| **Panel and theme** | [`shared/src/panel.ts`](shared/src/panel.ts), [`shared/src/theme.css`](shared/src/theme.css) | The accessible UI, shared by the extension and the web demo. |
| **Extension** | [`extension/src/`](extension/src) | `main-world.ts` (hooks and boot), `bridge.ts` (settings, messaging), `background.ts` (allowlisted fetch), `meet-dom.ts`, `options.ts`. Manifest in [`extension/static/manifest.json`](extension/static/manifest.json). |
| **Web demo** | [`web-demo/`](web-demo) | A pretend Meet call beside the real panel; sample and live modes. |

Deeper notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/RESEARCH.md](docs/RESEARCH.md).

---

## The two flows, step by step

### Sign → speech (the Deaf participant is heard)

```mermaid
sequenceDiagram
  autonumber
  actor D as Deaf participant
  participant P as DeafTalk panel
  participant S as Sign-Speak
  participant M as Meet mic (mixed track)
  actor H as Hearing colleagues
  D->>S: signs toward the camera (already streaming)
  S-->>P: sign_activity_detection.activity "signing"
  Note over S: autotrigger starts IRIS 5
  S-->>P: slr.transcript.delta (live preview)
  D->>S: stops signing
  S-->>P: sign_activity_detection.activity "idle"
  S-->>P: slr.transcript.done "Can we go back to the last slide?" (confidence 0.9)
  Note over P: confidence >= 0.6: no review needed
  P->>S: POST /api/speak → ElevenLabs Flash, or Sign-Speak tts.1
  S-->>P: MP3
  P->>M: unmute, play the sentence, re-mute
  M->>H: hears it from James's tile, sees the chat line
```

### Speech → sign (the Deaf participant follows along)

```mermaid
sequenceDiagram
  autonumber
  actor H as Hearing colleague
  participant R as RemoteAudioCollector
  participant S as Sign-Speak (realtime)
  participant P as DeafTalk panel
  actor D as Deaf participant
  H->>R: speaks in Meet
  R->>S: meeting audio track (asr)
  S-->>P: asr.transcript.delta (live caption)
  S-->>P: asr.transcript.done "Revenue is up twelve percent."
  P->>S: slg.render (our relay)
  S-->>P: avatar video track + slg.render.started/done
  P->>D: caption + avatar signing
```

**Why we relay ourselves:** Sign-Speak's v1 API has **no single "sign to speech" or "speech to sign" call**. The realtime session accepts only `slr`, `asr` and `slg`, and has no audio output. So DeafTalk chains the steps. Another team reported the avatar signing recognised speech by itself, but the docs don't promise it. DeafTalk relays every sentence, and if the avatar starts signing a sentence we didn't send, the `AUTO_SLG` detector switches our relay off so nothing is signed twice.

---

## Three modes: live, clip, sample

| Mode | When | Sign → text | Meeting captions | Avatar |
|---|---|---|---|---|
| **Live** (hands-free) | Default | Sign Activity Detection starts and stops realtime IRIS 5 over WebRTC; each sentence is read whole and spoken when you stop | Yes, realtime `asr` | Live avatar video |
| **Clip** | **Automatic** if the live session can't connect (firewalls that block WebRTC, network errors). The panel says so. | Press Sign / Done: your signing is recorded as MP4, then `/api/recognize` → IRIS 5 REST, about 15–35 s (hands-free needs the live session) | Off | Rendered avatar clips (`/api/sign`) |
| **Sample** | Web demo default, or the extension's settings | A clip signed by Sign-Speak's avatar stands in for the camera; **IRIS 5 really reads it**, starting when you press Start | The demo colleagues' known lines | Real Sign-Speak avatar clips |

---

## How it uses the Sign-Speak API

| Need | Sign-Speak | Model |
|---|---|---|
| Keep the key off browsers | `POST /v1/realtime/client_secrets` (server) | n/a |
| Live session | WebRTC `POST /v1/realtime/calls`, data channel `sign-speak-events`, betas `slr-continuous` and `sign-activity-detection` | n/a |
| Hands-free start and stop | `slr.sign_activity_detection { enabled, autotrigger }`, events `sign_activity_detection.activity` | IRIS 5 Glance or higher (billed per connected minute) |
| Signing → English, live | realtime `slr`: `slr.start/stop`, `slr.transcript.delta/done` | **IRIS 5 View** final, Glimpse interim |
| Meeting audio → captions | realtime `asr`: `asr.transcript.delta/done` | `asr.1` |
| Captions → avatar, live | realtime `slg`: `slg.render`, `slg.render.started/done` | `slg.3.md` |
| Your words → the meeting | `POST /v1/audio/speech` (synchronous MP3), or ElevenLabs when `ELEVENLABS_API_KEY` is set | `tts.1` / `eleven_flash_v2_5` |
| Signing → English, clip mode | `POST /v1/sign/translations` (inline base64) + polling | IRIS 5 Glance / View / Gaze |
| Avatar clip, clip mode | `POST /v1/sign/generations` + polling | `slg.3.md` (720p) |

Published median times from `slr.stop` to final text: Glimpse 0.86 s, Glance 1.91 s, **View 2.09 s**, Gaze 3.37 s. DeafTalk reads whole sentences by default: Sign-Speak measures continuous mode (words locked while you sign) at a median 3.3 s per word and 4.1% lower BLEURT with Glance, so it is only used for *speak while I sign*. The browser console logs `[DeafTalk signing] … text N s after you stopped` for each sentence. The default limit is **2 live sessions per account**; extra sessions wait in Sign-Speak's waiting room, and the panel shows the queue position.

---

## Measured results

**Real human signer.** One clip so far: a small crop of the signer in Sign-Speak's documentation video, read through the REST API (19 and 22 Dec 2026). Signed: *"Hello, how are you feeling today? How's your day been so far? Can you tell me more about your plans for the weekend?"*

| Model | IRIS 5 output | Confidence |
|---|---|---|
| View (default) | "Hello, how are you feeling today? What are your plans for the weekend?" | 0.87 |
| Gaze | "How are you feeling today? Can you tell me about your plans for the weekend?" | 0.89 |
| Glance | "Hello, how are you feeling today? Tell me more about your plans for the weekend." | 0.89 |

Every model dropped the second sentence, and none of them was unsure about it. One low-resolution clip is not a benchmark, but it is why DeafTalk shows each sentence before speaking it.

**Sign-Speak's own avatar as the signer.** This checks that the pipeline works, not how well it reads people: "Can we go back to the last slide?" was read exactly, at 0.98 (REST, Glance).

To measure it properly, `scripts/iris-eval.mjs` reads a folder of clips with View and Gaze, flags likely changes of meaning (a lost negation, number, question or sentence), and shows what each confidence threshold would have let through.

Other checks:
- **Hands-free, no keys:** in the end-to-end test (sample engine emitting Sign Activity Detection events), the sentence left the mic at 0.20 RMS with one unmute and no raised hand, and the chat line was posted (5 of 5 runs).
- **Speech reaches the meeting:** measured on the far side of a real WebRTC connection, the mic track's level was 0.23 RMS while DeafTalk spoke, against 0.0000024 otherwise.
- **Accessibility:** axe-core reports **0 WCAG 2.2 AA violations** for the extension panel and the whole web demo.
- **Finding:** Chrome's MediaRecorder **WebM** clips are rejected by IRIS 5 ("Could not measure the duration of the file"), so DeafTalk records **MP4**.

Measured on the hosted server (20 Dec): `/api/speak` took 1.2 s ("Yes.") to 3.6 s (121 characters) with Sign-Speak `tts.1`, which is why ElevenLabs Flash is used when configured. End-to-end live latency in a real Meet call has been confirmed working but not yet timed.

---

## Server API

| Route | Body | Returns |
|---|---|---|
| `GET /api/health` | n/a | `{ ok: true }` |
| `POST /api/session` | `{ model?, handsFree?, avatar?, background? }` (only safe values are accepted) | `{ client_secret, expires_at, ice_servers, session }` for one realtime session (120 s to connect) |
| `POST /api/speak` | `{ text, voice? }` (up to 600 characters) | `audio/mpeg` |
| `POST /api/recognize?model=iris.5.glance` | raw `video/mp4` or `video/webm` (up to 25 MB) | `{ text, confidence, segments, model, seconds }` |
| `POST /api/sign` | `{ text, avatar? }` | `{ url, duration }` (avatar clip) |

Quota and rate errors (402, 429, 503, 504) are passed through so the UI can explain them; other upstream errors become 502.

| Variable | Meaning |
|---|---|
| `SIGN_SPEAK_API_KEY` | Sign-Speak secret key (`s8k_sk_…`). Without it, the demo is still served and the API answers 503. |
| `ELEVENLABS_API_KEY` | Optional. Natural voices for the spoken English (ElevenLabs, `eleven_flash_v2_5`, fast). Without it, or if ElevenLabs fails, Sign-Speak `tts.1` speaks. `/api/health` shows which voice is in use. |
| `ELEVENLABS_VOICE_FEMALE`, `ELEVENLABS_VOICE_MALE` | Optional exact ElevenLabs voice ids for the *Female* and *Male* voice settings. Without them, the server picks a female and a male voice from the account's default voices. |
| `ELEVENLABS_MODEL` | Optional. Defaults to `eleven_flash_v2_5`. |
| `ALLOWED_ORIGINS` | Extra web origins allowed to call the API (Meet and the demo's own origin are always allowed). |
| `SIGN_SPEAK_AUTH_HEADER` | `x-api-key` sends the key in `X-API-Key` instead of `Authorization: Bearer`. |
| `PORT` | Default 8787. |

---

## Accessibility

| Token | Colour | Use |
|---|---|---|
| Text / background | `#0B0C0C` / `#FFFFFF` | 19.8:1 |
| Primary | `#1D70B8` (hover `#003078`) | Sign button, links |
| Focus | `#FFDD00` ring + `#0B0C0C` outline | GOV.UK focus style |
| Alert | `#FFDD00` background, `#0B0C0C` text | "Telling the meeting you have something to say" |
| Success / error | `#00703C` / `#D4351C` | messages |
| Captions | white on `rgba(0,0,0,0.85)` | DCMP / FCC caption style |
| Speakers | Okabe–Ito `#E69F00 #56B4E9 #009E73 #F0E442 #0072B2 #D55E00 #CC79A7` | always with the name |

- **Palette:** the GOV.UK Design System colours, where every text pair is WCAG AA or better.
- **Type:** Atkinson Hyperlegible; captions are 24 px by default (18–40 px).
- **Keyboard:** fully usable without a mouse (<kbd>Alt</kbd>+<kbd>S</kbd>, <kbd>Enter</kbd>, <kbd>Esc</kbd>), with targets of at least 44 px.
- **Screen readers:** live regions for finished captions and status.
- **Preferences:** `prefers-color-scheme` (dark theme), `prefers-contrast: more` (black and white), `prefers-reduced-motion`.
- **Visual-first:** every alert is visual; nothing is sound-only for the Deaf user.

## Privacy and safety

- Camera video and meeting audio go to Sign-Speak only while DeafTalk is on. The words to be spoken go to the voice service (ElevenLabs when configured, otherwise Sign-Speak `tts.1`). DeafTalk stores no video, audio or transcripts.
- A live session closes itself after 10 minutes with no signing or speech, and after 60 minutes in all; the web demo also closes it when its tab has been hidden for 2 minutes. The server refuses session requests without an `Origin` header and has a daily budget (`SESSIONS_PER_DAY`, `CLIPS_PER_DAY`).
- The Sign-Speak secret key stays on the server. Browsers get one-session secrets that expire in 120 s if unused.
- By default (review is a setting) each sentence is shown for 1.5 seconds before it is spoken, and <kbd>Esc</kbd> stops it. Unsure sentences wait for the signer, anything said can be corrected in one click, and every line is attributed "via ASL" in the chat.
- The signer agrees before the camera is first used, and one chat line tells the meeting that DeafTalk is on (both can be seen in the panel; the notice can be turned off in settings).
- The extension only talks to Meet, Sign-Speak and the server address you set.

---

## Development and tests

```bash
npm ci
npm run build                                  # dist/extension and dist/web-demo
SIGN_SPEAK_API_KEY=s8k_sk_... npm start        # http://localhost:8787 (web demo + API)
npm test                                       # unit tests (fake Sign-Speak API)
npm run e2e                                    # Chromium end-to-end tests (server must be running)
npm run smoke                                  # all end-to-end tests + real IRIS 5, against the hosted server
npm run pack                                   # deaftalk-extension.zip
```

**Unit tests** (Vitest, 76) cover:
- server routes, origins, rate limits and error mapping
- session config
- the controller's sign and listen flows
- relay de-duplication

**End-to-end** (Playwright, real Chromium):
- The **extension** loads against a mock Meet page that behaves like Meet: it asks for the mic, receives remote audio over WebRTC, and has Meet's button labels. The test asserts:
  - real Sign-Speak speech leaves the mic over WebRTC
  - Meet is unmuted and re-muted
  - the hand goes up and down, and the chat line is posted
  - captions and the avatar work
  - zero axe-core violations
- **`IRIS_CAM=clip.y4m`** adds two tests with a fake camera and **real IRIS 5**: push-to-sign (camera → text → review → speech into the mic), and hands-free on the shipped default settings, where nobody presses anything and Sign Activity Detection alone must start and finish the sentence.
- **`npm run smoke`** needs no human and no local key: it builds the fake camera from the sample signer clip (framed by rest pauses with the hands out of frame), then runs every end-to-end test against the hosted server. Measured on 21 Dec 2026, hands-free: Sign Activity Detection reported the stop about 1.3 s after the hands dropped, IRIS 5 View's text came 0.3–1.8 s later, and the ElevenLabs voice was ready about 0.56 s after that. Signing stop to speech: about 2.2–3.7 s. IRIS 5's reading of the 2.85 s avatar clip varies between runs, so the tests check the pipeline, not its exact words.
- The **web demo** test checks real IRIS 5 output (with `EXPECT_IRIS=1`), that audio actually played, and zero axe-core violations on the whole page.

**Recognition check:** `node scripts/iris-check.mjs clip.mp4 --expect "what was signed"` prints the transcript, confidence, time and word overlap.

CI (GitHub Actions) runs the type checks, unit tests, build and packaging on every push.

## Project layout

```
server/      DeafTalk API (Hono on Node)
shared/      Sign-Speak client, realtime + clip engines, controller, relay, audio, panel, theme
extension/   MV3 Chrome extension for Google Meet (src/ and static/)
web-demo/    Judge demo page (static/ and src/)
scripts/     build, pack, icons, iris-check, realtime spike
test/        unit/ (Vitest) and e2e/ (Playwright, mock Meet)
docs/        RESEARCH, ARCHITECTURE, PLAN, DEMO-SCRIPT, SUBMISSION
```

## Limitations

- ASL and English only (Sign-Speak's current languages).
- Recognition can be wrong, and **confidence does not reliably warn you**: on the one human clip we have tested, all three IRIS 5 models dropped a whole sentence at 87–89% confidence. That is why every sentence is shown before it is spoken. A larger test with human signers is still to be done (`scripts/iris-eval.mjs`).
- No Deaf signer has formally tested DeafTalk yet. With review off, sentences IRIS 5 is sure of are spoken as soon as you stop; **Correct** says a correction afterwards, and unsure words stop the flow and wait for review.
- Sign Activity Detection is a Sign-Speak preview feature; how well it ignores non-signing movement in real meetings still needs testing.
- DeafTalk hooks Meet's page. A Meet redesign can break the hand, chat and mute helpers; the voice and the panel keep working.
- Clip mode is slower (15–35 s) and has no live captions.
- Sign-Speak allows 2 live sessions per account by default.
- It's not a replacement for a qualified interpreter.

## Troubleshooting

| Symptom | Fix |
|---|---|
| No DeafTalk panel in Meet | Make sure you have joined the call (not the lobby). Check that the extension is on in `chrome://extensions`, and that *DeafTalk is on in Google Meet* is ticked in settings. Reload the Meet tab after installing. |
| No sound in the web demo | Press **🔊 Test sound** first. If the panel shows **“Sound is blocked by the browser”**, click it. Check that the tab isn't muted (right-click the tab). The browser console shows `[DeafTalk audio] path=…` for each line: `sign-speak` (normal), `prerendered` (the server's text-to-speech was down) or `browser-voice` (last resort). |
| I don't hear my own voice in Meet | By design: your DeafTalk voice goes into your Meet microphone, so the *other* participants hear it. To hear it yourself while testing alone, turn on *Also play my DeafTalk voice on this computer* in settings (use headphones). |
| Colleagues don't hear DeafTalk | Turn the extension on *before* joining (it must hook the mic at join time); otherwise rejoin. Check the panel's message for a server or quota error. |
| "…clip mode…" message | Your network blocks the live WebRTC session. DeafTalk still works, just slower, and without live captions. |
| "Waiting (#n)" | All live sessions on the account are busy; you're in Sign-Speak's waiting room. |
| Low-confidence warning | Face the camera with good light and your hands in frame, then check the text before sending. |
| Hands-free picks up movement that isn't signing | Press **Pause** while you aren't talking to the meeting, or turn hands-free off in settings and use <kbd>Alt</kbd>+<kbd>S</kbd>. |
| Hands-free doesn't start | It needs the live session (it is off in clip mode) and IRIS 5 Glance or higher. Sign toward the camera, not to the side. |

## Licence

MIT. See [LICENSE](LICENSE).

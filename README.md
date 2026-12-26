<p align="center">
  <img src="brand/logo.svg" alt="Firsthand logo: two hands making the ASL sign MEETING, in place of a microphone's head" width="112">
</p>
<h1 align="center">Firsthand</h1>
<p align="center"><strong>Speak for yourself in Google Meet, in ASL.</strong></p>
<p align="center">
  <a href="https://github.com/moses946/firsthand/actions/workflows/ci.yml"><img src="https://github.com/moses946/firsthand/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/moses946/firsthand/releases/latest"><img src="https://img.shields.io/github/v/release/moses946/firsthand" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/moses946/firsthand" alt="MIT licence"></a>
</p>
<p align="center">
  <a href="https://firsthand-74uy.onrender.com">Website</a> ·
  <a href="https://firsthand-74uy.onrender.com/try.html">Try it in your browser</a> ·
  <a href="#install">Install</a> ·
  <a href="#architecture">Architecture</a>
</p>

Firsthand is a Chrome extension for Deaf people who sign. You sign to your camera, [Sign-Speak's](https://www.sign-speak.com) IRIS 5 turns it into English, and your words are spoken into the call. When colleagues talk, an avatar signs what they say. Your colleagues install nothing.

**Everyone in the meeting gets to use their first language, ASL or English, without relying on typing or captions.**

![A meeting on the left and the Firsthand panel on the right, with the avatar signing a colleague's words](docs/screenshot-signing.png)

> **Trying it for the first time?** The [browser demo](https://firsthand-74uy.onrender.com/try.html) needs no installation or camera. Turn your sound on. The first load can take up to a minute while the free server wakes.

## Contents

- [Why](#why)
- [Features](#features)
- [Install](#install)
- [Architecture](#architecture)
- [Performance](#performance)
- [Accessibility](#accessibility)
- [Privacy](#privacy)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)
- [Development](#development)

## Why

Meetings run on speech. Captions let a Deaf signer follow along, but not answer. They type in chat while the conversation moves on, or need an interpreter booked in advance, and many everyday meetings never get one.

With Firsthand, the signer signs and their colleagues speak. Each side hears or sees the other in the language they started from: ASL for the signer, English for everyone else. The English text under the avatar and in the chat is there as a record, not as the way to take part.

Firsthand is for those meetings. It does not replace a qualified interpreter: for important meetings, book one.

## Features

- **Hands-free signing to speech.** Sign, then stop. The whole sentence is spoken through your own Meet microphone, so it comes from your tile. It's also posted in chat as "James (via ASL): …".
- **You get the floor.** As you start signing, the meeting hears "James is signing", so people wait for the words. It's said once per turn, and you can turn it off.
- **Speech to signing.** The avatar signs each sentence your colleagues say, with the English underneath.
- **You decide what is said.** Each sentence is shown for a moment before it is spoken, usually a little over a second, and <kbd>Esc</kbd> stops it. If IRIS 5 takes longer, it is spoken at once so that people aren't kept waiting; **Correct** fixes it. Settings has a longer pause. You can choose to check every sentence instead.
- **It waits when the meaning could flip.** If IRIS 5's live preview and final text disagree about a "not", a number or a day, or it is less than 60% confident, the sentence waits for you.
- **The meeting is told.** One chat line says you're using Firsthand, that an AI is speaking for you, and that the meeting's sound goes to Sign-Speak.
- **Correct and Pause.** Fix the last line and say it again, or stop Firsthand watching for signing.
- **Push to sign.** Prefer a button? Turn hands-free off and use <kbd>Alt</kbd>+<kbd>S</kbd>.

## Install

You need Chrome or Edge 116 or newer, on a computer. The [website](https://firsthand-74uy.onrender.com/#install) has these steps with pictures.

1. Download [`firsthand-extension.zip`](https://firsthand-74uy.onrender.com/firsthand-extension.zip) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the unzipped folder.
3. In the settings page that opens, enter your name and click **Save**.
4. Pin the Firsthand icon: click the puzzle piece in Chrome's toolbar, then the pin.
5. Join a Google Meet call. A yellow notice points to the Firsthand icon, which is marked **!**. Click the icon: it shows **ON**, and Firsthand starts.
6. Sign a sentence, then lower your hands. The call hears it.

**Testing alone?** Join the same call from your phone and talk there to see the avatar sign. To hear your own signed words, turn on *Also play my Firsthand voice on this computer* in settings, and use headphones.

## Architecture

One Sign-Speak realtime session carries both directions at once: signing in, meeting speech in, and the avatar out. The browser connects to Sign-Speak directly. The Firsthand server only creates the session and the voice, so the API keys never reach the browser.

```mermaid
flowchart LR
  subgraph meet["Google Meet tab"]
    CAM["Signer's camera"]
    TAB["Meeting sound<br/>(tab capture)"]
    PANEL["Firsthand panel"]
    MIC["Meet microphone"]
  end

  SRV["Firsthand server<br/>holds the API keys"]

  subgraph ss["Sign-Speak API"]
    CS["POST /v1/realtime/client_secrets"]
    subgraph rt["One realtime session (WebRTC)"]
      SLR["slr<br/>IRIS 5 View + Glimpse preview<br/>+ Sign Activity Detection"]
      ASR["asr<br/>asr.1"]
      SLG["slg<br/>slg.3.md avatar"]
    end
    TTS["POST /v1/audio/speech<br/>tts.1"]
  end

  EL["ElevenLabs<br/>(optional voice)"]
  TEAM(("Colleagues"))

  PANEL -- "1. start" --> SRV
  SRV -- "2. mint a one-session secret" --> CS
  CAM == "video" ==> SLR
  TAB == "audio" ==> ASR
  SLR -- "your words in English" --> PANEL
  ASR -- "their words in English" --> PANEL
  PANEL -- "slg.render" --> SLG
  SLG == "avatar video" ==> PANEL
  PANEL -- "text to speak" --> SRV
  SRV --> EL
  SRV -. "fallback" .-> TTS
  SRV -- "MP3" --> MIC
  MIC ==> TEAM
```

### Sign-Speak APIs used

| API | Model | What Firsthand uses it for | Code |
|---|---|---|---|
| `POST /v1/realtime/client_secrets` | | The server mints a secret for one session, with its settings fixed | [`signspeak.ts`](shared/src/signspeak.ts), [`session-config.ts`](shared/src/session-config.ts) |
| `POST /v1/realtime/calls` | | The browser opens the WebRTC session with that secret | [`realtime.ts`](shared/src/realtime.ts) |
| Realtime `slr` | `iris.5.view`, with an `iris.5.glimpse` preview | Reads the signer's camera | [`controller.ts`](shared/src/controller.ts) |
| Sign Activity Detection (beta) | | Starts and stops recognition when signing starts and stops | [`session-config.ts`](shared/src/session-config.ts) |
| Realtime `asr` | `asr.1` | Turns the meeting's speech into text | [`relay.ts`](shared/src/relay.ts) |
| Realtime `slg` | `slg.3.md` | The avatar signs that text, sent with `slg.render` | [`relay.ts`](shared/src/relay.ts) |
| `POST /v1/audio/speech` | `tts.1` | The signer's voice, when ElevenLabs is not set up or fails | [`app.ts`](server/src/app.ts) |
| `POST /v1/sign/translations` | IRIS 5 | Reads recorded clips: the demo's sample signer, and backup mode | [`clip-engine.ts`](shared/src/clip-engine.ts) |
| `POST /v1/sign/generations` | `slg.3.md` | Avatar clips, for backup mode | [`clip-engine.ts`](shared/src/clip-engine.ts) |

The hosted version speaks with ElevenLabs because it starts faster.

### How a conversation flows

```mermaid
sequenceDiagram
  autonumber
  participant P as Firsthand panel
  participant F as Firsthand server
  participant S as Sign-Speak API
  participant C as Colleagues

  rect rgba(29, 112, 184, 0.12)
  note over P,S: Connect
  P->>F: POST /api/session
  F->>S: POST /v1/realtime/client_secrets (slr, asr, slg)
  S-->>P: One-session secret, passed on by the server
  P->>S: POST /v1/realtime/calls (WebRTC offer)
  S-->>P: Answer, then session.admitted
  end

  rect rgba(255, 221, 0, 0.18)
  note over P,C: You sign, the meeting hears you
  P->>S: Camera video
  S-->>P: sign_activity_detection.activity
  S-->>P: slr.transcript.delta (live preview)
  S-->>P: slr.transcript.done (sentence and confidence)
  P->>F: POST /api/speak
  F-->>P: MP3
  P->>C: Speech through your Meet microphone
  end

  rect rgba(0, 112, 60, 0.12)
  note over P,C: They talk, you see it signed
  C->>P: Meeting sound (tab capture)
  P->>S: Audio track
  S-->>P: asr.transcript.done
  P->>S: slg.render
  S-->>P: Avatar video track
  end
```

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the extension's internals, design decisions, server API and every permission. [docs/RESEARCH.md](docs/RESEARCH.md) has the Meet options we compared and our API test results.

## Performance

| Check | Result |
|---|---|
| From IRIS 5 noticing that signing stopped to the voice starting | 1.7 seconds in 12 of 12 sentences, over three runs (26 Dec 2026) |
| A human signer, from a small, low-resolution clip | IRIS 5 got 2 of 3 sentences, with 0.89 confidence (19 Dec 2026) |
| Accessibility scan of the panel and demo (axe-core) | No WCAG 2.2 AA violations |

The timing comes from an [automated check](.github/workflows/live.yml) with the real IRIS 5 and the hosted server, and a clip of Sign-Speak's avatar played through a fake camera, not from a person in a live call. It shows speed, not accuracy: IRIS 5 read that clip differently each time, and only 3 of the 12 spoken sentences were right or nearly right, some of the wrong ones with 0.99 confidence. We have not yet measured how well it reads real signers live.

## Accessibility

- Nothing depends on sound: every alert is visual.
- Captions are 24 px by default and go from 18 to 40 px.
- Everything works from the keyboard, with a clear focus ring and large buttons.
- It follows your system's dark mode, high contrast and reduced motion settings.
- Text is set in Atkinson Hyperlegible, a typeface made for legibility.

## Privacy

- Firsthand asks you to agree before it first uses your camera.
- Your camera and the meeting's sound go to Sign-Speak only while Firsthand is on. The words to be spoken go to the voice service.
- Firsthand doesn't store video, audio or transcripts. **Sign-Speak may:** its [terms](https://sign-speak.com/legal/commercial) let it use what is sent through its API to improve its services, including training its AI. That covers the meeting's sound as well as your video, which is why Firsthand tells the meeting.
- The Sign-Speak key stays on the server. The browser gets a key for one session only.
- Sessions close after 10 minutes with no signing or speech, and after 60 minutes in all.

## Limitations

- ASL and English only.
- Recognition makes mistakes, more so with poor light or hands out of frame, and IRIS 5 can be confident when it is wrong. The check for a changed "not", number or day compares two readings, so it misses a mistake that both make.
- Sign-Speak's terms rule out some uses, including medical emergencies, health diagnosis, decisions about loans, and contact with the police.
- Sign-Speak allows two live sessions per account by default. Others wait in a queue, and the panel shows their place.
- If Google changes Meet's page, the mute, chat and raise-hand helpers may stop working until they're updated.
- If your network blocks live video connections, Firsthand switches to a backup mode. It takes about 15 to 35 seconds per sentence and can't hear the meeting.

## Troubleshooting

| Problem | Try this |
|---|---|
| No panel in Meet | Join the call first; it doesn't show in the waiting room. Reload the Meet tab if it was open when you installed Firsthand. |
| The avatar isn't signing | Check that the icon shows **ON**; if not, click it. The avatar signs what other people say, not your own words. |
| Colleagues don't hear you | Leave the call, reload the tab and join again, so Firsthand is there when Meet asks for the microphone. |
| You don't hear your own voice | That's normal: it goes to the others. See *Testing alone* above. |
| It reacts to movement that isn't signing | Press **Pause**, or turn off hands-free in settings and use <kbd>Alt</kbd>+<kbd>S</kbd>. |

## Development

You need Node 22 and a [Sign-Speak API key](https://docs.sign-speak.com).

```bash
npm ci
npm run build                               # dist/extension and dist/web-demo
SIGN_SPEAK_API_KEY=s8k_sk_... npm start     # http://localhost:8787
```

To use your own server, enter its address in the extension's settings. Every server setting is listed in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#server-api).

| Command | What it does |
|---|---|
| `npm run typecheck` | Checks the types |
| `npm test` | Runs the unit tests |
| `npm run smoke` | Runs the browser tests against the hosted server, with real IRIS 5. Needs `ffmpeg`, and `npx playwright install chromium` once |
| `node scripts/make-icons.cjs` | Redraws the icons from `brand/` |

```
brand/       logo artwork
docs/        architecture and research
extension/   the Chrome extension
scripts/     build, packaging and live checks
server/      the small server that holds the API keys
shared/      the panel, the Sign-Speak session and the turn-taking logic
test/        unit and browser tests
web-demo/    the website and browser demo
```

## Credits

- Sign recognition, speech recognition, the signing avatar and the backup voice are by [Sign-Speak](https://www.sign-speak.com). The hosted voice is by [ElevenLabs](https://elevenlabs.io).
- The logo shows the ASL sign MEETING. Its hands were redrawn, with an AI image tool, from Sign-Speak's avatar making the sign.
- Built for the [IRIS 5 Hackathon](https://www.sign-speak.com/hackathon).

## Licence

[MIT](LICENSE)

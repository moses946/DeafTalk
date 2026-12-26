# Firsthand architecture

```mermaid
flowchart LR
  subgraph Meet["Google Meet tab (Chrome extension)"]
    direction TB
    GUM["getUserMedia hook<br/>Meet's mic = real mic + Firsthand speech<br/>(MicMixer)"]
    PCM["PcmTrack<br/>the meeting's sound, rebuilt<br/>as a local track"]
    UI["Firsthand panel<br/>avatar + its caption · you + Correct"]
    CTRL["Controller<br/>turn-taking state machine"]
    RT["RealtimeSession<br/>(WebRTC)"]
    DOM["Meet helpers<br/>unmute · raise hand · chat"]
    UI <--> CTRL
    CTRL --> RT
    CTRL --> DOM
    CTRL -- "voice MP3" --> GUM
    PCM -- "meeting audio track" --> RT
  end
  ICON(["Firsthand toolbar icon<br/>one click per meeting"])
  BG["Extension background worker<br/>allowlisted fetch · tabCapture.getMediaStreamId"]
  OFF["Offscreen document<br/>captures the tab, plays it to the speakers,<br/>sends 16 kHz PCM"]
  ICON --> BG --> OFF
  OFF -- "PCM via the worker" --> PCM
  SRV["Firsthand server (Render)<br/>/api/session · /api/speak<br/>holds the secret key"]
  SS[("Sign-Speak API")]
  PEOPLE(("Hearing colleagues"))

  CTRL -. "session / speak" .-> BG --> SRV
  SRV -- "client_secrets · audio/speech (tts.1)" --> SS
  SRV -. "voice (optional)" .-> EL[("ElevenLabs Flash")]
  RT == "camera (slr) + meeting audio (asr) up<br/>avatar video (slg) + events down" ==> SS
  GUM == "Meet's own WebRTC" ==> PEOPLE
```

## The pieces

| Piece | File | Job |
|---|---|---|
| Server | `server/src/app.ts` | Mints a short-lived client secret for one realtime session, with the config fixed on the server. Turns text into MP3 with ElevenLabs Flash when configured, else `tts.1` (6 s timeout, then `tts.1`). Daily budget and `Origin` required for sessions. Origin allowlist and per-client rate limits. |
| Realtime client | `shared/src/realtime.ts` | WebRTC session as in Sign-Speak's realtime guide: audio section first, trickle ICE, `sign-speak-events` data channel, events queued until `session.admitted`. |
| Controller | `shared/src/controller.ts` | Turn-taking state machine: ready → signing → reviewing → speaking. Runs the listen flow at the same time. Platform-agnostic. |
| Meaning check | `shared/src/meaning.ts` | Compares the live preview with the final text for a changed "not", number or day. |
| Relay | `shared/src/relay.ts` | `asr.transcript.done` → `slg.render`. `AUTO_SLG` detection: if the avatar starts an asr sentence we didn't send, stop relaying. |
| Audio | `shared/src/audio.ts` | `MicMixer` (a clone of the mixed track per consumer, a chime, MP3 playback), `RemoteAudioCollector`. |
| Panel | `shared/src/panel.ts`, `theme.css` | Shadow-DOM UI; accessible design system. |
| Extension | `extension/src/*` | Page-world hooks and boot (`main-world.ts`), isolated bridge (`bridge.ts`), background fetcher (`background.ts`), guarded Meet helpers (`meet-dom.ts`), settings. |
| Web demo | `web-demo/*` | A pretend Meet call beside the same panel; sample and live modes. |

## Why a Chrome extension (and not the Meet Media API or a Meet add-on)

- **Meet Media API:** receive-only (it cannot put a voice into the call), every participant must be in Google's Developer Preview, and it shuts down on 15 Jan 2027.
- **Meet add-ons:** can't access meeting audio or send audio, need a Workspace account, and need Google review before anyone outside the workspace could install one.
- **Extension:** hears the meeting by capturing the tab's sound (one click on the toolbar icon) and speaks through Meet's own microphone. Hearing colleagues install nothing.

## Design decisions

- **First languages on both sides:** the signer signs and colleagues speak; voice and avatar carry the meeting, and text is only the record. Nobody has to type or read captions to take part.
- **Show it, then speak it (default):** waiting for approval made speech too slow for a conversation, so each sentence is shown first (Esc stops it) while its voice is fetched, then spoken. Unsure sentences wait for review, and any line can be corrected in one click. Speaking locked words while still signing (continuous mode) is an option, off by default: in live checks it did not start the voice sooner, and it read the sample sentence worse.
- **Two readings, one meaning (`shared/src/meaning.ts`):** the live preview (Glimpse) and the final text (View) come from different models. If they disagree about a negation, a number or a day, the sentence waits for the signer even when confidence is high. It can't catch a mistake both models make.
- **"James is signing":** in a call, sound gives you the floor, and the translation takes seconds. The announcement plays once per turn, after 0.3 seconds of signing so a stray movement doesn't interrupt anyone, and its voice is fetched in advance.
- **Tell the meeting:** one chat line at the start of each call, because colleagues' voices go to Sign-Speak too.
- **Attribution:** the voice comes from the signer's own Meet tile, and each sentence is posted in chat as "<name> (via ASL): …", so there is a written record that it was signed. "James is signing" is said at the start of each turn unless turned off.
- **The toolbar icon starts it, and the page says so:** Chrome only allows `chrome.tabCapture`, which has no prompt, after a click on the extension's own icon or its shortcut. So a notice sits right under Chrome's toolbar, a second one is in the panel, and the icon carries a "!" until it is clicked. `chrome.action.getUserSettings()` tells whether the icon is pinned, so the notice can say "behind the puzzle piece". A link in the panel starts Firsthand with a tab share instead.
- **Speech within 2 seconds:** measured from Sign Activity Detection reporting that signing stopped. IRIS 5's final text came 0.3 to 1.6 seconds later in the live check; the voice is fetched from the draft at once; and the stop window ends 1.7 seconds after signing stopped, however late the text came. If IRIS 5 itself needs longer, the sentence is spoken as soon as it arrives. `live.yml` measures it.
- **Hearing the meeting:** `chrome.tabCapture` or a tab share, because the incoming WebRTC tracks in Meet's page read as silence when we measured them. Hooking those tracks remains as a fallback.
- **Unmute only to speak:** many Deaf users keep Meet muted. Firsthand unmutes, speaks, then mutes again shortly after (one unmute per line, chime included). The real microphone is excluded from the mix by default.
- **Network from the background worker:** content-script requests from `https://meet.google.com` to a local or self-hosted server hit mixed-content and private-network rules. The background worker fetches only allowlisted URLs (the server's routes and Sign-Speak's call endpoints).
- **Graceful degradation:** each Meet helper (hand, chat, mute) fails quietly. The voice and the panel work without them.

## When the live session can't connect

`FallbackEngine` (`shared/src/clip-engine.ts`) switches to clip mode. The user presses Sign and Done, the camera is recorded as MP4 (IRIS 5 rejects Chrome's WebM clips), and `/api/recognize` returns the text in about 15 to 35 seconds. The meeting can't be heard in this mode.

## Extension permissions

| Permission | Why |
|---|---|
| `https://meet.google.com/*` | Run the panel and the microphone hook in Meet |
| `https://api.sign-speak.com/*` | Connect the realtime session |
| `https://firsthand-74uy.onrender.com/*` | The hosted Firsthand server |
| `storage` | Settings |
| `tabCapture` | Hear the meeting after a click on the icon |
| `offscreen` | A hidden page that captures the sound and keeps playing it to the speakers |
| Optional: another server's address | Asked for only if the user sets their own server |

The camera and microphone use the permission Meet already has.

## Server API

| Route | Takes | Returns |
|---|---|---|
| `GET /api/health` | | `{ ok, voice }` |
| `POST /api/session` | `{ model?, handsFree?, continuous?, avatar?, background? }`, safe values only | A client secret for one realtime session |
| `POST /api/speak` | `{ text, voice? }`, up to 600 characters | MP3 |
| `POST /api/recognize?model=` | MP4 or WebM, up to 25 MB | `{ text, confidence, segments, model, seconds }` |
| `POST /api/sign` | `{ text, avatar? }` | `{ url, duration }` of an avatar clip |

| Variable | Meaning |
|---|---|
| `SIGN_SPEAK_API_KEY` | Required for the API. Without it the website still loads and the API answers 503. |
| `ELEVENLABS_API_KEY` | Optional voice. `tts.1` is used without it, or if it fails. |
| `ELEVENLABS_VOICE_FEMALE`, `ELEVENLABS_VOICE_MALE`, `ELEVENLABS_MODEL` | Optional voice and model choices |
| `SESSIONS_PER_DAY`, `CLIPS_PER_DAY` | Daily budgets |
| `ALLOWED_ORIGINS` | Extra sites allowed to call the API |
| `SIGN_SPEAK_AUTH_HEADER` | `x-api-key` sends the key in that header instead of `Authorization` |
| `PORT` | Default 8787 |

## Timing

Measured on 21 Dec 2026 with real IRIS 5, the hosted server and a signing clip on a fake camera:

| Step | Time |
|---|---|
| Sign Activity Detection reports the stop | About 1.3 s after the hands leave the frame |
| IRIS 5 View returns the sentence | 0.3 to 1.8 s later |
| The ElevenLabs voice is ready | About 0.56 s later |

On the hosted server, `tts.1` took 1.2 s for one word and 3.6 s for 121 characters (20 Dec).

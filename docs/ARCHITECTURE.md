# DeafTalk architecture

```mermaid
flowchart LR
  subgraph Meet["Google Meet tab (Chrome extension)"]
    direction TB
    GUM["getUserMedia hook<br/>Meet's mic = real mic + DeafTalk speech<br/>(MicMixer)"]
    PCM["PcmTrack<br/>the meeting's sound, rebuilt<br/>as a local track"]
    UI["DeafTalk panel<br/>avatar + its caption · you + Correct"]
    CTRL["Controller<br/>turn-taking state machine"]
    RT["RealtimeSession<br/>(WebRTC)"]
    DOM["Meet helpers<br/>unmute · raise hand · chat"]
    UI <--> CTRL
    CTRL --> RT
    CTRL --> DOM
    CTRL -- "voice MP3" --> GUM
    PCM -- "meeting audio track" --> RT
  end
  ICON(["DeafTalk toolbar icon<br/>one click per meeting"])
  BG["Extension background worker<br/>allowlisted fetch · tabCapture.getMediaStreamId"]
  OFF["Offscreen document<br/>captures the tab, plays it to the speakers,<br/>sends 16 kHz PCM"]
  ICON --> BG --> OFF
  OFF -- "PCM via the worker" --> PCM
  SRV["DeafTalk server (Render)<br/>/api/session · /api/speak<br/>holds the secret key"]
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
| Relay | `shared/src/relay.ts` | `asr.transcript.done` → `slg.render`. `AUTO_SLG` detection: if the avatar starts an asr sentence we didn't send, stop relaying. |
| Audio | `shared/src/audio.ts` | `MicMixer` (a clone of the mixed track per consumer, a chime, MP3 playback), `RemoteAudioCollector`. |
| Panel | `shared/src/panel.ts`, `theme.css` | Shadow-DOM UI; accessible design system. |
| Extension | `extension/src/*` | Page-world hooks and boot (`main-world.ts`), isolated bridge (`bridge.ts`), background fetcher (`background.ts`), guarded Meet helpers (`meet-dom.ts`), settings. |
| Web demo | `web-demo/*` | A pretend Meet call beside the same panel; sample and live modes. |

## Why a Chrome extension (and not the Meet Media API or a Meet add-on)

- **Meet Media API:** receive-only (it cannot put a voice into the call), every participant must be in Google's Developer Preview, and it shuts down on 15 Jan 2027.
- **Meet add-ons:** can't access meeting audio or send audio, need a Workspace account, and need Google review before judges could install one.
- **Extension:** hears the meeting by capturing the Meet tab's sound and speaks through Meet's own microphone. Hearing colleagues install nothing.

## Design decisions

- **Speak what IRIS 5 is sure of, correct afterwards (default):** waiting for review made speech too slow for a conversation. Each sentence is shown for 1.5 seconds before it is spoken, and Esc stops it (confidence alone does not catch dropped sentences); unsure sentences wait for review, and any line can be corrected in one click. Speaking locked words while still signing is an option: Sign-Speak measures continuous mode at 3.3 s per word and 4.1% less accurate with Glance, so whole sentences are the default. Review before speaking is a setting.
- **Attribution:** the chat line for every sentence says “<name> (via ASL): …”, and one chat line at the start tells the meeting that an AI speaks for the signer. The spoken words carry no prefix unless *Announce me first* is on.
- **Unmute only to speak:** many Deaf users keep Meet muted. DeafTalk unmutes, speaks, then mutes again shortly after (one unmute per line, chime included). The real microphone is excluded from the mix by default.
- **Network from the background worker:** content-script requests from `https://meet.google.com` to a local or self-hosted server hit mixed-content and private-network rules. The background worker fetches only allowlisted URLs (the server's two routes and Sign-Speak's call endpoints).
- **Graceful degradation:** each Meet helper (hand, chat, mute) fails quietly. The spoken announcement and the panel work without them.

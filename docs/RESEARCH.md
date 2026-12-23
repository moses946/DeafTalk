# Firsthand research notes (19 Dec 2026)

## 1. The hackathon
- **IRIS 5 Hackathon** ("Build with Sign-Speak"): https://www.sign-speak.com/hackathon, rules at /hackathon/rules
- Submissions close **31 Dec 2026, 11:59 PM ET**. Judging runs 1–5 Jan 2027, and winners are announced around 6 Jan at CES 2027.
- Prizes: $5,000 / $1,500 / $1,000. You get $100 of API credit on first sign-in at client.sign-speak.com.
- Judging: Deaf-community impact 30%, technical 25%, innovation 20%, accessibility/UX 15%, demo 10%.
- Requirements:
  - meaningful use of the Sign-Speak API
  - a prototype judges can **try for free** until 5 Jan
  - a demo video of 3 minutes or less
  - a repo or walkthrough
  - consent for any ASL footage

## 2. Sign-Speak API: what other builders found
Facts below come from the READMEs of other entrants. They are not yet checked against docs.sign-speak.com.

| Capability | Endpoint | Model |
|---|---|---|
| ASL clip → English (async) | `POST /v1/sign/translations`, then poll `GET /v1/sign/translations/{id}` (`hint`, `response_format: vtt`) | `iris.5.glimpse` / `glance` / `view` / `gaze` (fast → accurate) |
| English → avatar video | `POST /v1/sign/generations`, `GET …/{id}` | `slg.3.md`, avatars `v2_subj1..3` |
| Speech → text | `POST /v1/audio/transcriptions` | `asr.1` |
| Text → speech | `POST /v1/audio/speech` | `tts.1` |
| File upload | `POST /v1/files` | |
| Feedback | `POST /v1/feedback` | |
| **Realtime (WebRTC)** | `POST /v1/realtime/client_secrets` (server mints a short-lived secret), then `POST /v1/realtime/calls`. Events: `slr.transcript.delta/done`, `sign_activity_detection.activity`, `asr.*`, `slg.render` (live avatar). Betas: `slr-continuous`, `sign-activity-detection` | glimpse for interim, glance for final |

**Measured latency (other teams):**
- REST translation of a short clip takes **13–36 s** (CounterSign: 13–19 s; SignCounter: 32–36 s).
- Avatar generation takes about 5 s.
- Realtime WebRTC gives about **1.9 s** to a final caption (SignTurn README).
- ⇒ A meeting product must use the **realtime session**, not REST.

**Limit:** 2 concurrent realtime sessions per account by default. Extra sessions wait in a queue.

**One session can carry signing up, meeting audio up (ASR) and the live avatar down at the same time.** Sign On-Call observed that with `asr` and `slg` in the same session, the avatar signs the recognised speech by itself.

## 3. Competitive landscape: IRIS 5 entries on GitHub (as of 19 Dec)
| Cluster | Repos | Notes |
|---|---|---|
| **Two-way service counter** (heavily saturated) | IphonkX/counterbridge-iris, Eday25/signcounter, syahruali24/signcounter, Johndeps/signbridge-counter, mocatob/signbridge-counter, sdwous/signbridge-counter, kocredaka/countersign, bearbaba/countersign, HeFuQiang061101/signbridge-desk, aoi562227/signturn | About 10 near-identical entries. Avoid. |
| Clinic / emergency | Devv66/medsign-bridge | Patient confirms every line; offline emergency cards |
| Async signed messages | ketong112/signpost-iris5, VexorHQ/fixtogether (housing repairs) | Signed request, then a signed reply |
| Caption QA | experimentt278-code/signback | Draft text is signed back to the signer for confirmation |
| Creators | muse-gs32/signcaption | ASL video to SRT captions |
| Families | lcbasu/our-words | Hearing parents of Deaf kids; IRIS grades their practice. Takes my "ASL coach" idea |
| **Meetings / voice bridges** | **kartikey54/sign-on-call** | Deaf on-call engineers: realtime IRIS + live avatar + tab-audio captions + TTS to teammates. **Closest to Firsthand, but it is a separate web app, not inside Meet** |
| Fun / art | signkabob/SL2A (ASL → painting), tkosa2/ASLWeatherApp (a bear signs the weather) | |
| Outside this hackathon | JackTheMan0/signbridge (Grok hackathon: phone call to a pharmacy), aelamin25/sign-to-voice (Imperial: clinic) | |

**Patterns everyone uses:**
- the key stays on a server proxy
- the signer confirms the text before it is sent
- a labelled demo or mock mode for judges
- honest "not an interpreter" disclaimers

**Open gaps:**
- no entry is native to a meeting platform (Meet, Zoom or Teams)
- no entry lets you control an AI assistant or agent in ASL
- no phone-call agent built on Sign-Speak
- no doorbell, PA-announcement or traffic-stop entry

## 4. Google Meet integration options
| Option | Hear the meeting | Deaf user's camera | Speak into the meeting | Verdict |
|---|---|---|---|---|
| **Meet Media API** | ✅ receive-only WebRTC (3 audio streams) | ❌ | ❌ receive-only | Deprecated 28 Oct 2026, **endpoints off on 15 Jan 2027**. Every participant must be in the Developer Preview, and only *existing* preview participants keep access. Judges could not use it. **No.** |
| **Meet Add-ons SDK** (GA) | ❌ no audio or captions access | ⚠️ iframe, getUserMedia reportedly blocked | ⚠️ only through a shared **activity**: each participant who joins runs our main-stage iframe, which can play the TTS audio locally | **Yes, as the Meet-native UI** |
| Chrome extension | ✅ tabCapture | ✅ | ✅ by wrapping getUserMedia to mix TTS into the mic | Optional companion |
| Meet REST API | post-meeting transcripts only | — | — | Not useful live |

Add-on facts (developers.google.com/workspace/meet/add-ons):
- Side panel uses `MeetSidePanelClient`; main stage uses `MeetMainStageClient`.
- `startActivity({mainStageUrl, additionalData})` starts a shared activity. All participants get a notification and can join, and joiners load their own iframes. Shared state goes through our own backend (WebSocket).
- Publishing goes through the Workspace Marketplace SDK. **Private publishing is limited to one Workspace domain.** Public publishing goes through Google review.
- A Google Cloud project number is required.

Sources: Meet release notes; the add-ons overview, collaborate and publish guides; the Media API troubleshooting guide; discuss.google.dev threads 245715 and 385365.

## 5. Confirmed against the v1 docs (docs.sign-speak.com, openapi.json, 19 Dec)
- **There is no direct sign-to-speech endpoint and no direct speech-to-sign endpoint.** The `Modality` enum lists `tts`, but `RealtimeSessionConfig.modalities` accepts only `slr`, `slg` and `asr`, so a realtime session produces no audio.
- Realtime: `POST /v1/realtime/client_secrets` (server, secret key; config fixed at mint time, expiry 10–600 s), then the browser calls `POST /v1/realtime/calls` (`application/sdp`, audio m-line before video) and opens data channel `sign-speak-events`.
  - Client events: `slr.start/stop`, `asr.mute/unmute`, `slg.render {text}`, `slg.cancel/disable/enable/quality`.
  - Server events: `session.created/waiting/admitted/ended`, `usage.update`, `slr.transcript.delta/done`, `asr.transcript.delta/done`, `slg.render.started/done`, `sign_activity_detection.activity`, `error`.
- Median time from `slr.stop` to the final caption: glimpse 0.86 s, glance 1.91 s, view 2.09 s, gaze 3.37 s. In continuous mode, a segment locks after 3.3 s with glance.
- Speech: `POST /v1/audio/speech` (`tts.1`) is synchronous and returns MP3; voices `default-female` and `default-male`; 1–4,096 characters.
- Limits: 2 live sessions per account by default, a 20-session waiting room, and a 10-minute wait timeout.

## 6. Decisions
- **Delivery:** a Chrome extension inside Meet (floating panel, mic injection, tab capture). The Meet add-on is deferred and the Media API is rejected.
- **Speech to sign:** we relay `asr.transcript.done` to `slg.render` ourselves; this is the primary path. Experiment: if the avatar turns out to sign `asr` speech automatically (sign-on-call saw this in testing), the `AUTO_SLG` flag switches our relay off so nothing is signed twice.
- **Sign to speech:** the `slr` final text is reviewed by the signer, then `/audio/speech`, then played into Meet's mic through a WebAudio mix, preceded by "<name> has something to say".

## 7. Build log (19 Dec)
- Live API checks from the build container:
  - `GET /v1/models` and `/v1/avatars` work.
  - Client-secret minting for an `slr+asr+slg` session works.
  - `/v1/audio/speech` works (8.9 KB MP3).
  - `/v1/sign/generations` works (`slg.3.md` REST supports **720p only**; a 2.8 s clip took about 10 s).
- The realtime WebRTC call could **not** be exercised from the build container: its network proxy injects the saved secret key into every request to api.sign-speak.com, replacing the browser's client secret. This doesn't affect real users. The live latency numbers still need a run from a normal machine (`scripts/spike/run-spike.mjs`) or the real-Meet checklist.
- E2E (Chromium, mock Meet, extension loaded):
  - real Sign-Speak TTS measured leaving the mic track over WebRTC (RMS 0.228 against 0.0000024 silence)
  - one unmute per spoken line
  - hand up and down, and the chat line
  - zero axe-core WCAG 2.2 AA violations
- Deployed: https://deaftalk-hbc0.onrender.com (Render, free plan, auto-deploys `feat/deaftalk`).

## 8. Concrete IRIS 5 recognition results (19 Dec, live API)
| Input | Path | IRIS 5 output | Confidence | Time |
|---|---|---|---|---|
| Sign-Speak avatar signing "Can we go back to the last slide?" | `scripts/iris-check.mjs` → `POST /v1/sign/translations` (`iris.5.glance`, inline) | "Can we go back to the last slide?" (exact) | 0.98 | 19.6 s |
| Real human signer: a 316×180 crop of Sign-Speak's docs video; ground truth from their app: "Hello, how are you feeling today? How's your day been so far? Can you tell me more about your plans for the weekend?" | same | "Hello, how are you feeling today? Tell me more about your plans for the weekend." (2 of 3 sentences, 74 % word overlap) | 0.89 | 33.5 s |
| Web demo sample signer (360p re-encode) | demo → `/api/recognize` → IRIS 5 | "Can we go back to the last slide?" | 0.90 | about 20 s |
| Extension in Chromium, fake camera looping the clip, live session unavailable → automatic clip mode | camera → MediaRecorder MP4 → `/api/recognize` → IRIS 5 → review → `tts.1` → Meet mic | "This is the last slide. Can we go back to the last one?" (the recording crossed the clip's loop point) | 0.58, flagged low in the UI | 13.9 s after "Done" |

Finding: Chrome's MediaRecorder **WebM** clips are rejected by IRIS 5 ("Could not measure the duration of the file"). Firsthand records **MP4** (Chrome supports `video/mp4;codecs=avc1`).

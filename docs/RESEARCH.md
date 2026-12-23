# Research

What we compared and measured before building Firsthand.

## Ways to work inside Google Meet
| Option | Hear the meeting | Deaf user's camera | Speak into the meeting | Verdict |
|---|---|---|---|---|
| **Meet Media API** | ✅ receive-only WebRTC (3 audio streams) | ❌ | ❌ receive-only | Deprecated 28 Oct 2026, **endpoints off on 15 Jan 2027**. Every participant must be in the Developer Preview, and only *existing* preview participants keep access. **No.** |
| **Meet Add-ons SDK** (GA) | ❌ no audio or captions access | ⚠️ iframe, getUserMedia reportedly blocked | ⚠️ only through a shared **activity**: each participant who joins runs our main-stage iframe, which can play the TTS audio locally | No way to hear the meeting or speak through the microphone. **No.** |
| Chrome extension | ✅ tabCapture | ✅ | ✅ by wrapping getUserMedia to mix TTS into the mic | **Chosen.** |
| Meet REST API | post-meeting transcripts only | — | — | Not useful live |

Add-on facts (developers.google.com/workspace/meet/add-ons):
- Side panel uses `MeetSidePanelClient`; main stage uses `MeetMainStageClient`.
- `startActivity({mainStageUrl, additionalData})` starts a shared activity. All participants get a notification and can join, and joiners load their own iframes. Shared state goes through our own backend (WebSocket).
- Publishing goes through the Workspace Marketplace SDK. **Private publishing is limited to one Workspace domain.** Public publishing goes through Google review.
- A Google Cloud project number is required.

Sources: Meet release notes; the add-ons overview, collaborate and publish guides; the Media API troubleshooting guide; discuss.google.dev threads 245715 and 385365.

## Sign-Speak API findings

Checked against the v1 docs and `openapi.json` on docs.sign-speak.com, 19 Dec 2026.

- **There is no direct sign-to-speech endpoint and no direct speech-to-sign endpoint.** The `Modality` enum lists `tts`, but `RealtimeSessionConfig.modalities` accepts only `slr`, `slg` and `asr`, so a realtime session produces no audio.
- Realtime: `POST /v1/realtime/client_secrets` (server, secret key; config fixed at mint time, expiry 10–600 s), then the browser calls `POST /v1/realtime/calls` (`application/sdp`, audio m-line before video) and opens data channel `sign-speak-events`.
  - Client events: `slr.start/stop`, `asr.mute/unmute`, `slg.render {text}`, `slg.cancel/disable/enable/quality`.
  - Server events: `session.created/waiting/admitted/ended`, `usage.update`, `slr.transcript.delta/done`, `asr.transcript.delta/done`, `slg.render.started/done`, `sign_activity_detection.activity`, `error`.
- Median time from `slr.stop` to the final caption: glimpse 0.86 s, glance 1.91 s, view 2.09 s, gaze 3.37 s. In continuous mode, a segment locks after 3.3 s with glance.
- Speech: `POST /v1/audio/speech` (`tts.1`) is synchronous and returns MP3; voices `default-female` and `default-male`; 1–4,096 characters.
- Limits: 2 live sessions per account by default, a 20-session waiting room, and a 10-minute wait timeout.

## IRIS 5 recognition results

Live API, 19 Dec 2026.

| Input | Path | IRIS 5 output | Confidence | Time |
|---|---|---|---|---|
| Sign-Speak avatar signing "Can we go back to the last slide?" | `scripts/iris-check.mjs` → `POST /v1/sign/translations` (`iris.5.glance`, inline) | "Can we go back to the last slide?" (exact) | 0.98 | 19.6 s |
| Real human signer: a 316×180 crop of Sign-Speak's docs video; ground truth from their app: "Hello, how are you feeling today? How's your day been so far? Can you tell me more about your plans for the weekend?" | same | "Hello, how are you feeling today? Tell me more about your plans for the weekend." (2 of 3 sentences, 74 % word overlap) | 0.89 | 33.5 s |
| Web demo sample signer (360p re-encode) | demo → `/api/recognize` → IRIS 5 | "Can we go back to the last slide?" | 0.90 | about 20 s |
| Extension in Chromium, fake camera looping the clip, live session unavailable → automatic clip mode | camera → MediaRecorder MP4 → `/api/recognize` → IRIS 5 → review → `tts.1` → Meet mic | "This is the last slide. Can we go back to the last one?" (the recording crossed the clip's loop point) | 0.58, flagged low in the UI | 13.9 s after "Done" |

Finding: Chrome's MediaRecorder **WebM** clips are rejected by IRIS 5 ("Could not measure the duration of the file"). Firsthand records **MP4** (Chrome supports `video/mp4;codecs=avc1`).

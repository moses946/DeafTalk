# Submission text (IRIS 5 Hackathon form)

Each answer below is under the form's 1,000-character limit. The working copy, with the video plan and the pre-submit checklist, is the submission doc.

**Project name:** DeafTalk

**Short description:** DeafTalk gives Deaf signers a two-way ASL voice inside Google Meet. They sign to their camera and IRIS 5 speaks their words into the call, while a Sign-Speak avatar signs what everyone else says.

## What problem does it solve, and who is it for?

Deaf people who sign are shut out of the place most work now happens: the video meeting. Meet, Zoom and Teams expect speech. A Deaf signer has to type in chat while the conversation moves on, or wait days for an interpreter that most meetings never get.

DeafTalk is for Deaf and hard of hearing ASL users who work with hearing colleagues. It lives inside Google Meet, the tool they already use, and works in any meeting with no booking:
- Sign to your camera, hands-free. IRIS 5 reads it and your words are spoken into the call through your own Meet microphone, in a natural voice, with your name in chat.
- Everything hearing colleagues say is signed by a live Sign-Speak avatar, with the line shown under it.
- Each sentence is shown before it is spoken and Esc stops it; anything said can be corrected in one click.

Hearing colleagues install nothing and change nothing. It is not a replacement for a qualified interpreter; it is a voice for the meetings that never get one.

## Which parts are new?

All of it is new. The first commit is 19 Dec 2026, after API access opened; everything was built in the Submission Period on the Sign-Speak API:
- the Chrome extension for Google Meet: panel, mic injection, Meet helpers
- one realtime Sign-Speak session per user carrying IRIS 5 recognition, speech recognition and the live avatar
- hands-free signing with Sign Activity Detection
- "speak while I sign" (optional): locked IRIS 5 words are spoken before the sentence ends
- meeting audio from the toolbar icon (tabCapture in an offscreen document)
- the speech-to-sign relay, review and one-click correction
- clip-mode fallback using IRIS 5 REST translations
- the server (short-lived client secrets, voices), the web demo, tests and docs

Prior work, disclosed: the tab-capture pattern follows my earlier Signvrse meeting-capture extension; no code was copied. Used as-is: ElevenLabs (optional voice), Hono, esbuild.

## Working prototype

- **Website, with the download and illustrated install steps:** https://deaftalk-hbc0.onrender.com
- **No install:** https://deaftalk-hbc0.onrender.com/try.html (Sample mode needs no camera and uses a clip signed by Sign-Speak's avatar; Live mode uses your camera with IRIS 5)
- **Extension:** download `deaftalk-extension.zip` from the website, unzip, `chrome://extensions` → Developer mode → Load unpacked. Join a Meet call and click the DeafTalk icon. Chrome or Edge 116+. No Sign-Speak key needed; free through 5 Jan 2027.

## How is Sign-Speak's technology integrated?

IRIS 5 is the core: it turns the signer's camera into English, live.

One realtime WebRTC session per user (POST /v1/realtime/client_secrets on our server, then POST /v1/realtime/calls from the browser) carries all three modalities:
- slr: IRIS 5 View final on whole sentences with a Glimpse live preview, and Sign Activity Detection with autotrigger, so signing starts and stops recognition hands-free. Continuous mode (balanced) is used only when "speak while I sign" is on.
- asr: asr.1 on the meeting's audio, captured from the Meet tab.
- slg: slg.3.md live avatar; each finished meeting sentence is sent with slg.render.

Beta headers: slr-continuous, sign-activity-detection.
Clip-mode fallback when WebRTC is blocked: POST /v1/sign/translations (IRIS 5) and /v1/sign/generations.
Voice: Sign-Speak /v1/audio/speech (tts.1) is built in; ElevenLabs can be switched on for more voice choice, and tts.1 takes over if it fails.
The secret key stays on the server; browsers only get short-lived client secrets.

## Technical verification

Public repository with the full source and history: https://github.com/moses946/DeafTalk (first commit 19 Dec 2026).

Hosted and checkable now:
- Web demo and API: https://deaftalk-hbc0.onrender.com
- /api/health reports the server is up and which voice is in use.

Where to check the Sign-Speak usage in the code:
- shared/src/session-config.ts: the realtime session config (IRIS 5 slr, asr, slg, Sign Activity Detection)
- server/src/app.ts: client-secret minting and the REST fallbacks
- shared/src/realtime.ts: the WebRTC call, data channel and events
- shared/src/controller.ts and shared/src/chunker.ts: turning IRIS 5 events into speech
- extension/src/: the Meet integration

Our account's usage will show realtime sessions with slr+asr+slg and the two betas, plus translations and speech calls. 76 unit tests run with npm test.

**Repository:** https://github.com/moses946/DeafTalk

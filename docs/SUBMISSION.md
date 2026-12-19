# Submission text (paste into the hackathon form)

**Project name:** DeafTalk

**Tagline:** A two-way ASL voice in Google Meet. Sign and be heard; see the meeting signed.

**What it does**
DeafTalk is a Chrome extension that adds a panel to Google Meet for Deaf participants who use ASL.
- **Take the floor:** press Sign or Alt+S. DeafTalk raises your hand and says “James has something to say” into the call.
- **Be heard:** sign to your camera. IRIS 5 reads your signing live. You check the text, and it is spoken into the meeting through your own Meet microphone, attributed as “James, via ASL”, and posted in chat.
- **Follow along:** colleagues' speech becomes live captions and is signed by the Sign-Speak avatar.

Hearing colleagues install nothing.

**How it uses the Sign-Speak API**
- One realtime WebRTC session carries IRIS 5 Glance recognition of the signer's camera (continuous mode, glimpse interim), speech recognition of the meeting's audio (asr.1), and the live signing avatar (slg.3, driven by slg.render).
- Text to speech (tts.1) gives the signer a voice.
- A small server mints one-session client secrets, so the key never reaches a browser.
- The speech-to-sign relay detects whether Sign-Speak signs recognised speech by itself, and switches off to avoid double signing.

**Why it matters**
Interpreters are booked days ahead; most meetings never get one. DeafTalk works in the tool people already use, for every meeting.

**Accessibility**
- GOV.UK palette and focus style, Okabe–Ito speaker colours, Atkinson Hyperlegible.
- Keyboard-only use, adjustable 18–40 px captions, high-contrast and dark themes.
- Review before anything is spoken. Zero axe-core WCAG 2.2 AA violations in automated tests.

**Try it**
- Web demo, no install: https://deaftalk-hbc0.onrender.com (Sample mode: no camera; Live mode: your camera and IRIS 5)
- Extension and source: https://github.com/moses946/deaftalk (load unpacked; 2 minutes)

**Video:** <YouTube/Vimeo link, 3 minutes or less>

**Limitations, honestly**
- ASL and English only.
- Recognition can be wrong, which is why the signer reviews first.
- It hooks Meet's page, so a Meet redesign can break the hand, chat and mute helpers (the voice and panel keep working).
- Sign-Speak allows 2 live sessions per account by default.
- Not a replacement for a qualified interpreter.

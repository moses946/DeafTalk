# Firsthand: agentic build plan (Chrome extension for Google Meet)

## Context
This is an IRIS 5 Hackathon entry (Sign-Speak). Submissions close **31 Dec 2026, 11:59 PM ET**. Firsthand gives a Deaf participant a two-way voice in Google Meet:
- meeting speech is shown as live captions and a signing avatar
- a 🤟 Sign button sends a "James has something to say" alert, then their signing is spoken into the call

Of about 20 entries found on GitHub, none is native to a meeting platform. Research is in `docs/RESEARCH.md` (branch `research/landscape`, repo `moses946/firsthand`). Decision: a **Chrome extension** (no Meet add-on).

This plan is run **by Claude, phase after phase, without stopping**. There are only three hand-offs: the API key (phase 0), your Render/Cloudflare login for the key, and the parts that need a person (a real Meet call, a Deaf signer on video, pressing Submit). Everything else is built, tested and pushed autonomously, with a progress note after each phase.

## Sign-Speak facts the design relies on (v1 docs + openapi.json)
- There are no direct sign-to-speech or speech-to-sign endpoints. We chain them in **one realtime WebRTC session** (`modalities: [slr, asr, slg]`) plus one REST call:
  - **Sign to speech:** `slr.transcript.delta/done` (glance takes about 1.9 s to the final text). The user confirms the text, then `POST /v1/audio/speech` (`tts.1`, synchronous MP3).
  - **Speech to sign (built around our own relay):** on `asr.transcript.done`, we send `slg.render {text}` ourselves, and the avatar arrives on the session's video track. This is the primary path and always works.
    - **Experiment:** sign-on-call reports that the avatar signs `asr` speech automatically. Phase 2 tests this. If it works, a flag `AUTO_SLG` turns our relay off so nothing is signed twice. If not, nothing changes.
- The server mints `POST /v1/realtime/client_secrets` (the session config is fixed there, and the secret key never reaches the browser). The browser then does WebRTC `POST /v1/realtime/calls` with data channel `sign-speak-events`.
- Betas: `slr-continuous`, `sign-activity-detection` (`autotrigger`). Limit: 2 live sessions per account.
- Reference code (MIT licence) to study, not copy: `kartikey54/sign-on-call` `src/signspeak.js`, `public/js/rt.js`.

## Research carried forward (full detail in docs/RESEARCH.md)
- **Hackathon:**
  - Prizes $5,000 / $1,500 / $1,000, plus $100 of API credit.
  - Judges must be able to try the entry for free until 5 Jan.
  - Video of 3 minutes or less on YouTube or Vimeo, plus a repo and walkthrough.
  - Consent needed for any ASL footage. The entry is final once submitted.
- **Competitors:**
  - About 10 service-counter clones.
  - medsign (clinic), signpost and fixtogether (async messages), signback (confirm captions), signcaption (creator captions), our-words (families), SL2A (art), a weather bear.
  - sign-on-call (on-call voice bridge, standalone web app) is the closest.
  - No entry inside Meet, Zoom or Teams.
- **Meet:**
  - The Media API is receive-only, needs every participant in the Developer Preview, and shuts down 15 Jan 2027. Rejected.
  - A Meet add-on has no audio access and no way to inject audio, and needs a Workspace account plus Google review. Deferred.
  - Chrome extension chosen.

## Judging criteria: how each one is earned
| Criterion (weight) | What Firsthand does for it | Proof in the submission |
|---|---|---|
| **Impact on the Deaf community (30%)** | Meetings are where Deaf workers are most left out: interpreters are booked days ahead, and captions don't let them *speak*. Firsthand gives a voice and a turn signal ("James has something to say") in the tool millions already use, with no install for hearing colleagues. | Problem statement with sources in the README. The video opens with a Deaf user's own words. A "not a replacement for a qualified interpreter" note, and a link to book one. |
| **Technical implementation (25%)** | One realtime WebRTC session carrying sign recognition, speech recognition and the live avatar. Mic injection through a getUserMedia wrapper and WebAudio mixer. Tab capture. The key stays on the server with short-lived client secrets. The text relay, with the `AUTO_SLG` experiment on top. | ARCHITECTURE.md diagram, a measured latency table, CI with green unit and e2e tests, and the live smoke script output. |
| **Innovation & creativity (20%)** | The first entry native to a meeting platform. A two-way turn-taking protocol (alert, hand raise, chat cue, chime). The signer reviews the text before it is spoken. "Speaking via ASL" voice attribution. | A comparison table against other approaches in the README. |
| **Accessibility & UX (15%)** | WCAG 2.2 AA (AAA for text), the accessible palette below, Atkinson Hyperlegible, keyboard-only use, adjustable caption size and avatar speed, visual-first alerts (nothing sound-only), honours `prefers-reduced-motion` and `prefers-contrast`, a consent screen, and a review step before anything is spoken. | An axe-core automated audit in e2e (zero violations), a contrast table, and a keyboard walkthrough in DEMO-SCRIPT. |
| **Demo & presentation (10%)** | A 3-minute script: problem, the Sign flow live in Meet, the Listen flow, then the architecture. ASL picture-in-picture with captions. A hosted web demo judges can try with no install. | DEMO-SCRIPT.md, the hosted URL, a judge quick-start at the top of the README. |

## Accessibility design system
**Palette:** the GOV.UK Design System colours, which accessibility audits widely use as a reference because every pair below is AA or better. Speaker colours use Okabe–Ito, which is colour-blind safe.

| Token | Hex | Use | Contrast |
|---|---|---|---|
| `--text` | `#0B0C0C` | body text on light | 19.8:1 on white |
| `--bg` | `#FFFFFF` | panel background | n/a |
| `--surface` | `#F3F2F1` | cards, review box | 17.9:1 with text |
| `--primary` | `#1D70B8` | Sign button, links | 5.2:1 on white (AA) |
| `--primary-dark` | `#003078` | hover / active | 12.6:1 |
| `--focus` | `#FFDD00` | focus ring (3 px) with a `#0B0C0C` outline | GOV.UK focus style |
| `--alert` | `#FFDD00` bg + `#0B0C0C` text | the "James has something to say" banner | 17.5:1 |
| `--success` | `#00703C` | "sent / spoken" | 6.5:1 |
| `--error` | `#D4351C` | errors | 4.6:1 (AA) |
| `--caption-bg` | `rgba(0,0,0,0.85)` + `#FFFFFF` text | live captions (DCMP / FCC caption style) | about 18:1 |
| Speakers | `#E69F00 #56B4E9 #009E73 #F0E442 #0072B2 #D55E00 #CC79A7` | speaker name chips (Okabe–Ito) | always paired with the name text, never colour alone |

Other rules:
- A dark theme (`#0B0C0C` bg, `#FFFFFF` text, `#5694CA` primary) follows `prefers-color-scheme`.
- `prefers-contrast: more` switches to pure black and white with a yellow focus ring.
- Font is Atkinson Hyperlegible, captions 24 px by default (adjustable from 18 to 40 px), and targets of at least 44 × 44 px.
- Status changes are announced in `aria-live` regions.

## Repo layout (`/home/user/firsthand`, TypeScript, npm workspaces)
```
server/     Node (Hono): POST /api/session (mint client secret), POST /api/speak (MP3), rate limit, CORS allowlist
            runs locally, and deploys to Render (Render MCP) or as a Cloudflare Worker
shared/     signspeak.ts (REST client), realtime.ts (WebRTC + event bus), session-config.ts, relay.ts (asr→slg, AUTO_SLG)
extension/  MV3: content-main.ts (getUserMedia wrapper: Meet mic = mix(real mic, TTS bus)),
            content-ui.ts (floating panel: avatar video, captions, Sign button, review box, settings),
            offscreen.ts (tabCapture of Meet audio → asr track), meet-dom.ts (name, raise hand, chat; isolated + guarded),
            background.ts, options.html
web-demo/   hosted judge demo: the same panel plus a fake "meeting" pane (sample ASL clip, sample speech)
test/       unit tests with a fake Sign-Speak server; Playwright e2e against mock-meet.html
docs/       RESEARCH.md, ARCHITECTURE.md (diagram), DEMO-SCRIPT.md, SUBMISSION.md
```

## Phases (each ends with tests green, a commit and a push on the feature branch)
- **First step, right after approval: update the repo docs.**
  - Add to `docs/RESEARCH.md`: the confirmed v1 API findings, the latency table, the build-around-our-own-text-relay decision with the `AUTO_SLG` experiment, and the Chrome-extension decision.
  - Add this plan as `docs/PLAN.md`, including the judging table and the palette.
  - Commit and push to `research/landscape`.
0. **Key hand-off (you):** create the key at client.sign-speak.com. I call `request_credential` for `api.sign-speak.com`, so the proxy injects it and I never see it.
1. **Scaffold + server:** workspaces, lint, Vitest, the fake Sign-Speak server, `/api/session` and `/api/speak`, with tests.
2. **Realtime spike (live API):**
   - A headless Chromium run with a fake camera (Sign-Speak's sample ASL clip converted to y4m) and fake audio (a TTS wav).
   - Check the `slr` transcript, the `asr` transcript, `slg.render` video frames, and the `AUTO_SLG` experiment.
   - Record latencies in `docs/RESEARCH.md`.
3. **shared/:** the realtime client, the relay, the event bus, with unit tests.
4. **Extension, Sign flow:**
   - the getUserMedia wrapper and audio mixer
   - Sign button: alert chime plus "James has something to say", raise hand, chat post
   - live captions, review box, then speak into the mic
   - Tested in Playwright, with the extension loaded, against `mock-meet.html` (a page that calls getUserMedia and records its outgoing audio).
5. **Extension, Listen flow:** tab capture to `asr`, captions plus the avatar in the panel, and the e2e test.
6. **Web demo + deploy:**
   - Build the web demo.
   - Deploy the server and the demo through the Render MCP (or `wrangler`).
   - Your step: put the key into the host's secret settings.
   - Then a smoke test against the deployed URL.
7. **Polish:**
   - apply the accessibility design system above as CSS tokens in `shared/theme.css`
   - an axe-core check in e2e
   - a self-review of every screen against the judging table
   - a consent screen
   - error and queue states (`session.waiting`)
   - a settings page (display name, voice, avatar, model)
8. **Submission pack:**
   - README with install steps (load unpacked, no Chrome Web Store needed)
   - ARCHITECTURE diagram
   - a 3-minute demo script
   - SUBMISSION.md text
   - a packaged `firsthand-extension.zip`
9. **Needs a person (you):** a real two-profile Meet test following the checklist in DEMO-SCRIPT.md, recording the video with a consenting Deaf signer, and submitting before 31 Dec, 11:59 PM ET.

## Verification
- `npm test` covers unit tests with the fake API: session config, relay de-duplication, the mixer, and server routes.
- `npm run e2e` uses Playwright plus the extension against mock-meet. It asserts that the outgoing mic track contains the TTS audio after Sign, and that the panel shows captions and avatar frames after speech.
- A live smoke script (`scripts/live-smoke.mjs`) runs the real API end to end with the sample clip. It is run in phases 2, 6 and 8.
- A manual real-Meet checklist is in `docs/DEMO-SCRIPT.md`.

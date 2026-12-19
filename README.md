# 🤟 DeafTalk: a two-way ASL voice in Google Meet

**Sign to your camera and the meeting hears you. Everything said in the meeting is captioned and signed by an avatar, right beside the call.**

Built for the [IRIS 5 Hackathon](https://www.sign-speak.com/hackathon) on the [Sign-Speak API](https://docs.sign-speak.com) (IRIS 5 sign recognition, live signing avatar, speech recognition, text to speech).

> **Judges, start here**
> - **Try it in your browser, no install:** https://deaftalk-hbc0.onrender.com. Sample mode needs no camera. Live mode uses your camera and IRIS 5.
> - **Try it in Google Meet:** [install the extension](#install-the-chrome-extension) (2 minutes, load unpacked).
> - **Demo video (3 min):** _link added at submission_
> - **How it is built:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · **Research:** [docs/RESEARCH.md](docs/RESEARCH.md)

![DeafTalk web demo: the sample signer signs while the avatar signs a colleague's words, with live captions](docs/screenshot-signing.png)

## The problem

Meetings run on speech. A Deaf professional in a Google Meet call can read captions, if they are on, but can't **take the floor** or **be heard** without an interpreter. Interpreters are booked days ahead, and most meetings are not. Typing in chat is slow, easy to miss, and leaves Deaf colleagues a step behind, in their second language.

## What DeafTalk does

| | |
|---|---|
| **Get the floor** | Press **🤟 Sign** or <kbd>Alt</kbd>+<kbd>S</kbd>. DeafTalk raises your hand in Meet, plays a short chime, and says *“James has something to say.”* into the call, so people pause. |
| **Be heard** | Sign to your camera. IRIS 5 locks in your words as you sign (about 2 s after you stop). You check the text, then it is spoken into the call **through your Meet microphone** as *“James, via ASL: …”*, and posted in chat. |
| **Follow along** | Colleagues' speech becomes large live captions, and each finished sentence is signed by the Sign-Speak avatar in the DeafTalk panel. |
| **Hearing colleagues install nothing** | They just hear a voice and see a raised hand and a chat line. |

The signer always reviews before anything is spoken, because recognition can be wrong. DeafTalk is **not a replacement for a qualified interpreter**: for important meetings, book one.

## How it uses Sign-Speak

One **realtime WebRTC session** carries all three live modalities at once (see [ARCHITECTURE](docs/ARCHITECTURE.md)):

| Need | Sign-Speak API |
|---|---|
| Your signing → English, live | Realtime `slr` with **IRIS 5 Glance** (glimpse for interim words, continuous mode) |
| Meeting audio → captions | Realtime `asr` (`asr.1`) on the colleagues' audio |
| Captions → signing avatar | Realtime `slg` (`slg.3`), driven by `slg.render` |
| Your words → the meeting's ears | `POST /v1/audio/speech` (`tts.1`) |
| Keeping the key safe | `POST /v1/realtime/client_secrets`: our server mints a one-session secret |

Sign-Speak has no single call for "sign to speech" or "speech to sign", so DeafTalk chains them. It relays finished meeting sentences to the avatar itself. If Sign-Speak turns out to sign recognised speech automatically, an `AUTO_SLG` detector stops the relay so nothing is signed twice.

## Install the Chrome extension

1. Download `deaftalk-extension.zip` from the [latest release](../../releases), or build it yourself (`npm ci && npm run build`, which produces `dist/extension`).
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the unzipped folder.
3. The settings page opens. Enter **your name** (the meeting hears it) and press **Save**. The hosted server address is filled in.
4. Join a Google Meet call. The **DeafTalk** panel appears at the bottom right. Press **Start DeafTalk**.

No Chrome Web Store account is needed. Works in Chrome and Edge 111+.

## Run it yourself

```bash
npm ci
npm run build
SIGN_SPEAK_API_KEY=s8k_sk_... npm start      # http://localhost:8787 (web demo + API)
```

- `npm test`: unit tests (server, session config, controller, relay) against a fake Sign-Speak API.
- `npm run e2e`: the extension in Chromium against a mock Meet page, plus the web demo. It checks that real synthesized speech leaves the microphone track over WebRTC, that Meet is unmuted and re-muted, the hand and the chat line, captions and avatar, and that axe-core finds **zero WCAG 2.2 AA violations**. Needs the server running.
- In the extension settings, set the server address to `http://localhost:8787` to use your own server.

Environment: `SIGN_SPEAK_API_KEY` (secret key, server only), `ALLOWED_ORIGINS` (extra web origins, comma-separated), `SIGN_SPEAK_AUTH_HEADER=x-api-key` (send the key in `X-API-Key` instead of `Authorization`), `PORT`.

## Accessibility

- Colours from the GOV.UK Design System (every text pair AA or better), the GOV.UK yellow focus ring, and Okabe–Ito speaker colours, always paired with names.
- Atkinson Hyperlegible type; captions 24 px by default (18–40 px).
- Keyboard-only use (<kbd>Alt</kbd>+<kbd>S</kbd>, <kbd>Enter</kbd> to speak, <kbd>Esc</kbd> to cancel) and targets of at least 44 px.
- Screen-reader live regions for finished captions and status.
- Honours `prefers-color-scheme`, `prefers-contrast` and `prefers-reduced-motion`.
- Alerts are visual first; nothing is sound-only.

## Privacy

- Camera video and meeting audio go to Sign-Speak only while the panel is on.
- DeafTalk stores no video, audio or transcripts.
- The Sign-Speak key never reaches the browser.
- The extension only talks to Meet, Sign-Speak and the DeafTalk server address you set.

## Licence

MIT.

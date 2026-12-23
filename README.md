<img src="brand/logo.svg" alt="Firsthand logo: two hands making the ASL sign MEETING, in place of a microphone's head" width="120">

# Firsthand

**Speak for yourself in Google Meet, in ASL.**

Firsthand is a Chrome extension for Deaf people who sign. You sign to your camera, [Sign-Speak's](https://www.sign-speak.com) IRIS 5 turns it into English, and your words are spoken into the call. When colleagues talk, an avatar signs what they say. They install nothing.

> **Judges, start here**
> - **In your browser, nothing to install:** https://firsthand-74uy.onrender.com/try.html (turn your sound on). The first load can take up to a minute while the free server wakes.
> - **In Google Meet:** [install the extension](#install), about 3 minutes.
> - **Demo video:** _link added at submission_

![The Firsthand demo: a meeting on the left, and the Firsthand panel on the right with the avatar signing a colleague's words](docs/screenshot-signing.png)

## The problem

Meetings run on speech. Captions let a Deaf signer follow along, but not answer. They type in chat while the conversation moves on, or need an interpreter booked in advance, and many everyday meetings never get one.

Firsthand is for those meetings. It does not replace a qualified interpreter: for important meetings, book one.

## What it does

**You sign, the meeting hears you.** Sign toward your camera with nothing to press. When you stop, the whole sentence is spoken through your own Meet microphone, so it comes from your tile. It's also posted in chat as "James (via ASL): …".

**They talk, you see it signed.** Click the Firsthand icon once per meeting. The avatar signs each sentence colleagues say, with the English underneath.

**You stay in control.**
- If IRIS 5 is less than 60% confident, the sentence waits for you to check it.
- **Correct** reopens the last line you said, so you can fix it and say it again.
- **Pause** stops Firsthand watching for signing.
- You can choose to check every sentence before it's spoken, or to press a button to sign instead of going hands-free.

## Install

You need Chrome or Edge 116 or newer, on a computer. The [website](https://firsthand-74uy.onrender.com/#install) has these steps with pictures.

1. Download `firsthand-extension.zip` from the website and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the unzipped folder.
3. In the settings page that opens, enter your name and click **Save**.
4. Pin the Firsthand icon: click the puzzle piece in Chrome's toolbar, then the pin.
5. Join a Google Meet call and click the icon once, or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd>. It shows **ON** and the panel opens.
6. Sign a sentence, then lower your hands. The call hears it.

**Testing alone?** Join the same call from your phone and talk there to see the avatar sign. To hear your own signed words, turn on *Also play my Firsthand voice on this computer* in settings, and use headphones.

## How it works

```mermaid
flowchart LR
  CAM["Your camera"] --> SS
  TAB["The meeting's sound<br/>(tab capture)"] --> SS
  SS[("One Sign-Speak<br/>realtime session")] -- "IRIS 5: your words in English" --> F["Firsthand panel"]
  SS -- "avatar signing<br/>what colleagues say" --> F
  F -- "text" --> V["Voice"]
  V -- "through your Meet microphone" --> C(("Colleagues"))
```

| Job | Sign-Speak | Model |
|---|---|---|
| Your signing to English | realtime `slr`, with Sign Activity Detection to start and stop it | **IRIS 5 View**, with an IRIS 5 Glimpse preview |
| Meeting speech to text | realtime `asr` | `asr.1` |
| Text to signing | realtime `slg` | `slg.3.md` |
| Backup when live video is blocked | `/v1/sign/translations` and `/v1/sign/generations` | IRIS 5 and `slg.3.md` |
| Text to voice | `/v1/audio/speech` | `tts.1` |

The hosted version speaks with ElevenLabs because it starts faster, and falls back to `tts.1`.

The logo shows the ASL sign MEETING. Its hands were redrawn, with an AI image tool, from Sign-Speak's avatar making the sign.

IRIS 5 reads whole sentences by default. It can also lock words while you're still signing, but that costs accuracy, so it's an option called *Speak while I sign*.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) covers the design, the server and every permission. [docs/RESEARCH.md](docs/RESEARCH.md) has the research behind it.

## What we measured

| Check | Result |
|---|---|
| From lowering your hands to speech, hands-free | About 2 to 4 seconds (21 Dec) |
| A human signer, from a small, low-resolution clip | IRIS 5 got 2 of 3 sentences, with 0.89 confidence (19 Dec) |
| Accessibility scan of the panel and demo (axe-core) | No WCAG 2.2 AA violations |

The timing comes from automated tests with the real IRIS 5 and a clip of Sign-Speak's avatar played through a fake camera, not from a person in a live call. IRIS 5 read that clip differently from run to run, so it shows speed, not accuracy.

## Accessibility

- Nothing depends on sound: every alert is visual.
- Captions are 24 px by default and go from 18 to 40 px.
- Everything works from the keyboard, with a clear focus ring and large buttons.
- It follows your system's dark mode, high contrast and reduced motion settings.
- Text is set in Atkinson Hyperlegible, a typeface made for legibility.

## Privacy

- Your camera and the meeting's sound go to Sign-Speak only while Firsthand is on. The words to be spoken go to the voice service.
- Firsthand doesn't store video, audio or transcripts.
- The Sign-Speak key stays on the server. The browser gets a key for one session only.
- Sessions close after 10 minutes with no signing or speech, and after 60 minutes in all.

## Limits

- ASL and English only.
- Recognition makes mistakes, more so with poor light or hands out of frame.
- Sign-Speak allows two live sessions per account by default. Others wait in a queue, and the panel shows their place.
- If Google changes Meet's page, the mute, chat and raise-hand helpers may stop working until they're updated.
- If your network blocks live video connections, Firsthand switches to a backup mode. It takes about 15 to 35 seconds per sentence and can't hear the meeting.

## If something doesn't work

| Problem | Try this |
|---|---|
| No panel in Meet | Join the call first; it doesn't show in the waiting room. Reload the Meet tab if it was open when you installed Firsthand. |
| The avatar isn't signing | Check that the icon shows **ON**. The avatar signs what other people say, not your own words. |
| Colleagues don't hear you | Leave the call, reload the tab and join again, so Firsthand is there when Meet asks for the microphone. |
| You don't hear your own voice | That's normal: it goes to the others. See *Testing alone* above. |
| It reacts to movement that isn't signing | Press **Pause**, or turn off hands-free in settings and use <kbd>Alt</kbd>+<kbd>S</kbd>. |

## Run it yourself

```bash
npm ci
npm run build                               # dist/extension and dist/web-demo
SIGN_SPEAK_API_KEY=s8k_sk_... npm start     # http://localhost:8787
npm test                                    # 59 unit tests
npx playwright install chromium             # once, before the next command
npm run smoke                               # 7 browser tests against the hosted server, with real IRIS 5 (needs ffmpeg)
```

```
extension/   the Chrome extension
shared/      the panel, the Sign-Speak session and the turn-taking logic
server/      the small server that holds the API keys
web-demo/    the website and browser demo
test/        unit and browser tests
```

Firsthand is an entry to the [IRIS 5 Hackathon](https://www.sign-speak.com/hackathon). MIT licence, see [LICENSE](LICENSE).

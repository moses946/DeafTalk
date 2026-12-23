# Submission answers (IRIS 5 Hackathon form)

Each block is plain text, ready to paste. Limited fields are under 1,000 characters.

## Project name

```text
Firsthand
```

## Short description

```text
Firsthand lets Deaf people speak for themselves in Google Meet. You sign to your camera and the meeting hears your words out loud. When someone else talks, an avatar signs it back to you.
```

## What problem does it solve, and who is it for?

```text
If you're Deaf and you sign, most work meetings aren't built for you. Captions tell you what everyone is saying, but they don't help you answer. So you type in the chat, and by the time you hit send, the conversation has moved on. An interpreter fixes that, but you have to book one ahead, and nobody books one for a quick team call.

Firsthand is for those calls. It's a small panel inside Google Meet. You sign, and when you stop, your sentence is spoken in the meeting from your own tile. When a colleague talks, an avatar signs it to you with the English underneath.

You decide what gets said in your name. If IRIS 5 isn't sure what you signed, it asks you first. If something comes out wrong, you can correct it.

Your colleagues don't install anything. They just hear you.

It isn't a replacement for a qualified interpreter, and for important meetings you should still have one. It's for all the other meetings, where today you'd have no voice at all.
```

## Which parts are new?

```text
Everything. I built Firsthand from scratch for this hackathon.

That means the Google Meet extension, the hands-free signing that turns into speech, the avatar that signs what colleagues say, the checks that stop a wrong sentence being spoken in your name, the server behind it, and the website where you can try it in your browser.

The hardest part was getting sound in and out of Meet. Your signed words have to come from your own microphone so that colleagues hear them from you, and Firsthand has to hear the meeting without asking you to share your screen every time.

One idea came from my own earlier project, Signvrse, where I had worked out how to capture a meeting tab's sound. I used the same approach here but wrote the code again.

I didn't build the sign language models. Those are Sign-Speak's. The hosted version also uses ElevenLabs for the speaking voice.
```

## Working prototype

```text
The quick way, in your browser with nothing to install:
https://firsthand-74uy.onrender.com/try.html
Sample mode needs no camera. Live mode uses yours. The first load can take up to a minute while the free server wakes.

In a real Google Meet call (about 3 minutes, Chrome or Edge 116+):
1. Download and unzip the extension from https://firsthand-74uy.onrender.com/#install (steps with pictures).
2. Open chrome://extensions, turn on Developer mode, click Load unpacked and choose the folder.
3. Enter your name in the settings page that opens, and click Save.
4. Join a Meet call and click the Firsthand icon once. It shows ON.
5. Sign a sentence, then lower your hands. When someone else talks, the avatar signs.

Testing alone? Join the same call from your phone and talk there to see the avatar. To hear your own signed words, turn on "Also play my Firsthand voice on this computer" in settings.

No account or API key needed. Free through January 5, 2027.
```

## How is Sign-Speak's technology integrated?

```text
IRIS 5 is the user's voice. Take it out and there's no product.

When you join a call, Firsthand opens one Sign-Speak realtime session that does three things at once:
- IRIS 5 View reads your signing (slr). Sign Activity Detection notices when you start and stop, so you never press a button. IRIS 5 Glimpse shows a live preview.
- asr.1 listens to the meeting and writes down what people say.
- slg.3.md signs those words back to you as a live avatar.

If your network blocks live video, Firsthand falls back to /v1/sign/translations, also with IRIS 5, and /v1/sign/generations. It's slower, but you can still speak.

I tried continuous mode first, and it made too many mistakes. When words are spoken in your name, being right matters more than being a second faster, so IRIS 5 now reads the whole sentence.

The hosted version speaks with ElevenLabs because it starts sooner, with Sign-Speak's tts.1 as backup. My API key stays on the server; browsers only get a short-lived secret.
```

## Technical verification

```text
The code is public: https://github.com/moses946/firsthand
You can also just use it: https://firsthand-74uy.onrender.com/try.html

If you want to see where Sign-Speak comes in, start with these files:
- shared/src/session-config.ts sets up the session with IRIS 5, asr and slg
- shared/src/realtime.ts connects to it
- shared/src/controller.ts takes what IRIS 5 read and speaks it
- shared/src/relay.ts sends what colleagues say to the avatar
- server/src/app.ts creates the client secrets

"npm run smoke" tests the whole thing against the real API. It plays a signing clip into a fake camera, lets IRIS 5 read it, and checks that speech comes out of the microphone. In those tests, speech started about 2 to 4 seconds after the signing stopped.

On your side, my account's usage should show realtime sessions using slr, asr and slg together.
```

## Code repository link

```text
https://github.com/moses946/firsthand
```

## Product feedback

**How easy was the API to use?** Suggested: 4. It's your call.

**What worked well?**

```text
Having everything in one realtime session. Reading signing, hearing speech and running the avatar all happen over one connection, so there was much less to build. Sign Activity Detection was the other big one: it gave me hands-free signing with very little code.
```

**What should we improve?**

```text
- The realtime events need better docs. The spec doesn't explain what slr.transcript.delta sends, or say whether a final segment can still change.
- Tell people what each eagerness setting costs in accuracy. I picked the fastest one, got poor results, and had to work out why.
- Text to speech needs streaming and more voices. Waiting 1.2 to 3.6 seconds for a sentence is too long in a conversation, which is why I added ElevenLabs.
- Chrome records WebM by default, but sign/translations rejected my WebM clips. Accepting them, or a clearer error, would help.
```

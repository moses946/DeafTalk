# Demo media

All files here were made during the IRIS 5 Hackathon, for Firsthand's demo. Everything is from the Sign-Speak API except the two `say-` clips:

- `sign1.mp4`, `sign2.mp4`, `sign3.mp4`: Sign-Speak avatar renders (`POST /v1/sign/generations`, `slg.3.md`) of the colleagues' three lines.
- `signer-sample.mp4`: a Sign-Speak avatar render of "Can we go back to the last slide?", used in place of a human signer, used by the sample signer. The demo shows IRIS 5's saved reading of it (0.90 confidence, the same in 4 of 4 runs), and a button has IRIS 5 read it again.
- `line1.mp3`, `line2.mp3`, `line3.mp3`: Sign-Speak text to speech (`POST /v1/audio/speech`, `tts.1`).
- `say-attention.mp3`, `say-plain.mp3`: what the meeting hears from the signer, in the hosted server's ElevenLabs voice.

No third-party footage or music.

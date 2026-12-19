# Demo video script (3 minutes or less) and real-Meet checklist

## Before recording
- A consenting Deaf signer (written consent for the footage, per the hackathon rules) and one hearing colleague, in a real Google Meet call.
- The signer's Chrome has the extension, their name set (e.g. James), and the defaults (announce on, review on).
- Captions on in the video editor; ASL picture-in-picture of the signer in every shot.

## Script
| Time | Shot | What happens / on-screen text |
|---|---|---|
| 0:00–0:20 | Signer to camera, in ASL (captioned) | “In meetings I can read, if captions are on. But I can't take the floor, and I can't be heard.” |
| 0:20–0:35 | Title card | **DeafTalk: a two-way ASL voice in Google Meet.** Built on Sign-Speak IRIS 5. |
| 0:35–1:20 | Meet call, signer's screen | The colleague talks; captions and the avatar sign along in the DeafTalk panel. The signer presses **Alt+S**: hand up, chime, the colleague's laptop audibly says “James has something to say.” The colleague stops. James signs; the words lock in. James checks the text and presses Enter. The colleague's laptop: “James, via ASL: Can we go back to the last slide?” Chat line appears. |
| 1:20–1:45 | Colleague's screen | Nothing installed: they just hear James, see the raised hand and the chat line. |
| 1:45–2:20 | Architecture diagram | One realtime session: IRIS 5 up, avatar down, meeting audio to captions; TTS into Meet's mic; the key stays on the server. |
| 2:20–2:45 | Accessibility | Keyboard-only use, big captions, high contrast and dark mode, axe-core: 0 violations. Review before speaking. |
| 2:45–3:00 | Close | Web demo URL, the repo. “DeafTalk is not a replacement for an interpreter: it's for the meetings that never get one.” |

## Real-Meet checklist (two Chrome profiles or two computers)
- [ ] Profile A (extension, name "James") joins a Meet. Profile B (no extension) joins the same Meet.
- [ ] A: the DeafTalk panel appears after joining. **Start DeafTalk** reaches **Ready** (waiting-room position shown if busy).
- [ ] B talks: A sees captions within about 2 s of each sentence ending, and the avatar signs it.
- [ ] A keeps Meet muted, presses **Alt+S**: B sees A's hand raised and hears the chime plus “James has something to say.” A's mic goes back to muted.
- [ ] A signs, presses **Alt+S**, and the text appears for review. Edit a word, press Enter: B hears “James, via ASL: …”. Chat shows “James (via ASL): …”. A's hand goes down.
- [ ] Cancel and Sign again work; Esc cancels.
- [ ] Hands-free (settings): signing toward the camera starts and stops recognition by itself.
- [ ] Turn the extension off in settings: Meet works exactly as normal.
- [ ] Note the latencies: Alt+S (done) → text, Enter → audio on B, B's sentence end → caption, and caption → avatar starts.

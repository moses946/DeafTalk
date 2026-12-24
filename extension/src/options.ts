import { loadFont } from '../../shared/src/font.ts';
import { withDefaults, type ExtSettings } from './protocol.ts';

const form = document.getElementById('form') as HTMLFormElement;
const status = document.getElementById('status')!;
const out = document.getElementById('captionSizeOut')!;
const field = (k: keyof ExtSettings) => form.elements.namedItem(k) as HTMLInputElement | HTMLSelectElement;

async function load() {
  const s = withDefaults(await chrome.storage.sync.get(null));
  for (const [k, v] of Object.entries(s)) {
    const el = field(k as keyof ExtSettings);
    if (!el) continue;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = !!v;
    else el.value = String(v);
  }
  out.textContent = String(s.captionSize);
}

field('captionSize').addEventListener('input', (e) => (out.textContent = (e.target as HTMLInputElement).value));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = field('name').value.trim();
  const serverUrl = field('serverUrl').value.trim().replace(/\/$/, '');
  if (!name) {
    status.textContent = 'Please enter your name, so the meeting knows who is speaking.';
    field('name').focus();
    return;
  }
  try {
    new URL(serverUrl);
  } catch {
    status.textContent = 'The server address is not a valid web address.';
    field('serverUrl').focus();
    return;
  }
  // A self-hosted server needs permission to be reached from the extension.
  const origin = new URL(serverUrl).origin + '/*';
  if (!(await chrome.permissions.contains({ origins: [origin] }))) {
    const granted = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
    if (!granted) {
      status.textContent = 'Firsthand needs permission to reach that server address.';
      return;
    }
  }
  const s: ExtSettings = {
    // Start from what is stored, so things with no field here (the privacy answer) are kept.
    ...withDefaults(await chrome.storage.sync.get(null)),
    name,
    serverUrl,
    voice: field('voice').value as ExtSettings['voice'],
    model: field('model').value as ExtSettings['model'],
    avatar: field('avatar').value,
    autoSlg: field('autoSlg').value as ExtSettings['autoSlg'],
    captionSize: Number(field('captionSize').value),
    announce: (field('announce') as HTMLInputElement).checked,
    reviewBeforeSpeaking: (field('reviewBeforeSpeaking') as HTMLInputElement).checked,
    handsFree: (field('handsFree') as HTMLInputElement).checked,
    sayImSigning: (field('sayImSigning') as HTMLInputElement).checked,
    stopWindowMs: Number(field('stopWindowMs').value),
    tellMeeting: (field('tellMeeting') as HTMLInputElement).checked,
    speakEarly: (field('speakEarly') as HTMLInputElement).checked,
    includeMic: (field('includeMic') as HTMLInputElement).checked,
    monitorOwnVoice: (field('monitorOwnVoice') as HTMLInputElement).checked,
    sampleMode: (field('sampleMode') as HTMLInputElement).checked,
    enabled: (field('enabled') as HTMLInputElement).checked,
  };
  await chrome.storage.sync.set(s);
  status.textContent = 'Saved. Reload your Meet tab to use the new settings.';
});

void loadFont();
void load();

// Product site: copy buttons, a warning for browsers that can't run the extension, and still
// video for people who asked for reduced motion.
for (const btn of document.querySelectorAll('[data-copy]')) {
  btn.addEventListener('click', async () => {
    const text = document.getElementById(btn.dataset.copy).textContent.trim();
    const status = btn.parentElement.querySelector('.copied');
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copied. Now paste it into the address bar.';
    } catch {
      status.textContent = 'Select the address and copy it.';
    }
  });
}

// Chrome and Edge (Chromium 116+) on a computer can load the extension.
const ua = navigator.userAgentData;
const chromium = ua ? ua.brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand)) : /Chrome\/\d+/.test(navigator.userAgent);
const mobile = ua ? ua.mobile : /Android|iPhone|iPad/.test(navigator.userAgent);
if (!chromium || mobile) document.getElementById('browser-warning').hidden = false;

if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
  for (const v of document.querySelectorAll('video[autoplay]')) {
    v.removeAttribute('autoplay');
    v.pause();
    v.controls = true;
  }
}

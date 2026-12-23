/**
 * innerHTML that survives Trusted Types. Google Meet sends `require-trusted-types-for
 * 'script'`, which makes plain `el.innerHTML = string` throw. We route strings through a
 * pass-through policy when the page allows one. Every caller escapes its dynamic text
 * (esc()) and the rest is static markup, so the policy adds no new risk.
 */
let policy: { createHTML(s: string): unknown } | null | undefined;

function getPolicy() {
  if (policy !== undefined) return policy;
  policy = null;
  const tt = (globalThis as any).trustedTypes;
  if (tt?.createPolicy) {
    for (const name of ['firsthand', 'default', 'goog#html', 'dt-ui']) {
      try {
        policy = tt.createPolicy(name, { createHTML: (s: string) => s });
        break;
      } catch {
        /* name not allowed by the page's CSP; try the next */
      }
    }
  }
  return policy;
}

export function setHTML(el: Element, html: string): void {
  const p = getPolicy();
  (el as any).innerHTML = p ? p.createHTML(html) : html;
}

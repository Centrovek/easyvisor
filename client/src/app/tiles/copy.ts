/** Copies a text; if the browser refuses, selects it in `el` so Ctrl+C works. Says whether it was copied. */
export async function copyText(text: string, el?: HTMLElement): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    if (el) { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s?.removeAllRanges(); s?.addRange(r); }
    return false;
  }
}

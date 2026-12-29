// Notes are Markdown, and may hold HTML from a script or another person. The
// result is built again from a short list of harmless tags, so nothing in a
// note can run, load from elsewhere or change the page around it.
import { marked } from 'marked';
import { layOut, type Look } from './scriptnotes';

const TAGS = new Set(['a', 'b', 'blockquote', 'br', 'center', 'code', 'del', 'details', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'kbd', 'li', 'ol', 'p', 'pre', 's', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul']);
/** Dropped with everything inside them. */
const DROP = new Set(['script', 'style', 'template', 'iframe', 'object', 'embed', 'noscript', 'title', 'textarea', 'select', 'svg', 'math']);

/** The link, if it is one to follow: a web page or an email address. */
export function safeLink(raw: string | null): string | undefined {
  try { const u = new URL(raw ?? ''); return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : undefined; } catch { return undefined; }
}
export const safeImage = (raw: string | null) => (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\s]+$/.test(raw ?? '') ? raw! : undefined);

/** `own`: Easyvisor's pictures, by the elements that stand for them. */
function copy(from: Node, to: Node, doc: Document, own: Map<Node, Node>) {
  for (const n of from.childNodes) {
    if (own.has(n)) { to.appendChild(own.get(n)!); continue; }
    if (n.nodeType === 3) { to.appendChild(doc.createTextNode(n.textContent ?? '')); continue; }
    if (n.nodeType !== 1) continue;
    const el = n as Element, tag = el.localName;
    if (DROP.has(tag)) continue;
    if (tag === 'img') {
      const src = safeImage(el.getAttribute('src')), link = safeLink(el.getAttribute('src'));
      if (src) { const i = doc.createElement('img'); i.src = src; i.alt = el.getAttribute('alt') ?? ''; to.appendChild(i); }
      // pictures from elsewhere would tell that server who looks at this page
      else if (to.nodeName === 'A' || !link) to.appendChild(doc.createTextNode(el.getAttribute('alt') || (link ? 'picture' : '')));
      else to.appendChild(anchor(doc, link, el.getAttribute('alt') || 'picture'));
      continue;
    }
    if (tag === 'input' && el.getAttribute('type') === 'checkbox') { to.appendChild(doc.createTextNode(el.hasAttribute('checked') ? '☑ ' : '☐ ')); continue; }
    if (!TAGS.has(tag)) { copy(el, to, doc, own); continue; }
    if (tag === 'a') {
      const href = safeLink(el.getAttribute('href'));
      if (!href) { copy(el, to, doc, own); continue; }
      const a = anchor(doc, href, '');
      copy(el, a, doc, own); to.appendChild(a); continue;
    }
    const out = doc.createElement(tag);
    if (tag === 'ol' && /^\d+$/.test(el.getAttribute('start') ?? '')) out.setAttribute('start', el.getAttribute('start')!);
    copy(el, out, doc, own);
    to.appendChild(out);
  }
}
function anchor(doc: Document, href: string, text: string) {
  const a = doc.createElement('a');
  a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
  if (text) a.textContent = text;
  return a;
}

/** `look`: the app, when these are the notes of a guest that a community script made. */
export function renderMarkdown(text: string, look?: Look, doc = document): DocumentFragment {
  const html = marked.parse(text, { async: false, gfm: true, breaks: true }) as string;
  const out = doc.createDocumentFragment();
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  copy(body, out, doc, look ? layOut(body, look, doc) : new Map()); // a parsed document runs and loads nothing
  return out;
}

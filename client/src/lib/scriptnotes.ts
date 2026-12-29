// The notes a community script writes start with that project's own large logo.
// Easyvisor shows the app's icon there, and the logo small, beside the link for
// donations. The rest stays as the script wrote it, and nothing is changed in Proxmox.
import logo from '../app/community-scripts.png';

/** An app's pictures, best first, and its name. */
export type Look = { srcs: string[]; name: string };

const LOGO = /^https:\/\/raw\.githubusercontent\.com\/(?:community-scripts|tteck)\/[^?#]*\/logo[^/?#]*\.(?:png|svg)$/i;
const DONATE = /^https:\/\/(?:www\.)?(?:ko-fi\.com|buymeacoffee\.com|community-scripts\.org\/donate)(?:[/?#]|$)/i;

/** A picture that tries its next address when one doesn't load, and goes when none does. */
export function picture(doc: Document, srcs: string[], name: string, cls: string): HTMLImageElement {
  const i = doc.createElement('img');
  let n = 0;
  i.className = cls; i.alt = name; i.referrerPolicy = 'no-referrer';
  i.onerror = () => { if (++n < srcs.length) i.src = srcs[n]; else i.remove(); };
  i.src = srcs[0];
  return i;
}

/** Lay out a script's notes, as read by the parser. Returns Easyvisor's own pictures by the
 *  elements that stand for them; empty for notes that no script wrote. */
export function layOut(notes: ParentNode, look: Look, doc: Document): Map<Node, Node> {
  const own = new Map<Node, Node>();
  const big = [...notes.querySelectorAll('img')].find((x) => LOGO.test(x.getAttribute('src') ?? ''));
  if (!big) return own;
  own.set(big, picture(doc, [logo], 'Community-Scripts', 'by'));
  const link = big.closest('a') ?? big;
  const icon = big.ownerDocument.createElement('span');
  if (look.srcs.length) own.set(icon, picture(doc, look.srcs, look.name, 'app'));
  link.before(icon);
  const give = [...notes.querySelectorAll('a')].find((x) => DONATE.test(x.getAttribute('href') ?? ''));
  if (give) {
    give.before(link, ' ');
    // an older badge, whose text is only in its picture
    for (const x of give.querySelectorAll('img')) if (/coffee/i.test(x.alt)) x.alt = 'Buy us a coffee';
  }
  return own;
}

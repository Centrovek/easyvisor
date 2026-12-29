// Some logos are all black or all white and vanish on a background like them.
// This tells which they are, so tiles/Icon.svelte can put something behind them.
export type Tone = 'dark' | 'light' | '';

const lum = (r: number, g: number, b: number) => { const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
/** What a picture's pixels (RGBA) make it: dark or light when most of what shows is, with nothing of the other to read it by. */
export function toneOf(px: ArrayLike<number>): Tone {
  let n = 0, dark = 0, light = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const l = lum(px[i], px[i + 1], px[i + 2]);
    n++;
    if (l < 0.06) dark++; else if (l > 0.6) light++;
  }
  if (!n) return '';
  return dark / n > 0.6 && light / n < 0.1 ? 'dark' : light / n > 0.6 && dark / n < 0.1 ? 'light' : '';
}

const SIDE = 32, seen = new Map<string, Promise<Tone>>();
/** The tone of the picture at an address; '' when it can't be told, as when its site doesn't let pages read its pictures. */
export function pictureTone(src: string): Promise<Tone> {
  let t = seen.get(src);
  if (!t) seen.set(src, (t = measure(src).catch(() => '')));
  return t;
}
async function measure(src: string): Promise<Tone> {
  // Its own copy: asking for the shown picture this way would hide it where the site says no.
  const img = new Image(SIDE, SIDE);
  img.crossOrigin = 'anonymous'; img.referrerPolicy = 'no-referrer'; img.src = src;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = SIDE;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, SIDE, SIDE);
  return toneOf(g.getImageData(0, 0, SIDE, SIDE).data);
}

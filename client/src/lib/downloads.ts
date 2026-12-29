// Getting ISOs, container templates, OVA files and disk images onto a storage, as Proxmox does it:
// upload a file, have the node download a URL, take a template from Proxmox's
// list, or pull an OCI image (Proxmox VE 9.1 and later).
import { ApiError, get, opt, upload, waitTask, write } from './api';
import { openForm, clean, type Field, type Opt, type Vals, type Ctx, type Done } from './form.svelte';
import { size } from './format';

export type Kind = 'iso' | 'vztmpl' | 'import';
/** Where it goes. `nodes`: the nodes to choose from; one means there's nothing to ask. */
export type Target = { storage: string; nodes: string[]; done?: () => void };

const EXT: Record<Kind, { re: RegExp; accept: string; say: string }> = {
  iso: { re: /\.(iso|img)$/i, accept: '.iso,.img', say: 'The name must end in .iso or .img.' },
  vztmpl: { re: /\.tar(\.(gz|xz|zst|bz2))?$/i, accept: '.gz,.xz,.zst,.bz2,.tar', say: 'The name must end in .tar.gz, .tar.xz, .tar.zst, .tar.bz2 or .tar.' },
  // Proxmox takes these in lowercase only
  import: { re: /\.(ova|qcow2|raw|vmdk)$/, accept: '.ova,.qcow2,.raw,.vmdk,.img', say: 'The name must end in .ova, .qcow2, .raw or .vmdk, in lowercase.' },
};
/** An error if Proxmox wouldn't take this file name for this kind of file. */
export const nameError = (kind: Kind, name: string) =>
  name.includes('/') ? 'A file name, without folders.' : name.length > 255 ? 'At most 255 characters.' : EXT[kind].re.test(name) ? undefined : EXT[kind].say;

/** The file name at the end of a URL, or ''. */
export function urlName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
  } catch {
    return '';
  }
}

/** An import's name as Proxmox takes it: a lowercase ending, and for .img the ending of what is really inside. */
export const importName = (name: string, img: string) => name.replace(/\.(ova|qcow2|raw|vmdk|img)$/i, (e) => (/img/i.test(e) ? `.${img}` : e.toLowerCase()));
const isImg = (name: string) => /\.img$/i.test(name);
/** Whether a file is a qcow2 image, whatever its name says; every one starts with "QFI" and the byte 0xfb. */
export const isQcow2 = async (f: Blob) => {
  const b = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  return b[0] === 0x51 && b[1] === 0x46 && b[2] === 0x49 && b[3] === 0xfb;
};

/** For an ISO that is served compressed: the name without the ending, and how to unpack it. */
export function unpack(kind: Kind, name: string): { name: string; compression: string } {
  const m = kind === 'iso' ? name.match(/^(.+\.(?:iso|img))\.(gz|lzo|zst|bz2)$/i) : null;
  return m ? { name: m[1], compression: m[2].toLowerCase() } : { name, compression: '' };
}

/** Split "docker.io/library/nginx:1.27" into image and tag; a port in the registry's address isn't a tag. */
export function splitRef(x: string): { image: string; tag: string } {
  const s = x.trim().replace(/^(docker|https?):\/\//, '');
  const at = s.lastIndexOf(':');
  return at > s.lastIndexOf('/') ? { image: s.slice(0, at), tag: s.slice(at + 1) } : { image: s, tag: '' };
}

const HASH_LENGTH: Record<string, number> = { md5: 32, sha1: 40, sha224: 56, sha256: 64, sha384: 96, sha512: 128 };
const nodeOf = (t: Target, v: Vals) => v.node || t.nodes[0];
const storagePath = (t: Target, v: Vals) => `/nodes/${nodeOf(t, v)}/storage/${encodeURIComponent(t.storage)}`;
const sum = (v: Vals): Record<string, string> => (v.alg && v.checksum ? { 'checksum-algorithm': v.alg, checksum: v.checksum.trim() } : {});

/** A look-up, with Proxmox's own message if it fails (get puts the path in front). */
export const ask = <T>(path: string): Promise<T> => get<T>(path).catch((e) => {
  throw e instanceof ApiError ? new ApiError(e.status, e.message.replace(/^\/\S+: \d+ ?/, '') || `Failed (${e.status}).`) : e;
});
const oldPve = (e: unknown) => (e instanceof ApiError && e.status === 501 ? new Error('This node can’t pull OCI images; that needs Proxmox VE 9.1 or later.') : e);

/** The same for looking up tags, where any other failure is only "skopeo … exit code 1". */
const noTags = (e: unknown) => (e instanceof ApiError && e.message.includes('skopeo') && e.message.includes('exit code') ? new Error('Couldn’t list its tags. Check the image name, that it’s public, and that the node can reach the registry.') : oldPve(e));

// ---- fields both dialogs share

const nodeField = (t: Target): Field[] =>
  t.nodes.length > 1 ? [{ k: 'node', label: 'Node', type: 'select', options: t.nodes.map((n) => [n, n] as Opt), help: `${t.storage} is separate on each node` }] : [];

const fileFields = (kind: Kind, t: Target): Field[] => [
  { k: 'file', label: 'File', type: 'file', req: true, wide: true, accept: EXT[kind].accept, show: (v) => v.src === 'upload' },
  {
    k: 'url', label: 'URL', req: true, wide: true, placeholder: 'https://', show: (v) => v.src === 'url',
    check: (x) => (/^https?:\/\/\S+$/.test(x.trim()) ? undefined : 'An address starting with http:// or https://.'),
    btn: {
      label: 'Check', run: async (v) => {
        const m = await ask<{ filename?: string; size?: number; mimetype?: string }>(`/nodes/${nodeOf(t, v)}/query-url-metadata?url=${encodeURIComponent(v.url.trim())}${v.insecure ? '&verify-certificates=0' : ''}`);
        const u = unpack(kind, m.filename || urlName(v.url.trim()));
        return { set: { name: u.name, compression: u.compression }, note: `Found it${m.size ? `: ${size(m.size)}` : ''}${m.mimetype ? ` (${m.mimetype})` : ''}` };
      },
    },
  },
  { k: 'name', label: 'Save as', wide: true, placeholder: 'same name as the original', show: isFile, check: (x) => nameError(kind, kind === 'import' ? importName(x.trim(), 'raw') : x.trim()) },
  ...(kind === 'import' ? [{
    k: 'img', label: 'What the .img file is', type: 'select', wide: true, show: (v) => v.src === 'url' && isImg(v.name?.trim() || urlName(v.url?.trim() ?? '')),
    options: [['qcow2', 'qcow2 (Ubuntu’s cloud images are)'], ['raw', 'raw']], help: 'The download page usually says. If you’re not sure, try qcow2: Proxmox refuses it if that’s wrong',
  } as Field] : []),
  { k: 'alg', label: 'Checksum type', type: 'select', more: true, show: isFile, options: [['', 'don’t check'], ...Object.keys(HASH_LENGTH).reverse().map((a) => [a, a.toUpperCase()] as Opt)] },
  {
    k: 'checksum', label: 'Checksum', req: true, more: true, show: (v) => isFile(v) && !!v.alg, help: 'From the download page; a file that doesn’t match is thrown away',
    check: (x, v) => (/^[0-9a-f]+$/i.test(x.trim()) && x.trim().length === HASH_LENGTH[v.alg] ? undefined : `${HASH_LENGTH[v.alg]} characters, 0-9 and a-f.`),
  },
  ...(kind === 'iso' ? [{ k: 'compression', label: 'Unpack it', type: 'select', more: true, show: (v) => v.src === 'url', options: [['', 'no'], ['gz', 'gzip'], ['zst', 'zstd'], ['bz2', 'bzip2'], ['lzo', 'lzo']] } as Field] : []),
  { k: 'insecure', label: 'Skip the certificate check', type: 'check', more: true, show: (v) => v.src === 'url', help: 'Only for a server you trust with a self-signed certificate' },
];
function isFile(v: Vals) {
  return v.src === 'upload' || v.src === 'url';
}

// Submits return only the task's ID, not the node picked: Proxmox runs an upload's
// task on the node you're connected to, and the ID says where a task really is.
async function submitFile(kind: Kind, t: Target, v: Vals, ctx: Ctx): Promise<Done> {
  if (v.src === 'upload') {
    const f = ctx.files.file;
    if (!f) throw new Error('Pick a file.');
    let name = v.name.trim() || f.name;
    if (kind === 'import') {
      // as raw, Proxmox would take a qcow2 image for the disk itself, and the VM couldn't start
      const q = await isQcow2(f);
      name = importName(name, q ? 'qcow2' : 'raw');
      if (q && name.endsWith('.raw')) throw new Error('This file is a qcow2 image. Give it a name that ends in .qcow2.');
    }
    const bad = nameError(kind, name);
    if (bad) throw new Error(bad);
    const task = await upload(`${storagePath(t, v)}/upload`, { content: kind, ...sum(v) }, f, name,
      (sent, total) => ctx.say(sent < total ? `Uploading: ${Math.floor((sent / total) * 100)}% of ${size(total)}` : 'Uploaded; the node is saving it…'), ctx.onCancel);
    ctx.onCancel(null);
    return task;
  }
  const url = v.url.trim();
  const auto = unpack(kind, urlName(url));
  const typed = v.name.trim() || auto.name;
  const name = kind === 'import' ? importName(typed, v.img || 'qcow2') : typed;
  const bad = nameError(kind, name);
  if (bad) throw new Error(`${bad} Fill in “Save as”.`);
  return write('POST', `${storagePath(t, v)}/download-url`, clean({
    content: kind, url, filename: name, compression: v.compression || (v.name.trim() ? '' : auto.compression), ...sum(v), 'verify-certificates': v.insecure ? '0' : '',
  }));
}

// ---- ISOs

export const addIso = (t: Target) => openForm({
  title: `Add an ISO to ${t.storage}`,
  ok: 'Add ISO', long: true, done: t.done,
  fields: [
    { k: 'src', label: 'From', type: 'select', wide: true, options: [['url', 'A web address (the node downloads it)'], ['upload', 'A file on this computer']] },
    ...nodeField(t),
    ...fileFields('iso', t),
  ],
  submit: (v, ctx) => submitFile('iso', t, v, ctx),
});

// ---- OVA files and disk images (lib/guestimport.ts and lib/creators.ts make VMs from them)

/** Proxmox checks an OVA by listing it with tar, and a file that isn't one only gets tar's own error. */
export const ovaError = (m: string) => (/\btar\b.*exit code|no \.ovf file/.test(m) ? 'This isn’t a valid OVA file: it can’t be unpacked, or has no VM description (.ovf) inside. If it was downloaded, it may be incomplete.' : m);

export const addImport = (t: Target) => openForm({
  title: `Add an OVA or disk image to ${t.storage}`,
  intro: 'An OVA is a whole VM exported from VMware, VirtualBox or another system. A disk image (qcow2, raw, img or vmdk) is one disk, like the cloud images Linux distributions offer; a vmdk has to be a single file. Once it is here, make a VM from it on the Contents page.',
  ok: 'Add file', long: true, done: t.done,
  fields: [
    { k: 'src', label: 'From', type: 'select', wide: true, options: [['upload', 'A file on this computer'], ['url', 'A web address (the node downloads it)']] },
    ...nodeField(t),
    ...fileFields('import', t),
  ],
  submit: (v, ctx) => submitFile('import', t, v, ctx).catch((e) => { throw e instanceof Error ? new Error(ovaError(e.message)) : e; }),
  wait: async (node, upid) => ovaError(await waitTask(node, upid, 6 * 3600)),
});

// ---- container templates

export type Apl = { template: string; package?: string; version?: string; headline?: string; section?: string };
const lists = new Map<string, Promise<Apl[] | null>>();
/** Proxmox's template list as this node has it. Kept for the page's life, since the form asks on every change. */
function aplinfo(node: string): Promise<Apl[]> {
  let p = lists.get(node);
  if (!p) {
    p = opt<Apl[]>(`/nodes/${node}/aplinfo`);
    lists.set(node, p);
    p.then((l) => { if (!l?.length) lists.delete(node); });
  }
  return p.then((l) => l ?? []);
}
const SECTIONS: Record<string, string> = { system: 'Operating systems', turnkeylinux: 'TurnKey Linux apps', mail: 'Mail' };
/** The list's sections, operating systems first. */
export const sectionOpts = (l: Apl[]): Opt[] =>
  [...new Set(l.map((a) => a.section ?? ''))].sort((a, b) => Number(b === 'system') - Number(a === 'system') || a.localeCompare(b)).map((s) => [s, SECTIONS[s] ?? (s || 'Other')]);
/** One section's templates, by name. */
export const templateOpts = (l: Apl[], section: string): Opt[] =>
  l.filter((a) => (a.section ?? '') === section).map((a) => [a.template, a.package ? `${a.package} ${a.version ?? ''}`.trim() : a.template] as Opt).sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));

export const addTemplate = (t: Target) => openForm({
  title: `Add a container template to ${t.storage}`,
  ok: 'Add template', long: true, done: t.done,
  fields: [
    { k: 'src', label: 'From', type: 'select', wide: true, options: [['list', 'Proxmox’s template list'], ['oci', 'An OCI image (Docker Hub and other registries)'], ['url', 'A web address (the node downloads it)'], ['upload', 'A file on this computer']] },
    ...nodeField(t),
    { k: 'section', label: 'Kind', type: 'select', show: (v) => v.src === 'list', options: async (v) => (v.src === 'list' ? sectionOpts(await aplinfo(nodeOf(t, v))) : []) },
    { k: 'template', label: 'Template', type: 'select', req: true, wide: true, show: (v) => v.src === 'list', options: async (v) => (v.src === 'list' ? templateOpts(await aplinfo(nodeOf(t, v)), v.section) : []) },
    {
      k: 'image', label: 'Image', req: true, wide: true, placeholder: 'docker.io/library/nginx', show: (v) => v.src === 'oci', help: 'Needs Proxmox VE 9.1 or later',
      check: (x) => (x.includes('@') ? 'Use a tag, not a digest.' : /^[\w.-]+(:\d+)?(\/[\w.-]+)*(:[\w.-]+)?$/.test(x.trim().replace(/^(docker|https?):\/\//, '')) ? undefined : 'Like docker.io/library/nginx.'),
      btn: {
        label: 'Find tags', run: async (v) => {
          const { image, tag } = splitRef(v.image);
          const l = await ask<string[]>(`/nodes/${nodeOf(t, v)}/query-oci-repo-tags?reference=${encodeURIComponent(image)}`).catch((e) => { throw noTags(e); });
          const pickd = tag || v.tag || (l.includes('latest') ? 'latest' : '');
          return { set: { image, tag: pickd }, hints: { tag: [...l].reverse() }, note: `${l.length} tag${l.length === 1 ? '' : 's'} found; pick one below` };
        },
      },
    },
    { k: 'tag', label: 'Tag', placeholder: 'latest', show: (v) => v.src === 'oci', check: (x) => (/^\w[\w.-]{0,127}$/.test(x.trim()) ? undefined : 'Letters, digits, _ . - only.') },
    { k: 'ociname', label: 'Save as', more: true, placeholder: 'named after the image', show: (v) => v.src === 'oci', check: (x) => (/[/]/.test(x) ? 'A name, without folders.' : undefined), help: '.tar is added' },
    ...fileFields('vztmpl', t),
  ],
  submit: async (v, ctx) => {
    if (v.src === 'list') return write('POST', `/nodes/${nodeOf(t, v)}/aplinfo`, { storage: t.storage, template: v.template });
    if (v.src !== 'oci') return submitFile('vztmpl', t, v, ctx);
    const { image, tag } = splitRef(v.image);
    return write('POST', `${storagePath(t, v)}/oci-registry-pull`, clean({ reference: `${image}:${v.tag.trim() || tag || 'latest'}`, filename: v.ociname.trim().replace(/\.tar$/, '') })).catch((e) => { throw oldPve(e); });
  },
});

/** Whether a storage takes this kind, from its content setting ("iso,vztmpl,backup"). */
export const takes = (content: unknown, kind: Kind) => String(content ?? '').split(',').includes(kind);

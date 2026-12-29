// Shared shapes for tile data.
import type { DotState } from '../../lib/status';
import type { Res } from '../../lib/cluster.svelte';
import type { Beside } from '../../lib/tags.svelte';
import type { Width } from './widths';
import type { Pin } from '../../lib/mypages.svelte';
export type { Width };
/** '' ok · 'o' stopped · 'u' busy · 'w' needs a look · 'b' broken */
export type Dot = DotState;
/** A hypervisor (node name) or guest (VM ID) a tile names: drawn with its status dot. */
export type ObjRef = { node?: string; vmid?: number | string; r?: Res };
/** [icon, title, what it does, why the user can't use it] */
export type Extra = [string, string, () => void, string?];
/** The small buttons of a row. `no`: why the user can't change it, '' when they can. */
export type Act = { edit?: () => void; del?: () => void; extra?: Extra[]; no?: string; /** when deleting takes another right */ noDel?: string; label?: string; /** what the pencil says, when not "Edit" */ editTitle?: string };
/** A labelled button in a page's or a tile's header, or under a note. */
export type Btn = { label: string; run: () => void; /** why the user can't use it */ no?: string; off?: boolean; look?: 'main' | 'bad' | /** with a frame, where the others have none (GuideTile) */ 'box'; title?: string };
export type BarOf = { value: number; max: number; warn?: number; bad?: number };

/**
 * One piece of a cell. Several make a line; `br` starts the next one on a new
 * line. Search, sorting and cards read the words (cellText).
 */
export type Part = {
  text?: string | number;
  /** A node or guest as a tag with its live status dot; `text` replaces the name, `id` adds the VM ID, 'adv' only with advanced details. */
  obj?: ObjRef; id?: boolean | 'adv';
  /** A picture before the words, such as an app's logo; '' shows its letters instead; several are tried in turn. */ icon?: string | string[];
  dot?: Dot | null; chip?: string; /** colours of the chip, for tags */ bg?: string; fg?: string;
  small?: string; mono?: string; bar?: BarOf;
  title?: string; tone?: 'mute' | 'warn' | 'bad' | 'ok'; strong?: boolean;
  /** Goes to a page of the app ("storage/ceph"), an outside address, or does something. */
  to?: string; href?: string; run?: () => void; no?: string;
  /** Small buttons that belong to this piece rather than to the row. */
  acts?: Act;
  adv?: boolean; br?: boolean; /** a comma after it, see joined() */ comma?: boolean;
};
export type Cell = string | number | null | undefined | false | Part | Cell[];

export type Col<R> = {
  label: string; get: (r: R) => Cell;
  /** What to sort by when the words don't sort right. */
  sort?: (r: R) => string | number;
  /** It changes all the time (CPU): the rows are put in order when it is picked, then hold still. */ once?: boolean;
  /** The search box looks at the first column, and at the ones that say so. */
  search?: boolean;
  dot?: (r: R) => Dot | null;
  /** Lines after the first start under the words, not under the dot. */ hang?: boolean;
  /** At the right edge, on one line and as narrow as its words. */ right?: boolean;
  /** What it says about the row's node or guest, so their tags leave it out. */ says?: Beside;
  mute?: boolean; mono?: boolean; hideNarrow?: boolean; /** only with "Advanced" on */ adv?: boolean;
  /** The heading is a node: shown with its dot. */ node?: string;
  /** Where it goes on a card; not set = by position, false = not on cards. */
  card?: 'head' | 'tag' | 'sub' | 'body' | false;
  /** Only on cards. */ list?: false;
  /** On the first column: the card's picture, as addresses to try in turn. Not asked for while the list shows rows. */ pic?: (r: R) => string[];
};
/**
 * Something to do with all ticked rows. `run` does one row, as its small
 * button would: the questions of all rows are asked in one (lib/batch.svelte.ts).
 * `all` gets them together and asks by itself; false means nothing was done.
 */
export type Many<R> = { label: string; look?: 'bad'; /** rows it makes sense for; the others are left out */ fits?: (r: R) => boolean; /** why the user can't, '' when they can */ no?: (r: R) => string }
  & ({ run: (r: R) => unknown; all?: undefined } | { all: (l: R[], say: (text: string) => void) => unknown; run?: undefined });
export type Filter<R> = [string, (r: R) => boolean];
export type Fact = {
  label: string; help?: string; val?: Cell; dot?: Dot | null;
  /** The default: shown when there is no value, and compared to mark changed rows. */ def?: string;
  /** A heading appears where the group changes. */ group?: string;
  acts?: Act; changed?: boolean; isDefault?: boolean; adv?: boolean;
};
export type Step = {
  /** Set when titles can repeat or change. */ key?: string; title: Cell; state: 'done' | 'now' | 'wait' | 'bad' | 'skip';
  /** When, or how long it took, on the right. */ time?: string;
  /** Its own steps: the step opens to show them, by itself while it is current or failed. */ steps?: Step[];
  /** One line under the title. */ text?: Cell; /** more lines, such as what is being moved */ lines?: Cell[];
  /** How far along the current step is, 0 to 1. */ progress?: number; buttons?: Btn[];
};
/** One line of what is done, wrong, or still to come (GuideTile, MarksTile). */
export type Mark = { k: 'ok' | 'warn' | 'bad' | 'run' | 'wait'; text: string; note?: string; right?: string };
/** Something to have ready (GuideTile). `ref`: its size has a note below. */
export type Ready = { key: string; label: string; size: string; ref?: boolean; need?: string; must?: boolean };
/** Something a person may do as well (GuideTile). */
export type Offer = { title: string; text: string; button: Btn };
export type Empty = { title: string; text?: Cell; buttons?: Btn[] };
/** What every tile can have around its content. */
export type Frame = {
  title?: Cell; /** a mark beside the title */ chip?: Cell; /** a line under the title */ sub?: Cell; /** the smallest width in pixels, or 'row' for a line of its own; not set = what its kind and its text need */ width?: Width;
  buttons?: (Btn | null | undefined | false | '')[]; /** edit and delete for what the whole tile shows */ acts?: Act;
  /** Notes under the content. */ foot?: Cell[];
  error?: string; /** only with "Advanced" on */ adv?: boolean;
  /** What it takes to make this tile again on a page of one's own: gives it a ⋯ to put it there. */ pin?: Pin;
  /** What the tile shows and the API path it reads: refused reads say so in place of the content. */ what?: string; path?: string | string[];
  /** Why the user may not see it, from need(…): with `path`, when the refusal doesn't name the right; alone, when Proxmox leaves things out without refusing. */ why?: string;
};

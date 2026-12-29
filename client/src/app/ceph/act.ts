// One action at a time on a list of Ceph's disks or services: the row that is
// busy says so, and the others wait.
import type { Extra } from '../tiles';
/** [icon, title, what it does, why the user can't] */
export const extra = (icon: string, title: string, run: () => void, busy: boolean, no = ''): Extra => [icon, title, run, busy ? 'Wait until the running action is done' : no];

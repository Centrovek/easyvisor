// Which of the access dialogs is open: someone's two-factor, or a role.
import type { Role } from './access';

export const access = $state<{ tfa: string | null; role: { old?: Role; from?: Role } | null }>({ tfa: null, role: null });
export const openTfa = (userid: string) => { access.tfa = userid; };
/** A new role (optionally starting from another), or an existing one. */
export const openRole = (old?: Role, from?: Role) => { access.role = { old, from }; };

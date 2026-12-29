// The guided way to add a storage (app/StorageWizard.svelte).
export const wizard = $state<{ open: { node?: string } | null }>({ open: null });
/** Ask what it is for and where it is, then suggest a kind. With `node`, only storage on that node. */
export const newStorage = (node?: string) => { wizard.open = { node }; };

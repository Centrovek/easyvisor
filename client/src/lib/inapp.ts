// What the Android app adds to the page (mobile/android, MainActivity). The app
// shows this same page at the node's own address, so little is different: it
// keeps the list of servers, and it saves files, which a web view can't do.
type AppMessage = { servers: true } | { save: string; text: string; type: string };
const app = (globalThis as { easyvisorApp?: { postMessage(m: string): void } }).easyvisorApp;

/** Whether this page runs in the app. */
export const inApp = !!app;
const tell = (m: AppMessage) => app?.postMessage(JSON.stringify(m));

/** Back to the app's list of servers. */
export const showServers = () => tell({ servers: true });

/** Save text as a file: a download, or in the app a question where to put it. */
export function saveText(name: string, text: string, type = 'text/plain') {
  if (app) return tell({ save: name, text, type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

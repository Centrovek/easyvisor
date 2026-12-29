<script lang="ts">
  // The firewall log of a node or a guest, newest lines first.
  import { plain } from '../lib/rights';
  import { LogTile } from './tiles';
  import { getAll } from '../lib/api';

  // `hint` says how to get something logged, for an empty log.
  let { base, hint }: { base: string; hint: string } = $props();

  const MAX = 1000;
  let log = $state.raw<{ n: number; t: string }[] | null>(null);
  let total = $state(0);
  let logErr = $state('');
  let hours = $state(24);
  let asked = 0;
  async function loadLog() {
    const me = ++asked;
    try {
      // Always with a start time: without one, Proxmox leaves out the older, rotated log files.
      const L = `${base}/log?since=${hours ? Math.floor(Date.now() / 1000) - hours * 3600 : 1}&`;
      const first = await getAll<any[]>(L + 'start=0&limit=1');
      const n = first.total ?? 0;
      const r = await getAll<any[]>(L + `start=${Math.max(0, n - MAX)}&limit=${MAX}`);
      if (me !== asked) return;
      log = (r.data ?? []).filter((l) => l.t && l.t !== 'no content').reverse(); total = n; logErr = '';
    } catch (e) { if (me === asked) logErr = plain(e); }
  }
  $effect(() => { void hours; void base; loadLog(); const t = setInterval(loadLog, 15000); return () => clearInterval(t); });
</script>

<LogTile title="Log" lines={log} error={log === null && logErr ? `Couldn't read the log: ${logErr}` : ''} ranges={[[1, 'Last hour'], [24, 'Last day'], [168, 'Last week'], [0, 'Everything']]} bind:range={hours}
  isBad={() => false} empty={{ title: 'Nothing logged', text: hint }} foot={[log !== null && logErr && `Couldn't read the log just now: ${logErr}`, total > MAX && `The newest ${MAX} of ${total} lines. Pick a shorter time to see others.`]} />

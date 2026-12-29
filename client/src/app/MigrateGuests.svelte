<script lang="ts">
  // Dashboard buttons: migrate guests chosen from any node, and follow the moves under way.
  import { lock, needSome } from '../lib/rights.svelte';
  import { nodes } from '../lib/cluster.svelte';
  import { migration, pickMigrate, showJob, stepsDone, stepsOver } from '../lib/migrate.svelte';

  let { kind }: { kind: 'hv' | 'vm' | 'ct' } = $props();
</script>

{#each migration.jobs as j (j)}
  {#if j.finished}<button class="btn g" title="Show how it went" onclick={() => showJob(j)}>✓ {stepsDone(j)} of {j.steps.length} moved to {j.target}</button>
  {:else}<button class="btn g" title="Show progress" onclick={() => showJob(j)}>Moving to {j.target}: {stepsOver(j)} of {j.steps.length} done</button>{/if}
{/each}
{#if nodes().length > 1}<button class="btn g" {...lock(needSome('VM.Migrate'))} onclick={() => pickMigrate(kind === 'hv' ? 'all' : kind)}>{kind === 'hv' ? 'Migrate guests…' : 'Migrate…'}</button>{/if}

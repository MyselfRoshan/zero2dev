<script lang="ts">
  // One service on a line, for the dashboard and the projects: its state, what it said last, what it
  // uses, and its buttons. Every row has two lines, so starting a service moves nothing.
  import { serviceUrl } from "../lib/actions";
  import { clock } from "../lib/clock.svelte";
  import { lastLine } from "../lib/dashboard";
  import { since, usageText } from "../lib/format";
  import { profileFor } from "../lib/kinds";
  import { lists, logs } from "../lib/store.svelte";
  import type { Service } from "../lib/types";
  import { serviceAbout } from "../lib/ux";
  import Icon from "./Icon.svelte";
  import KindIcon from "./KindIcon.svelte";
  import ServiceControls from "./ServiceControls.svelte";
  import StateBadge from "./StateBadge.svelte";

  let { service: s }: { service: Service } = $props();
  const url = $derived(serviceUrl(s));
  const use = $derived(usageText(s));
  const line = $derived(s.state === "stopped" ? undefined : lastLine(logs.byService[s.id]));
  /** What a stopped service is, where a running one shows its output. */
  const about = $derived(serviceAbout(s, profileFor(lists.kinds, s.kind)?.folder.use !== "hidden"));
</script>

<article class="svc" data-service={s.name}>
  <span class="sd {s.state}" aria-hidden="true"></span>
  <KindIcon kind={s.kind} size={20} />
  <div class="what">
    <div class="l1">
      <a class="nm" href="#/services/{encodeURIComponent(s.id)}">{s.name}</a>
      {#if s.port > 0}<span class="mono port">:{s.port}</span>{/if}
    </div>
    {#if s.state === "failed" && s.lastError}
      <p class="sub err" title={s.lastError}>{s.lastError}</p>
    {:else if line}
      <p class="sub last mono" class:stderr={line.stream === "stderr"} title={line.text}>{line.text}</p>
    {:else}
      <p class="sub" title={about}>{s.state === "running" ? "Running, no output yet." : about}</p>
    {/if}
  </div>
  <div class="state">
    <StateBadge state={s.state} bare />
    {#if s.state === "running" && s.startedAt}<span class="small muted num">{since(s.startedAt, clock.now)}</span>{/if}
  </div>
  <div class="use num" data-testid="card-usage" title="CPU: share of the whole machine. Memory: working set of the whole process tree">
    {#if use.mem !== "-"}<span>{use.cpu}</span><span>{use.mem}</span>{/if}
  </div>
  <div class="acts">
    <ServiceControls service={s} showRestart compact />
    <span class="slot">
      {#if url && s.state === "running"}<a class="btn sm ghost icon" href={url} target="_blank" rel="noreferrer" aria-label="Open {s.name} in the browser" title="Open in the browser"><Icon name="external" size={14} /></a>{/if}
    </span>
    <a class="btn sm ghost icon" href="#/logs?service={encodeURIComponent(s.id)}" aria-label="Logs of {s.name}" title="Logs"><Icon name="logs" size={14} /></a>
  </div>
</article>

<style>
  .svc {
    display: grid;
    grid-template-columns: 8px 20px minmax(0, 1fr) 64px 64px 158px;
    align-items: center;
    gap: 0 12px;
    min-height: 56px;
    padding: 6px 16px;
  }
  .what {
    min-width: 0;
  }
  .l1 {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }
  .nm {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
    color: var(--text);
  }
  .port {
    font-size: 12px;
    color: var(--muted);
  }
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
    line-height: 20px;
    color: var(--muted);
  }
  .sub.stderr,
  .sub.err {
    color: var(--bad);
  }
  .state {
    display: grid;
    line-height: 20px;
  }
  .state :global(.badge) {
    height: 20px;
  }
  .num {
    font-variant-numeric: tabular-nums;
  }
  .use {
    display: grid;
    font-size: 12px;
    line-height: 20px;
    color: var(--muted);
    text-align: right;
    white-space: nowrap;
  }
  .acts {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
  }
  .slot {
    display: inline-flex;
    width: 24px;
  }
  /* The box it sits in is narrow: usage goes, and the buttons get a line of their own. */
  @container rows (max-width: 620px) {
    .svc {
      grid-template-columns: 8px 20px minmax(0, 1fr) auto;
      gap: 4px 12px;
      padding: 10px 12px;
    }
    .use {
      display: none;
    }
    .state {
      justify-items: end;
    }
    .acts {
      grid-column: 3 / -1;
      justify-content: flex-start;
    }
    .acts :global(.slot:not(:has(*))) {
      display: none;
    }
  }
</style>

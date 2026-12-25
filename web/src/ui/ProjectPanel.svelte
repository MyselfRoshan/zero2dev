<script lang="ts">
  // One project: its state, one button to start or stop all of it, its addresses, and its services on a
  // rail in the order Start brings them up. The dashboard and the Projects page show the same panel;
  // `manage` adds what only the Projects page offers.
  import { untrack } from "svelte";
  import { startProject, stopProject } from "../lib/actions";
  import { projectStatus, sequenceLine, servicesLine, sitesLine, stateLabel } from "../lib/projects";
  import { siteHealth, siteServer } from "../lib/sites";
  import { clock } from "../lib/clock.svelte";
  import { app, lists } from "../lib/store.svelte";
  import { remainingText } from "../lib/tunnel";
  import type { Project, Service } from "../lib/types";
  import Icon from "./Icon.svelte";
  import ServiceRow from "./ServiceRow.svelte";

  type Props = {
    project: Project;
    /** Its services in start order (groupServices). */
    services: Service[];
    manage?: boolean;
    /** Show the services from the start. Otherwise a project at rest is one line until it is opened or started. */
    expanded?: boolean;
    onexport?: () => void;
    ondelete?: () => void;
  };
  let { project: p, services, manage = false, expanded = false, onexport, ondelete }: Props = $props();

  const st = $derived(projectStatus(p, lists.services, lists.sites));
  const own = $derived(lists.sites.filter((s) => p.siteIds.includes(s.id)));
  const server = $derived(siteServer(app.settings));
  const serverInstalled = $derived(lists.runtimes.some((r) => r.kind === server));
  const href = $derived(`#/projects/${encodeURIComponent(p.id)}`);
  const startTitle = $derived(
    `${services.length ? `Starts ${sequenceLine(p.serviceIds, lists.services)}` : "Nothing to start"}${own.length ? ", starts its sites and runs the site server" : ""}`,
  );

  // A project that starts or fails opens by itself. Nothing closes by itself: rows must not
  // disappear under the pointer when the last service stops.
  const lively = $derived(st.active > 0 || st.failed > 0);
  let open = $state(untrack(() => expanded || lively));
  $effect(() => {
    if (lively) open = true;
  });

  let busy = $state(false);
  // Also when the stop came from somewhere else (the search, a service's own row): Start waits for it.
  const stopping = $derived(services.some((s) => s.state === "stopping"));
  async function run(start: boolean) {
    busy = true;
    try {
      if (start) {
        open = true;
        await startProject(p.id);
      } else await stopProject(p.id, st.active);
    } finally {
      busy = false;
    }
  }
</script>

<article class="card proj" data-project={p.name} aria-labelledby="prj-{p.id}">
  <header>
    <button class="fold" type="button" aria-expanded={open} aria-controls="prj-{p.id}-rows" disabled={services.length === 0} onclick={() => (open = !open)} aria-label="{open ? 'Hide' : 'Show'} the services of {p.name}">
      <span class="chev" class:open><Icon name="chevronRight" size={16} /></span>
    </button>
    <div class="id">
      <h3 id="prj-{p.id}" tabindex="-1">{p.name}</h3>
      <span class="badge {st.state === 'empty' ? 'plain' : st.state}" data-state={st.state} data-testid="project-state">{#if st.state !== "empty"}<span class="dot"></span>{/if}{stateLabel(st.state)}</span>
      {#if st.failed && !open}<span class="badge failed" title="{st.failed} of its services failed"><span class="dot"></span>{st.failed} failed</span>{/if}
      <span class="muted small counts"><span data-testid="project-services-count">{servicesLine(st)}</span>{#if manage}<span data-testid="project-sites-count">{sitesLine(st)}</span>{/if}</span>
    </div>
    <div class="acts">
      {#if st.canStart}<button class="btn sm" type="button" disabled={busy || stopping} onclick={() => run(true)} aria-label="Start {p.name}" title={startTitle}><Icon name="play" size={14} /> Start{st.active > 0 && st.active < st.services ? " the rest" : ""}</button>{/if}
      {#if st.canStop}<button class="btn sm" type="button" disabled={busy} onclick={() => run(false)} aria-label="Stop {p.name}" title="Stops the project's services and switches its sites off. Other services and sites keep running"><Icon name="stop" size={14} /> Stop</button>{/if}
      {#if manage}
        <span class="rule" aria-hidden="true"></span>
        <a class="btn sm ghost" href="{href}/snapshots" aria-label="Snapshots of {p.name}" title="Take, restore or clone snapshots of this project" data-testid="project-snapshots-link"><Icon name="history" size={14} /> Snapshots</a>
        <button class="btn sm ghost" type="button" onclick={onexport} aria-label="Export {p.name}" title="Write a zero2dev.json that describes this project, to share it with its code" data-testid="project-export"><Icon name="upload" size={14} /> Export</button>
        <a class="btn sm ghost" href="{href}/edit" aria-label="Edit {p.name}"><Icon name="edit" size={14} /> Edit</a>
        <button class="btn sm ghost icon danger" type="button" onclick={ondelete} aria-label="Delete {p.name}" title="Delete"><Icon name="trash" size={14} /></button>
      {/if}
    </div>
    {#if own.length}
      <ul class="sites" aria-label="Sites of {p.name}">
        {#each own as s (s.id)}
          {@const h = siteHealth(s, lists.services, server, serverInstalled, app.hosts)}
          {@const t = lists.tunnels.find((x) => x.siteId === s.id && x.ready)}
          <li title={h.state === "live" ? h.text : `Can't be opened right now: ${h.state === "off" ? "it is stopped" : h.text}`}>
            <span class="sd {h.state === 'live' ? 'running' : 'stopped'}" aria-hidden="true"></span>
            {#if s.enabled}<a class="mono" class:down={h.state !== "live"} href={s.url} target="_blank" rel="noreferrer">{s.url.replace(/^https?:\/\//, "")}</a>{:else}<span class="mono muted">{s.url.replace(/^https?:\/\//, "")}</span>{/if}
            {#if h.state !== "live"}<span class="sr-only">{h.text}</span>{/if}
            {#if t}<a class="shared" href="#/sites" title="Shared: anyone with its public address can open it for another {remainingText(t.endsAt, clock.now)}"><Icon name="share" size={12} label="shared" /></a>{/if}
          </li>
        {/each}
      </ul>
    {/if}
  </header>
  {#if open && services.length}
    <ol class="rail" id="prj-{p.id}-rows" aria-label="Services of {p.name}, in the order they start">
      {#each services as s (s.id)}<li class:up={s.state === "running"}><ServiceRow service={s} /></li>{/each}
    </ol>
  {:else if open}
    <p class="none muted small">No services in this project. Add some with Edit.</p>
  {/if}
</article>

<style>
  .proj {
    min-width: 0;
    container: rows / inline-size;
  }
  header {
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) auto;
    align-items: center;
    gap: 0 4px;
    padding: 12px 16px 12px 8px;
  }
  .fold {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted);
    cursor: pointer;
  }
  .fold:hover:not(:disabled) {
    background: var(--fill);
  }
  .fold:disabled {
    visibility: hidden;
  }
  .chev {
    display: grid;
    transition: transform var(--motion-mid) var(--ease-in-out);
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .id {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-width: 0;
  }
  h3 {
    font-size: 16px;
    line-height: 24px;
    overflow-wrap: anywhere;
  }
  .counts {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0 12px;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
  }
  .rule {
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--line-strong);
  }
  .sites {
    grid-column: 2 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 0 16px;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;
    font-size: 12px;
    line-height: 20px;
  }
  .sites li {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .sites .mono {
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .sites a.down {
    color: var(--muted);
  }
  .shared {
    display: inline-flex;
  }
  /* The rail: state dots joined in start order. A stretch turns green once the service above it runs. */
  .rail {
    margin: 0;
    padding: 4px 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }
  .rail li {
    position: relative;
  }
  .rail li:hover {
    background: var(--surface-2);
  }
  .rail li:not(:last-child)::after {
    content: "";
    position: absolute;
    z-index: 1;
    left: 19px;
    top: calc(50% + 8px);
    height: calc(100% - 16px);
    width: 2px;
    background: var(--line-strong);
    pointer-events: none;
  }
  .rail li.up:not(:last-child)::after {
    background: var(--ok-fill);
  }
  .none {
    padding: 12px 16px;
    border-top: 1px solid var(--line);
  }
  @container rows (max-width: 620px) {
    header {
      grid-template-columns: 24px minmax(0, 1fr);
      row-gap: 8px;
    }
    .acts {
      grid-column: 2;
      justify-content: flex-start;
    }
    .fold {
      align-self: start;
    }
    .rule {
      display: none;
    }
    /* The row has its buttons on a second line; the dot stays on the first. */
    .rail li:not(:last-child)::after {
      left: 15px;
      top: 39px;
    }
  }
</style>

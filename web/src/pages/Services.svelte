<script lang="ts">
  import { deleteService, isActive, serviceUrl, startAll, stopAll } from "../lib/actions";
  import { consumeNewFlag, navigate, router } from "../lib/router.svelte";
  import { serviceRuntimeLabel } from "../lib/catalog";
  import { usageText } from "../lib/format";
  import { deleteServiceMessage, inFilter, matchesService, serviceAbout, serviceKindLabel, type ServiceFilter } from "../lib/ux";
  import { dbDataPath } from "../lib/installer";
  import { profileFor } from "../lib/kinds";
  import { app, lists } from "../lib/store.svelte";
  import type { Service } from "../lib/types";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import Icon from "../ui/Icon.svelte";
  import KindIcon from "../ui/KindIcon.svelte";
  import PageHead from "../ui/PageHead.svelte";
  import ServiceControls from "../ui/ServiceControls.svelte";
  import StateBadge from "../ui/StateBadge.svelte";

  let deleting = $state<Service | null>(null);
  let busy = $state(false);

  // Start all and Stop all: the daemon orders them (databases before the apps that need them).
  const startable = $derived(lists.services.filter((s) => !isActive(s) && s.state !== "stopping"));
  const stoppable = $derived(lists.services.filter((s) => isActive(s)));
  let bulk = $state(false);
  async function all(start: boolean) {
    bulk = true;
    try {
      if (start) await startAll();
      else await stopAll();
    } finally {
      bulk = false;
    }
  }

  // Finding one: worth its place once the list no longer fits a glance.
  let query = $state("");
  let filter = $state<ServiceFilter>("all");
  const FILTERS: { id: ServiceFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "running", label: "Running" },
    { id: "stopped", label: "Stopped" },
    { id: "failed", label: "Failed" },
  ];
  const canFind = $derived(lists.services.length > 5);
  const shown = $derived(canFind ? lists.services.filter((s) => inFilter(s, filter) && matchesService(s, query)) : lists.services);
  const projectsOf = (s: Service) => lists.projects.filter((p) => p.serviceIds.includes(s.id));

  $effect(() => {
    void router.route;
    if (consumeNewFlag()) navigate("#/services/new?back=list"); // old quick links
  });

  async function confirmDelete() {
    if (!deleting) return;
    busy = true;
    await deleteService(deleting);
    busy = false;
    deleting = null;
  }
</script>

<PageHead sub="Your apps and databases. Zero2Dev starts them, checks their port and keeps their logs.">
  {#if lists.services.length > 0}
    <button class="btn" type="button" disabled={bulk || startable.length === 0} onclick={() => all(true)} aria-label="Start all services" title="Starts every service that is not running, databases first" data-testid="start-all"><Icon name="play" size={14} /> Start all</button>
    <button class="btn" type="button" disabled={bulk || stoppable.length === 0} onclick={() => all(false)} aria-label="Stop all services" title="Stops every running service, apps first. Zero2Dev keeps running" data-testid="stop-all"><Icon name="stop" size={14} /> Stop all</button>
  {/if}
  <button class="btn" class:primary={lists.services.length > 0} onclick={() => navigate("#/services/new?back=list")} data-tour="new-service"><Icon name="plus" /> New service</button>
</PageHead>

{#if app.loaded.services && lists.services.length === 0}
  <div class="card empty">
    <h2>No services yet</h2>
    <p>Add each app you run during development: choose what it is (Node.js, PHP, Go...), point at its folder, and Zero2Dev runs it for you.</p>
    <button class="btn primary" onclick={() => navigate("#/services/new?back=list")} data-tour="new-service"><Icon name="plus" /> Add your first service</button>
  </div>
{:else}
  {#if canFind}
    <div class="tools">
      <label class="find">
        <Icon name="search" size={14} />
        <input type="search" placeholder="Find by name, type, port or folder" aria-label="Find a service" bind:value={query} data-testid="svc-find" />
      </label>
      <div class="seg" role="radiogroup" aria-label="Show">
        {#each FILTERS as f (f.id)}
          <label><input type="radio" name="svc-filter" value={f.id} bind:group={filter} />{f.label} <span class="n">{lists.services.filter((s) => inFilter(s, f.id)).length}</span></label>
        {/each}
      </div>
    </div>
  {/if}
  <div class="card t-wrap">
    <table class="t foldable">
      <thead>
        <tr><th>Service</th><th>Status</th><th class="usage-col">CPU</th><th class="usage-col">Memory</th><th>Port</th><th class="prj">Project</th><th><span class="sr-only">Actions</span></th></tr>
      </thead>
      <tbody>
        {#each shown as s (s.id)}
          {@const url = serviceUrl(s)}
          {@const use = usageText(s)}
          {@const version = serviceRuntimeLabel(s.runtimeId, lists.runtimes)}
          {@const ownFolder = !!s.cwd && profileFor(lists.kinds, s.kind)?.folder.use !== "hidden"}
          <tr data-service={s.name}>
            <td>
              <div class="id">
                <KindIcon kind={s.kind} size={20} />
                <div class="tx">
                  <div class="l1"><a class="cell-title" href="#/services/{encodeURIComponent(s.id)}">{s.name}</a>{#if s.port > 0}<span class="mono port">:{s.port}</span>{/if}{#if s.autostart}<span class="badge plain" title="Starts with Zero2Dev">autostart</span>{/if}</div>
                  {#if s.state === "failed" && s.lastError}
                    <div class="err">{s.lastError}</div>
                  {:else}
                    <div class="sub">{#if version}<span data-testid="svc-runtime">{version}</span>{:else if ownFolder}{serviceKindLabel(s.kind)}{:else}{serviceAbout(s, false)}{/if}{#if ownFolder}{" in "}<span class="mono" title={s.cwd}>{s.cwd}</span>{/if}</div>
                  {/if}
                </div>
              </div>
            </td>
            <td class="state"><StateBadge state={s.state} /></td>
            <td class="usage usage-col fold" data-testid="svc-cpu" title="CPU: share of the whole machine, over the service's whole process tree">{use.cpu}</td>
            <td class="usage usage-col fold" data-testid="svc-mem" title="Memory: working set of the service's whole process tree">{use.mem}</td>
            <td class="mono fold">{#if url && s.state === "running"}<a href={url} target="_blank" rel="noreferrer" title="Open in the browser">{s.port}</a>{:else if s.port > 0}{s.port}{:else}<span class="muted">-</span>{/if}</td>
            <td class="prj fold">{#each projectsOf(s) as p, i (p.id)}{i ? ", " : ""}<a class="quiet" href="#/projects?show={encodeURIComponent(p.id)}">{p.name}</a>{:else}<span class="muted">-</span>{/each}</td>
            <td class="actions">
              <span class="acts">
                <ServiceControls service={s} showRestart compact />
                <button class="btn sm ghost icon" disabled={isActive(s)} onclick={() => navigate(`#/services/${encodeURIComponent(s.id)}/edit?back=list`)} aria-label="Edit {s.name}" title={isActive(s) ? "Stop the service to edit it" : "Edit"}><Icon name="edit" size={14} /></button>
                <button class="btn sm ghost icon danger" onclick={() => (deleting = s)} aria-label="Delete {s.name}" title="Delete"><Icon name="trash" size={14} /></button>
              </span>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if app.loaded.services && shown.length === 0}
      <p class="none muted">No service matches. <button class="linkish" type="button" onclick={() => { query = ""; filter = "all"; }}>Show all</button></p>
    {/if}
  </div>
{/if}

{#if deleting}
  <ConfirmDialog
    title="Delete {deleting.name}?"
    message={deleteServiceMessage(deleting, isActive(deleting), dbDataPath(app.status?.homeDir ?? "<data folder>", deleting.kind, deleting.id))}
    confirmLabel="Delete service"
    {busy}
    onconfirm={confirmDelete}
    oncancel={() => (deleting = null)}
  />
{/if}

<style>
  .t {
    --stack-indent: 32px;
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    margin-bottom: 12px;
  }
  .find {
    position: relative;
    flex: 0 1 320px;
    color: var(--muted);
  }
  .find > :global(svg) {
    position: absolute;
    top: 9px;
    left: 11px;
    pointer-events: none;
  }
  .find input {
    padding-left: 32px;
  }
  .n {
    color: var(--muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .id {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .tx {
    min-width: 0;
  }
  .l1 {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
  }
  .l1 .badge {
    height: 20px;
    line-height: 18px;
  }
  .sub {
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
    overflow-wrap: anywhere;
  }
  .sub .mono {
    font-size: 12px;
  }
  .port {
    display: none;
    color: var(--muted);
    font-size: 12px;
  }
  .quiet {
    color: var(--text);
  }
  .acts {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .none {
    padding: 24px 16px;
    border-top: 1px solid var(--line);
    text-align: center;
  }
  @container t-wrap (max-width: 860px) {
    .prj {
      display: none;
    }
  }
  @container t-wrap (max-width: 680px) {
    .port {
      display: inline;
    }
  }
</style>

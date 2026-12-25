<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { api, ApiError } from "../lib/api";
  import { ago, fmtDateTime } from "../lib/format";
  import {
    app,
    attempt,
    catalogInfo,
    initCatalogStatus,
    installJobs,
    installRuntime,
    jobs,
    lists,
    loadRuntimes,
    loadStatus,
    refreshCatalog,
    toast,
  } from "../lib/store.svelte";
  import { CARD_KINDS, filterKinds, kindLabel, RUNTIME_GROUPS, searchKinds, sourceErrors, updatesAvailable, type RuntimeFilter } from "../lib/catalog";
  import { hashParam, router } from "../lib/router.svelte";
  import { adoptHref } from "../lib/migrate";
  import RuntimeKindCard from "./RuntimeKindCard.svelte";
  import { RUNTIME_KINDS, type CatalogEntry, type DetectedRuntime, type Runtime, type RuntimeKind } from "../lib/types";
  import { hasErrors, validateRegister, type RegisterField } from "../lib/validate";
  import Icon from "../ui/Icon.svelte";
  import KindIcon from "../ui/KindIcon.svelte";
  import Modal from "../ui/Modal.svelte";
  import ImportDialog from "./ImportDialog.svelte";
  import PageHead from "../ui/PageHead.svelte";

  let importing = $state<CatalogEntry | null>(null);
  let detected = $state<DetectedRuntime[] | null>(null);
  let detecting = $state(false);
  let registering = $state(false);

  onMount(() => {
    void initCatalogStatus();
  });
  const sourceProblems = $derived(sourceErrors(catalogInfo.status?.sources ?? []));
  // A card per kind, plus one for runtimes of an unknown kind if any were registered.
  const hasOther = $derived(lists.runtimes.some((r) => !(CARD_KINDS as string[]).includes(r.kind)));

  // Filters: everything, what is installed, or one group.
  const FILTER_IDS: string[] = ["all", "installed", ...RUNTIME_GROUPS.map((g) => g.id)];
  const asked = hashParam("filter");
  let filter = $state<RuntimeFilter>(FILTER_IDS.includes(asked) ? (asked as RuntimeFilter) : "all");
  let query = $state(hashParam("find"));
  /** The runtime a link asked for by name (?find=Caddy): its row opens by itself. */
  let wanted = $state(hashParam("find"));
  // ?filter=installed (the dashboard) and ?find=Caddy (Install Caddy, the search), also while the page is open.
  $effect(() => {
    void router.route;
    const f = hashParam("filter");
    const q = hashParam("find");
    if (FILTER_IDS.includes(f)) filter = f as RuntimeFilter;
    if (q) {
      filter = "all";
      query = q;
      wanted = q;
    }
  });
  const shown = $derived(new Set<string>(searchKinds(filterKinds(filter, lists.runtimes), query)));
  const installedKinds = $derived(filterKinds("installed", lists.runtimes).length);
  const FILTERS = $derived<{ id: RuntimeFilter; label: string; n?: number }[]>([
    { id: "all", label: "All" },
    { id: "installed", label: "Installed", n: installedKinds },
    ...RUNTIME_GROUPS.map((g) => ({ id: g.id, label: g.title })),
  ]);

  // What you have comes first, then the rest by group; a chosen group stays together. A runtime installed here
  // keeps its place until the page is opened again or filtered: nothing moves away under the pointer.
  let mine = $state<Set<string>>(new Set());
  $effect(() => {
    void [app.loaded.runtimes, filter, query, router.route];
    mine = new Set(untrack(() => lists.runtimes.map((r) => r.kind)));
  });
  const have = (k: string) => lists.runtimes.some((r) => r.kind === k);
  const one = $derived(RUNTIME_GROUPS.find((g) => g.id === filter));
  const top = $derived(one ? [] : CARD_KINDS.filter((k) => shown.has(k) && have(k) && (mine.has(k) || filter === "installed")));
  const groups = $derived(
    (one ? [one] : filter === "installed" ? [] : RUNTIME_GROUPS)
      .map((g) => ({ ...g, kinds: g.kinds.filter((k) => shown.has(k) && !top.includes(k)) }))
      .filter((g) => g.kinds.length > 0),
  );
  const showOther = $derived(hasOther && !query.trim() && !one);
  const nothing = $derived(!top.length && !groups.length && !showOther);

  // Every update that can be checked starts with one press; one without a checksum asks first, in its row.
  const updates = $derived(updatesAvailable(lists.catalog, lists.runtimes));
  const ready = $derived(updates.filter((u) => !u.unverified && jobs[installJobs[u.id]]?.state !== "running"));
  async function updateAll() {
    await Promise.all(ready.map((u) => installRuntime(u)));
  }

  async function registerAll() {
    for (const d of detected ?? []) if (!known.has(d.binary.toLowerCase())) await registerDetected(d);
  }
  const unregistered = $derived((detected ?? []).filter((d) => !known.has(d.binary.toLowerCase())).length);

  async function detect() {
    detecting = true;
    const r = await attempt(() => api.detectRuntimes());
    detecting = false;
    if (r) detected = r;
  }
  const known = $derived(new Set(lists.runtimes.map((r) => r.binary.toLowerCase())));
  const detectedLabel = (d: DetectedRuntime) => (d.name === "nginx" ? "nginx" : kindLabel(d.kind));
  // The registered runtime a detected program became (Adopt links to Import with it preselected).
  const registeredAt = (d: DetectedRuntime) =>
    lists.runtimes.find((r) => r.source === "registered" && r.binary.toLowerCase() === d.binary.toLowerCase());
  async function registerDetected(d: DetectedRuntime) {
    const kind = (RUNTIME_KINDS as string[]).includes(d.kind) ? (d.kind as RuntimeKind) : "other";
    const r = await attempt(() => api.registerRuntime({ kind, binary: d.binary, version: d.version || undefined }), `${kind} ${d.version} registered.`);
    if (r) {
      await loadRuntimes();
      void loadStatus();
    }
  }

  // register form
  let rKind = $state<RuntimeKind>("node");
  let rBinary = $state("");
  let rVersion = $state("");
  let rErr = $state<Partial<Record<RegisterField, string>>>({});
  let rForm = $state("");
  let rBusy = $state(false);
  async function submitRegister(e: SubmitEvent) {
    e.preventDefault();
    rForm = "";
    rErr = validateRegister({ kind: rKind, binary: rBinary });
    if (hasErrors(rErr)) return;
    rBusy = true;
    try {
      const r = await api.registerRuntime({ kind: rKind, binary: rBinary.trim(), version: rVersion.trim() || undefined });
      toast("success", `${r.name} registered.`);
      await loadRuntimes();
      void loadStatus();
      registering = false;
      rBinary = "";
      rVersion = "";
    } catch (err) {
      rForm = err instanceof ApiError ? err.message : String(err);
    } finally {
      rBusy = false;
    }
  }
</script>

<div class="bar"><div class="toolbar">
  <label class="find">
    <Icon name="search" size={14} />
    <input type="search" placeholder="Find a runtime or a tool" aria-label="Find a runtime or a tool" bind:value={query} data-testid="rt-find" />
  </label>
  <!-- narrow windows: the same filters as a list, so they do not push the runtimes down -->
  <select class="show" aria-label="Show" bind:value={filter}>
    {#each FILTERS as f (f.id)}<option value={f.id}>{f.label}{f.n !== undefined ? ` (${f.n})` : ""}</option>{/each}
  </select>
  <div class="tools">
    <button class="btn" type="button" onclick={() => refreshCatalog()} disabled={catalogInfo.refreshing} aria-busy={catalogInfo.refreshing}>
      {#if catalogInfo.refreshing}<span class="spin" aria-hidden="true"></span> Checking...{:else}<Icon name="restart" size={14} /> Check for new versions{/if}
    </button>
    <button class="btn" type="button" onclick={detect} disabled={detecting}><Icon name="search" size={14} /> {detecting ? "Detecting" : "Detect on this PC"}</button>
    <button class="btn" type="button" onclick={() => (registering = true)}><Icon name="plus" size={14} /> Register by path</button>
  </div>
  <div class="filters" role="group" aria-label="Show">
    {#each FILTERS as f (f.id)}
      <button type="button" class="chip" class:on={filter === f.id} aria-pressed={filter === f.id} onclick={() => (filter = f.id)}>
        {f.label}{#if f.n !== undefined}<span class="n">{f.n}</span>{/if}
      </button>
    {/each}
  </div>
</div></div>

{#if sourceProblems.length}
  <div class="notice warn src" role="status">
    <Icon name="alert" />
    <div class="grow">
      {#if sourceProblems.length === 1}
        <span>{sourceProblems[0]}, so the versions known before are shown.</span>
      {:else}
        <span>{sourceProblems.length} version lists could not be checked, so they show the versions known before.</span>
        <details>
          <summary>Which ones</summary>
          <ul class="src-errors">{#each sourceProblems as line, i (i)}<li>{line}</li>{/each}</ul>
        </details>
      {/if}
      <span>On a company network, set a download proxy in <a href="#/settings">Settings</a>.</span>
    </div>
  </div>
{/if}

{#if detected}
  <section class="card detect" aria-labelledby="det-h">
    <div class="panel-head">
      <h2 id="det-h">Found on this PC</h2>
      <span class="muted small">{detected.length ? `${detected.length} program${detected.length === 1 ? "" : "s"} on PATH` : ""}</span>
      <span class="spacer"></span>
      {#if unregistered > 1}<button class="btn sm" onclick={registerAll}><Icon name="plus" size={14} /> Register all {unregistered}</button>{/if}
      <button class="btn sm ghost icon" onclick={() => (detected = null)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
    </div>
    {#if detected.length === 0}
      <p class="card-pad muted">No known programs were found on PATH. If one lives elsewhere, use <b>Register by path</b>.</p>
    {:else}
      <div class="t-wrap">
        <table class="t">
          <tbody>
            {#each detected as d (d.binary)}
              <tr>
                <td><span class="kind-cell"><KindIcon kind={d.name === "nginx" ? "nginx" : d.kind} size={16} /> {detectedLabel(d)}</span></td>
                <td class="mono">{d.version}</td>
                <td class="path">{d.binary}</td>
                <td class="actions">
                  {#if known.has(d.binary.toLowerCase())}
                    {@const reg = registeredAt(d)}
                    <span class="badge running"><span class="dot"></span>Registered</span>
                    {#if reg}<a class="btn sm adopt" href={adoptHref(reg.id)} data-testid="adopt-runtime" aria-label="Adopt {detectedLabel(d)} {d.version} into Zero2Dev">Adopt into Zero2Dev</a>{/if}
                  {:else}
                    <button class="btn sm" onclick={() => registerDetected(d)} aria-label="Register {detectedLabel(d)} {d.version}"><Icon name="plus" size={14} /> Register</button>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="card-pad small muted foot">Registering only remembers the path; nothing is copied or changed. <b>Adopt</b> copies a registered program into Zero2Dev's folder, and <a href="#/migrate" data-testid="bring-in-hint">Import from this PC</a> does the same for your editors' settings and package caches.</p>
    {/if}
  </section>
{/if}

{#snippet checked()}
  <span class="checked muted small" title={catalogInfo.status?.checkedAt ? fmtDateTime(catalogInfo.status.checkedAt) : undefined}>
    {catalogInfo.refreshing ? "Checking the publishers..." : catalogInfo.status?.checkedAt ? `Version lists checked ${ago(catalogInfo.status.checkedAt)}` : "Version lists not checked yet"}
  </span>
{/snippet}

<section aria-label="Runtimes" class="lists">
  {#if top.length || showOther}
    <section class="group" aria-labelledby="g-installed" data-group="installed">
      <div class="group-head">
        <h2 id="g-installed">Installed</h2>
        <span class="muted small">{updates.length ? `${updates.length} ${updates.length === 1 ? "update" : "updates"} available.` : "What your services and tools run on."}</span>
        {@render checked()}
        {#if ready.length > 1}<button class="btn sm" type="button" onclick={updateAll} title="Installs the new versions beside the ones you have" data-testid="update-all"><Icon name="update" size={14} /> Update all {ready.length}</button>{/if}
      </div>
      <div class="rows card">
        {#each top as k (k)}<RuntimeKindCard kind={k} wanted={wanted.toLowerCase() === kindLabel(k).toLowerCase()} onimport={(e) => (importing = e)} />{/each}
        {#if showOther}<RuntimeKindCard kind="other" onimport={(e) => (importing = e)} />{/if}
      </div>
    </section>
  {/if}
  {#each groups as g, i (g.id)}
    <section class="group" aria-labelledby="g-{g.id}" data-group={g.id}>
      <div class="group-head">
        <h2 id="g-{g.id}">{g.title}</h2>
        <span class="muted small">
          {g.text}
          {#if g.id === "servers"}<a href="#/sites?server">Choose which one on the Sites page.</a>{/if}
        </span>
        {#if i === 0 && !top.length}{@render checked()}{/if}
      </div>
      <div class="rows card">
        {#each g.kinds as k (k)}<RuntimeKindCard kind={k} wanted={wanted.toLowerCase() === kindLabel(k).toLowerCase()} onimport={(e) => (importing = e)} />{/each}
      </div>
    </section>
  {/each}
  {#if !nothing && query.trim()}
    <!-- a link such as Install Caddy leads here with the field filled in: say why the list is short -->
    <p class="muted small">Only what matches "{query.trim()}" is shown. <button class="linkish small" type="button" onclick={() => { query = ""; filter = "all"; }}>Show everything</button></p>
  {/if}
  {#if nothing && query.trim()}
    <div class="card empty">
      <h2>Nothing matches "{query.trim()}"</h2>
      <p>Zero2Dev can also run a program it does not download: use <b>Register by path</b>, or create a service of type Custom command.</p>
      <button class="btn" type="button" onclick={() => { query = ""; filter = "all"; }}>Show everything</button>
    </div>
  {:else if nothing}
    <div class="card empty">
      <h2>Nothing installed yet</h2>
      <p class="muted">Press Install on a runtime under <button class="linkish" type="button" onclick={() => (filter = "all")}>All</button>, or use <b>Detect on this PC</b> to add what you already have.</p>
    </div>
  {/if}
</section>

{#if importing}
  <ImportDialog entry={importing} onclose={() => (importing = null)} />
{/if}

{#if registering}
  <Modal title="Register a runtime by path" onclose={() => (registering = false)}>
    <form id="reg-form" class="dlg-body stack" onsubmit={submitRegister} novalidate>
      {#if rForm}<div class="notice bad" role="alert"><Icon name="alert" /><span>{rForm}</span></div>{/if}
      <div class="field"><label>
        <span class="label">Kind</span>
        <select bind:value={rKind}>
          {#each RUNTIME_GROUPS as g (g.id)}
            <optgroup label={g.title}>{#each g.kinds as k (k)}<option value={k}>{kindLabel(k)}</option>{/each}</optgroup>
          {/each}
          <optgroup label="Other"><option value="other">Other program</option></optgroup>
        </select></label>
      </div>
      <div class="field"><label>
        <span class="label">Path to the program</span>
        <input type="text" class="mono" bind:value={rBinary} aria-invalid={!!rErr.binary} placeholder="C:\php\php.exe" spellcheck="false" /></label>
        {#if rErr.binary}<span class="err">{rErr.binary}</span>{:else}<span class="hint">Absolute path to the executable file. Zero2Dev only stores it; nothing is copied.</span>{/if}
      </div>
      <div class="field"><label>
        <span class="label">Version (optional)</span>
        <input type="text" class="mono" bind:value={rVersion} placeholder="Read from --version when empty" /></label>
      </div>
    </form>
    {#snippet footer()}
      <button class="btn" type="button" onclick={() => (registering = false)}>Cancel</button>
      <button class="btn primary" type="submit" form="reg-form" disabled={rBusy}>Register runtime</button>
    {/snippet}
  </Modal>
{/if}

<style>
  .bar {
    container: rt-bar / inline-size;
    margin-bottom: 16px;
  }
  .toolbar {
    display: grid;
    grid-template-columns: minmax(0, 320px) minmax(0, 1fr);
    align-items: center;
    gap: 12px 16px;
  }
  .show {
    display: none;
  }
  .find {
    position: relative;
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
  .tools {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  .filters {
    display: flex;
    grid-column: 1 / -1;
    flex-wrap: wrap;
    gap: 8px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 14px;
    cursor: pointer;
  }
  .chip:hover {
    border-color: var(--accent);
    color: var(--accent-text);
  }
  /* Chosen like the selected menu item: a filter is not the page's main action. */
  .chip.on {
    background: var(--accent-soft);
    border-color: var(--accent-border);
    color: var(--accent-text);
  }
  .chip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .chip .n {
    font-size: 12px;
    padding: 0 6px;
    border-radius: 100px;
    background: var(--sunken);
    color: var(--muted);
  }
  .chip.on .n {
    color: inherit;
  }
  .detect {
    margin-bottom: 16px;
  }
  .detect .panel-head {
    gap: 12px;
  }
  .detect .foot {
    padding-top: 8px;
  }
  .detect .adopt {
    margin-left: 8px;
  }
  .src {
    margin-bottom: 16px;
  }
  .src summary {
    cursor: pointer;
  }
  .src-errors {
    margin: 4px 0;
    padding-left: 18px;
    font-size: 12px;
  }
  .group {
    margin-bottom: 24px;
  }
  .group-head {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 12px;
    margin-bottom: 8px;
  }
  .group-head h2 {
    font-size: 16px;
  }
  .checked {
    margin-left: auto;
  }
  .rows {
    container: rt-rows / inline-size;
    overflow: hidden;
  }
  @container rt-bar (max-width: 980px) {
    .toolbar {
      grid-template-columns: minmax(0, 1fr) minmax(120px, auto);
      gap: 8px;
    }
    .show {
      display: block;
    }
    .filters {
      display: none;
    }
    .tools {
      grid-column: 1 / -1;
      justify-content: flex-start;
    }
  }
  @container rt-bar (max-width: 480px) {
    .toolbar {
      grid-template-columns: minmax(0, 1fr) 120px;
    }
  }
  @media (max-width: 560px) {
    .checked {
      margin-left: 0;
    }
    .group-head .btn {
      margin-left: auto;
    }
  }
</style>

<script lang="ts">
  // The part of a runtime's row that folds out: the versions you have with what can be done to each, then a list to
  // install another one from, by download or from a file. The row (pages/RuntimeKindCard.svelte) does the work.
  import {
    canMakeDefault,
    CHECK_TEXT,
    availability,
    defaultSelection,
    isEntryInstalled,
    isLaunchable,
    isServiceKind,
    KIND_NOTE,
    kindLabel,
    noDownloadText,
    optionGroups,
    optionLabel,
    runtimesOfKind,
    runtimeTitle,
    supportedForKind,
    updateFor,
  } from "../lib/catalog";
  import { fmtDateTime } from "../lib/format";
  import { app, lists } from "../lib/store.svelte";
  import type { CatalogEntry, Runtime, RuntimeKind } from "../lib/types";
  import { usedBy } from "../lib/updates";
  import Icon from "./Icon.svelte";

  type Props = {
    kind: RuntimeKind;
    id: string;
    /** An install of this version is on its way. */
    busy: (e: CatalogEntry) => boolean;
    oninstall: (e: CatalogEntry) => void;
    onimport: (e: CatalogEntry) => void;
    onopen: (r: Runtime) => void;
    ondefault: (r: Runtime) => void;
    onremove: (r: Runtime) => void;
  };
  let { kind, id, busy, oninstall, onimport, onopen, ondefault, onremove }: Props = $props();

  const label = $derived(kindLabel(kind));
  const installed = $derived(runtimesOfKind(lists.runtimes, kind));
  const entries = $derived(supportedForKind(lists.catalog, kind));
  const avail = $derived(availability(lists.catalog, kind));
  const groups = $derived(optionGroups(entries, kind));
  const selectId = $derived(`pick-${kind}`);

  let selectedId = $state("");
  // Until the user picks something, follow the version to start with, then the newest that is not installed yet.
  let touched = $state(false);
  $effect(() => {
    const next = defaultSelection(entries, lists.runtimes, touched ? selectedId : undefined);
    if (next !== selectedId) selectedId = next;
  });
  const selected = $derived(entries.find((e) => e.id === selectedId));
  const have = $derived(!!selected && isEntryInstalled(selected, lists.runtimes));
  const going = $derived(!!selected && busy(selected));

  function install(e: CatalogEntry) {
    if (busy(e)) return;
    // The list stays on what was asked for, so the button beside it shows how that goes.
    selectedId = e.id;
    touched = true;
    oninstall(e);
  }
</script>

<div class="body" {id}>
  {#if installed.length}
    <div class="have">
    <ul class="list" aria-label="Installed {label} versions">
      {#each installed as r (r.id)}
        {@const up = updateFor(r, lists.catalog, lists.runtimes)}
        <li data-runtime={r.id} data-version={r.version}>
          <span class="mono ver">{r.version || "unknown"}</span>
          <span class="info">
            {#if r.default}<span class="badge accent" data-testid="default-badge">Default</span>{/if}
            {#if r.source === "registered"}<span class="muted small">registered by path <span class="path">{r.binary}</span></span>{/if}
            {#if isServiceKind(kind)}<span class="muted small" title={r.installedAt ? `Added ${fmtDateTime(r.installedAt)}` : undefined}>{usedBy(r, lists.services)}</span>{/if}
          </span>
          <span class="acts">
            {#if up}<button class="btn sm" type="button" aria-disabled={busy(up) || undefined} onclick={() => install(up)} aria-label="Update {label} {r.version} to {up.version}">{#if busy(up)}<span class="spin" aria-hidden="true"></span> Installing{:else}<Icon name="update" size={14} /> Update to {up.version}{/if}</button>{/if}
            {#if isLaunchable(kind)}<button class="btn sm" type="button" onclick={() => onopen(r)} aria-label="Open {runtimeTitle(r)}"><Icon name="external" size={14} /> Open</button>{/if}
            {#if canMakeDefault(r, lists.runtimes)}<button class="btn sm" type="button" onclick={() => ondefault(r)} aria-label="Make {runtimeTitle(r)} the default">Make default</button>{/if}
            <button class="btn sm ghost danger" type="button" onclick={() => onremove(r)} aria-label="{r.source === 'installed' ? 'Remove' : 'Forget'} {runtimeTitle(r)}" title={r.source === "installed" ? "Delete this version's folder" : "Forget this program (it stays on disk)"}><Icon name="trash" size={14} /> {r.source === "installed" ? "Remove" : "Forget"}</button>
          </span>
        </li>
      {/each}
    </ul>
    {#if installed.length > 1 && isServiceKind(kind)}<p class="hint">Services use the default unless they pick a version.</p>{/if}
    </div>
  {/if}

  {#if kind !== "other"}
    {#if avail === "check"}
      <p class="muted small">{CHECK_TEXT}</p>
    {:else if avail === "unsupported"}
      <p class="muted small">{noDownloadText(app.status?.os ?? "this", app.status?.arch ?? "PC")}</p>
    {:else}
      <div class="add">
        <label for={selectId}>{installed.length ? "Install another version" : "Install a version"}</label>
        <div class="pick">
          <select id={selectId} bind:value={selectedId} onchange={() => (touched = true)}>
            {#each groups as g (g.label || "all")}
              {#if g.label}
                <optgroup label={g.label}>
                  {#each g.entries as e (e.id)}<option value={e.id}>{optionLabel(e, lists.runtimes)}</option>{/each}
                </optgroup>
              {:else}
                {#each g.entries as e (e.id)}<option value={e.id}>{optionLabel(e, lists.runtimes)}</option>{/each}
              {/if}
            {/each}
          </select>
          {#if have}
            <button class="btn" type="button" disabled>Installed</button>
          {:else if selected}
            <button class="btn" type="button" aria-disabled={going || undefined} onclick={() => install(selected)} data-tour="rt-install">{#if going}<span class="spin" aria-hidden="true"></span> Installing{:else}<Icon name="download" size={14} /> Install{/if}</button>
            <button class="btn" type="button" onclick={() => onimport(selected)} aria-label="Import file for {label} {selected.version}" title="For a file you downloaded yourself, when your network blocks the download"><Icon name="folder" size={14} /> Import file</button>
          {/if}
        </div>
        {#if selected && !have}
          <p class="hint">
            {#if selected.unverified}The publisher lists no checksum for this download, so it cannot be verified. You will be asked to confirm.
            {:else if selected.checksum?.type === "md5"}<span data-testid="md5-hint">Checked against the MD5 the publisher lists. That catches damaged or swapped downloads, but it is weaker than SHA-256.</span>
            {:else}Downloaded from the publisher and checked against its checksum.{/if}
          </p>
        {/if}
      </div>
    {/if}
  {/if}
  {#if KIND_NOTE[kind]}<p class="hint" data-testid="note-{kind}">{KIND_NOTE[kind]}</p>{/if}
</div>

<style>
  .body {
    display: grid;
    gap: 16px;
    padding: 16px 16px 16px 56px;
    border-top: 1px solid var(--line);
    background: var(--surface-2);
  }
  .have {
    display: grid;
    gap: 4px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
  }
  .list li {
    display: grid;
    grid-template-columns: minmax(80px, max-content) minmax(0, 1fr) auto;
    align-items: center;
    gap: 4px 16px;
    min-height: 40px;
    padding: 6px 8px 6px 12px;
    border-top: 1px solid var(--line);
  }
  .list li:first-child {
    border-top: 0;
  }
  .ver {
    font-weight: 600;
  }
  .info,
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-width: 0;
  }
  .add {
    display: grid;
    gap: 4px;
  }
  .add label {
    font-weight: 600;
  }
  .pick {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .pick select {
    flex: 0 1 320px;
    min-width: 0;
  }
  .hint {
    margin: 0;
  }
  .btn[aria-disabled="true"] {
    border-color: var(--line-strong);
    background: var(--sunken);
    color: var(--muted);
    box-shadow: none;
    cursor: progress;
  }
  /* Removing is the least used of them: red only when pointed at, or every row shouts for it. */
  .ghost.danger:not(:hover, :focus-visible) {
    color: var(--muted);
  }
  @container rt-rows (max-width: 640px) {
    .body {
      padding-left: 16px;
    }
    .list li {
      grid-template-columns: minmax(0, 1fr);
    }
    .pick select {
      flex: 1 1 100%;
    }
  }
</style>

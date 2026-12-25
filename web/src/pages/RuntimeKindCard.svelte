<script lang="ts">
  // One runtime on the Runtimes page. Its row offers what you most likely want, ready to press: Install, Update or
  // Open, with the progress in the same place. After an update it says what is left to do. Other versions, the
  // default, removing and importing a file are in the part that folds out (ui/RuntimeVersions.svelte).
  import { tick, untrack } from "svelte";
  import { restartService } from "../lib/actions";
  import { api, ApiError } from "../lib/api";
  import {
    availability,
    isEntryInstalled,
    isLaunchable,
    KIND_SUMMARY,
    kindLabel,
    runtimesOfKind,
    runtimeTitle,
    supportedForKind,
    UNVERIFIED_MESSAGE,
  } from "../lib/catalog";
  import { siteServer } from "../lib/sites";
  import { defaultFollowers } from "../lib/snapshots";
  import {
    app,
    attempt,
    catalogInfo,
    installJobs,
    jobs,
    keepVersion,
    lists,
    loadRuntimes,
    loadStatus,
    makeDefaultRuntime,
    refreshCatalog,
    toast,
    tryInstall,
    updateNotes,
  } from "../lib/store.svelte";
  import type { CatalogEntry, Runtime, RuntimeKind } from "../lib/types";
  import { keepKey, nextStep, removeWarning, rowOffer, stepText, type UpdateStep } from "../lib/updates";
  import BringInNote from "../ui/BringInNote.svelte";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import Icon from "../ui/Icon.svelte";
  import InstallFailure from "../ui/InstallFailure.svelte";
  import KindIcon from "../ui/KindIcon.svelte";
  import MakeDefaultDialog from "../ui/MakeDefaultDialog.svelte";
  import RuntimeVersions from "../ui/RuntimeVersions.svelte";

  type Props = {
    kind: RuntimeKind;
    onimport: (entry: CatalogEntry) => void;
    /** A link came here for this one ("Manage Node.js"): what is installed starts folded out. */
    wanted?: boolean;
  };
  let { kind, onimport, wanted = false }: Props = $props();

  const label = $derived(kindLabel(kind));
  const installed = $derived(runtimesOfKind(lists.runtimes, kind));
  const entries = $derived(supportedForKind(lists.catalog, kind));
  const avail = $derived(availability(lists.catalog, kind));
  const offer = $derived(rowOffer(kind, lists.catalog, lists.runtimes));
  const step = $derived(nextStep(kind, lists, updateNotes));
  const serves = $derived((kind === "caddy" || kind === "nginx") && siteServer(app.settings) === kind);

  let open = $state(false);
  // Only what is there when the link is followed: a runtime installed after that stays as it was.
  $effect(() => {
    if (wanted && app.loaded.runtimes) untrack(() => (open ||= installed.length > 0));
  });
  const bodyId = $derived(`rt-body-${kind}`);
  const more = $derived(
    installed.length
      ? { text: "Manage", name: `Manage ${label}` }
      : entries.length > 1
        ? { text: "Other versions", name: `Other versions of ${label}` }
        : { text: "Details", name: `Details of ${label}` },
  );

  // ---- installing ----
  const jobOf = (e: CatalogEntry) => (installJobs[e.id] ? jobs[installJobs[e.id]] : undefined);
  let asked = $state(""); // the request is on its way to the program
  const busy = (e: CatalogEntry) => asked === e.id || jobOf(e)?.state === "running";
  /** What is being installed now (an update of another line may wait behind it). */
  const current = $derived(entries.find(busy));
  const job = $derived(current && jobOf(current));
  const percent = $derived(Math.round(job?.percent ?? 0));
  const failed = $derived(entries.filter((e) => jobOf(e)?.state === "failed" && !isEntryInstalled(e, lists.runtimes)));
  const next = $derived(current ?? offer.install ?? offer.update);

  let unverified = $state<CatalogEntry | null>(null);
  function begin(e: CatalogEntry) {
    if (busy(e)) return;
    if (e.unverified) unverified = e;
    else void run(e, false);
  }
  async function run(e: CatalogEntry, accept: boolean) {
    unverified = null;
    asked = e.id;
    const err = await tryInstall(e, { acceptUnverified: accept });
    asked = "";
    if (!err) return;
    if (err.code === "unverified" && !accept) unverified = e;
    else toast("error", err.message);
  }

  // ---- open (editors and tools are opened, not run as services) ----
  async function openTool(r: Runtime) {
    await attempt(() => api.launchRuntime(r.id), `${runtimeTitle(r)} is opening.`);
  }

  // ---- the default: asks first, with a snapshot offer, when services follow it ----
  let makingDefault = $state<Runtime | null>(null);
  function askMakeDefault(r: Runtime) {
    if (defaultFollowers(r.kind, lists.services, lists.projects).services.length) makingDefault = r;
    else void makeDefaultRuntime(r.id);
  }

  // ---- after an update ----
  let restarting = $state(false);
  async function restart(s: UpdateStep) {
    restarting = true;
    for (const svc of s.services) await restartService(svc);
    restarting = false;
  }

  // ---- remove ----
  let removing = $state<Runtime | null>(null);
  let removeBusy = $state(false);
  /** A program runs from the folder of the runtime to remove: ask before ending it. */
  let inUse = $state<{ runtime: Runtime; message: string } | null>(null);
  async function remove(r: Runtime, stopProcesses: boolean) {
    removeBusy = true;
    // A 409 names the service that still uses it; attempt() shows that message as an error toast.
    const ok = await attempt(async () => {
      try {
        await api.deleteRuntime(r.id, stopProcesses);
      } catch (e) {
        if (!(e instanceof ApiError && e.code === "in_use")) throw e;
        inUse = { runtime: r, message: e.message };
        return false;
      }
      return true;
    });
    if (ok) toast("success", `${r.name} removed.`);
    removeBusy = false;
    await loadRuntimes();
    removing = null;
    if (ok || stopProcesses) inUse = null;
    if (ok) void loadStatus();
    void keepFocus();
  }
  async function confirmRemove() {
    if (removing) await remove(removing, false);
  }

  // ---- focus ----
  // A button that did its work goes away (Install, Keep, Remove). The focus stays in the row then: on its button,
  // or on the one that folds it out.
  let root = $state<HTMLElement>();
  let main = $state<HTMLButtonElement>();
  let toggle = $state<HTMLButtonElement>();
  async function keepFocus() {
    await tick();
    if (document.activeElement === document.body) (main ?? toggle)?.focus({ preventScroll: true });
  }
  let inside = false;
  $effect.pre(() => {
    void [current, offer, step, failed];
    inside = !!root?.contains(document.activeElement);
  });
  $effect(() => {
    void [current, offer, step, failed];
    if (inside) void keepFocus();
  });
</script>

<article class="rt" class:open bind:this={root} data-kind={kind} aria-labelledby="k-{kind}">
  <div class="head">
    <KindIcon {kind} size={24} />
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the button at the end is the keyboard control) -->
    <div class="name" onclick={(e) => { if (!(e.target as HTMLElement).closest("a")) open = !open; }}>
      <h3 id="k-{kind}" title={KIND_SUMMARY[kind]}>{label}</h3>
      {#if serves}<a class="badge accent" href="#/sites?server" title="Change the site server on the Sites page" data-testid="serves-sites">Serves your sites</a>{/if}
    </div>
    <div class="mid" data-testid="count-{kind}">
      {#if current}
        <div class="prog" role="group" aria-label="Installing {current.name}">
          <div class="small"><span>Installing {current.version}: {job?.step || "Starting"}</span> <span class="mono muted">{percent}%</span></div>
          <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent} aria-label="{current.name} install progress"><span style:width="{percent}%"></span></div>
        </div>
      {:else if installed.length}
        <span class="sr-only">Installed:</span>
        {#each installed.slice(0, 3) as r (r.id)}
          <span class="mono ver">{r.version || "unknown"}{#if r.default && installed.length > 1}<span class="tag">default</span>{/if}</span>
        {/each}
        {#if installed.length > 3}<span class="muted small">and {installed.length - 3} more</span>{/if}
      {:else}
        <span class="sr-only">Not installed.</span>
        <span class="sum muted small" title={KIND_SUMMARY[kind]}>{KIND_SUMMARY[kind] ?? ""}</span>
      {/if}
    </div>
    <div class="acts">
      {#if !open}
        {#if next}
          <button bind:this={main} class="btn sm go" type="button" aria-disabled={current ? "true" : undefined} onclick={() => begin(next)} data-tour="rt-install"
            aria-label={current ? `Installing ${label} ${current.version}` : installed.length ? `Update ${label} to ${next.version}` : `Install ${label} ${next.version}`}>
            {#if current}<span class="spin" aria-hidden="true"></span> Installing{:else}<Icon name={installed.length ? "update" : "download"} size={14} /> {installed.length ? "Update to" : "Install"} {next.version}{/if}
          </button>
        {:else if !installed.length && avail === "check"}
          <button class="btn sm" type="button" onclick={() => refreshCatalog()} disabled={catalogInfo.refreshing}>Check for versions</button>
        {:else if !installed.length && avail === "unsupported"}
          <span class="muted small">No download for this PC</span>
        {/if}
        {#if offer.open}
          {@const r = offer.open}
          <button class="btn sm" type="button" onclick={() => openTool(r)} aria-label="Open {runtimeTitle(r)}"><Icon name="external" size={14} /> Open</button>
        {/if}
      {/if}
    </div>
    <button bind:this={toggle} class="btn sm ghost toggle" type="button" onclick={() => (open = !open)} aria-expanded={open} aria-controls={bodyId} aria-label={more.name} data-tour="rt-toggle-{kind}">
      <span class="tt">{more.text}</span> <Icon name={open ? "chevronUp" : "chevronDown"} size={14} />
    </button>
  </div>

  <div aria-live="polite">
    {#if step}
      {@const t = stepText(step)}
      <div class="notice next" data-testid="update-next" data-step={step.do}>
        <Icon name="circleCheck" />
        <span class="grow tx"><b>{t.title}</b> {t.text}</span>
        <span class="row wrap">
          {#if step.do === "use"}
            <button class="btn sm" type="button" onclick={() => askMakeDefault(step.to)} aria-label="Use {runtimeTitle(step.to)} from now on">Use {step.to.version} from now on</button>
          {:else if step.do === "change"}
            {#each step.services.slice(0, 2) as s (s.id)}<a class="btn sm" href="#/services/{encodeURIComponent(s.id)}/edit">Change {s.name}</a>{/each}
          {:else if step.do === "restart"}
            <button class="btn sm" type="button" disabled={restarting} onclick={() => restart(step)}><Icon name="restart" size={14} /> Restart {step.services.length === 1 ? step.services[0].name : `${step.services.length} services`}</button>
          {:else}
            <button class="btn sm" type="button" onclick={() => (removing = step.from)} aria-label="Remove {runtimeTitle(step.from)}, the old version"><Icon name="trash" size={14} /> Remove {step.from.version}</button>
          {/if}
          {#if step.do !== "restart"}<button class="btn sm ghost" type="button" onclick={() => keepVersion(keepKey(step.from, step.to))} aria-label="Keep {runtimeTitle(step.from)}">Keep {step.do === "remove" ? "it" : step.from.version}</button>{/if}
        </span>
      </div>
    {/if}
  </div>
  {#each failed as e (e.id)}
    {@const j = jobOf(e)}
    {#if j}<div class="fail"><InstallFailure entry={e} job={j} onretry={() => begin(e)} onimport={() => onimport(e)} ondismiss={() => delete installJobs[e.id]} /></div>{/if}
  {/each}
  <BringInNote {kind} />

  {#if open}
    <RuntimeVersions {kind} id={bodyId} {busy} oninstall={begin} {onimport} onopen={openTool} ondefault={askMakeDefault} onremove={(r) => (removing = r)} />
  {/if}
</article>

{#if unverified}
  {@const e = unverified}
  <ConfirmDialog title="Install {label} {e.version} without a checksum?" message={UNVERIFIED_MESSAGE} confirmLabel="Install anyway" danger={false} onconfirm={() => run(e, true)} oncancel={() => (unverified = null)} />
{/if}

{#if makingDefault}<MakeDefaultDialog runtime={makingDefault} onclose={() => { makingDefault = null; void keepFocus(); }} />{/if}

{#if removing}
  <ConfirmDialog
    title="{removing.source === 'installed' ? 'Remove' : 'Forget'} {runtimeTitle(removing)}?"
    message={removing.source === "installed"
      ? `Its folder is deleted. ${removeWarning(removing, lists, updateNotes) || "You can install it again at any time."}`
      : "This only removes the entry from Zero2Dev. The program on disk is not touched."}
    confirmLabel={removing.source === "installed" ? "Remove runtime" : "Forget runtime"}
    busy={removeBusy}
    onconfirm={confirmRemove}
    oncancel={() => (removing = null)}
  />
{/if}
{#if inUse}
  <ConfirmDialog
    title="{runtimeTitle(inUse.runtime)} is in use"
    message="{inUse.message}. Stopping it takes offline whatever it serves, and unsaved work in it is lost."
    confirmLabel="Stop it and remove"
    busy={removeBusy}
    onconfirm={() => inUse && remove(inUse.runtime, true)}
    oncancel={() => (inUse = null)}
  />
{/if}

<style>
  .rt {
    min-width: 0;
    border-top: 1px solid var(--line);
  }
  .rt:first-child {
    border-top: 0;
  }
  .head {
    display: grid;
    grid-template-columns: 24px 168px minmax(0, 1fr) auto 128px;
    align-items: center;
    gap: 16px;
    min-height: 52px;
    padding: 6px 16px;
  }
  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 8px;
    min-width: 0;
    cursor: pointer;
  }
  h3 {
    margin: 0;
    font-size: 14px;
  }
  .name a {
    text-decoration: none;
  }
  .mid {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 16px;
    min-width: 0;
  }
  .sum {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tag {
    margin-left: 6px;
    font-family: var(--sans);
    font-size: 12px;
    color: var(--muted);
  }
  .prog {
    display: grid;
    gap: 4px;
    width: 100%;
    max-width: 320px;
  }
  .prog .small {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .acts {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  .go[aria-disabled="true"] {
    border-color: var(--line-strong);
    background: var(--sunken);
    color: var(--muted);
    box-shadow: none;
    cursor: progress;
  }
  .toggle {
    justify-self: end;
    color: var(--muted);
  }
  .next,
  .fail {
    margin: 0 16px 12px 56px;
  }
  .next {
    flex-wrap: wrap;
    align-items: center;
  }
  .next :global(svg) {
    margin-top: 0;
  }
  .tx {
    flex: 1 1 200px;
  }
  /* The list is narrow: the name and what folds out on the first line, the rest below. */
  @container rt-rows (max-width: 760px) {
    .head {
      grid-template-columns: 24px minmax(0, 1fr) auto auto;
      gap: 0 12px;
      padding: 8px 12px 8px 16px;
    }
    .mid {
      grid-row: 2;
      grid-column: 2 / -1;
    }
  }
  @container rt-rows (max-width: 480px) {
    .acts {
      grid-row: 3;
      grid-column: 2 / -1;
      justify-content: flex-start;
      padding-top: 4px;
    }
    .toggle {
      grid-column: 4;
    }
    .next,
    .fail {
      margin-left: 16px;
    }
  }
</style>

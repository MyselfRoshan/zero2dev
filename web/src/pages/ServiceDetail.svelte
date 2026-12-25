<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "../lib/api";
  import { deleteService, isActive, openTerminal, serviceUrl } from "../lib/actions";
  import { serviceRuntimeLabel } from "../lib/catalog";
  import { connectionInfo, dbToolsFor, deleteServiceMessage, editorsFor, serviceKindLabel } from "../lib/ux";
  import { dbDataPath } from "../lib/installer";
  import { kindLabel } from "../lib/catalog";
  import { commandText, nodeFromText, profileFor } from "../lib/kinds";
  import type { CommandPreview, Runtime, Service, ServiceInput } from "../lib/types";
  import { clock } from "../lib/clock.svelte";
  import { fmtDateTime, fmtMoment, since, usageText } from "../lib/format";
  import { mailInfo } from "../lib/mail";
  import { navigate } from "../lib/router.svelte";
  import { siteHealth, siteServer } from "../lib/sites";
  import { app, attempt, clearLogs, lists, logs, seedLogs, upsertService } from "../lib/store.svelte";
  import ConfirmDialog from "../ui/ConfirmDialog.svelte";
  import ConnectionInfo from "../ui/ConnectionInfo.svelte";
  import CopyButton from "../ui/CopyButton.svelte";
  import CrashBanner from "../ui/CrashBanner.svelte";
  import DatabaseTools from "../ui/DatabaseTools.svelte";
  import MailInfo from "../ui/MailInfo.svelte";
  import ServiceSnapshots from "../ui/ServiceSnapshots.svelte";
  import TaskPanel from "../ui/TaskPanel.svelte";
  import Icon from "../ui/Icon.svelte";
  import KindIcon from "../ui/KindIcon.svelte";
  import LogViewer from "../ui/LogViewer.svelte";
  import ServiceControls from "../ui/ServiceControls.svelte";
  import StateBadge from "../ui/StateBadge.svelte";

  let { id }: { id: string } = $props();
  const service = $derived(lists.services.find((s) => s.id === id));
  let missing = $state(false);
  let deleting = $state(false);
  let busy = $state(false);

  onMount(() => {
    void seedLogs(id);
  });
  // Direct link before the list has loaded, or an id the list does not contain. The page itself says that
  // there is no such service; an error message on top of it would also follow every delete.
  $effect(() => {
    if (!service && app.loaded.services) api.getService(id).then(upsertService, () => (missing = true));
  });
  let lastReconnects = app.reconnects;
  $effect(() => {
    if (app.reconnects !== lastReconnects) {
      lastReconnects = app.reconnects;
      void seedLogs(id);
    }
  });

  const url = $derived(service ? serviceUrl(service) : null);
  // Editors open the project folder; databases and the web servers have none.
  const editors = $derived(
    service?.cwd && profileFor(lists.kinds, service.kind)?.folder.use !== "hidden" ? editorsFor(lists.runtimes) : [],
  );
  const conn = $derived(service ? connectionInfo(service) : null);
  const mail = $derived(service ? mailInfo(service) : null);
  // What it belongs to and what it waits for, each a link.
  const sites = $derived(lists.sites.filter((s) => s.serviceId === id));
  const projects = $derived(lists.projects.filter((p) => p.serviceIds.includes(id)));
  const after = $derived(
    lists.services.filter((s) => s.id !== id && (service?.dependsOn?.includes(s.id) || service?.databaseId === s.id)),
  );
  const profile = $derived(service ? profileFor(lists.kinds, service.kind) : undefined);
  // The exact command line, from the daemon; fetched again whenever the service changes.
  let command = $state<CommandPreview | null>(null);
  $effect(() => {
    if (!service) return;
    void JSON.stringify([service.args, service.settings, service.customArgs, service.command, service.runtimeId, service.port, service.cwd, lists.runtimes.length]);
    api.serviceCommand(service.id).then((c) => (command = c), () => (command = null));
  });
  const dataDir = $derived(
    command?.dataDir || (service ? dbDataPath(app.status?.homeDir ?? "<data folder>", service.kind, service.id) : ""),
  );

  function inputOf(s: Service): ServiceInput {
    const { name, kind, command, args, settings, customArgs, cwd, env, port, healthPath, runtimeId, autostart } = s;
    const { dependsOn, databaseId, envFile, restartOnCrash, restartLimit } = s;
    return {
      name, kind, command, args, settings, customArgs, cwd, env, port, healthPath, runtimeId, autostart,
      dependsOn, databaseId, envFile, restartOnCrash, restartLimit,
    };
  }
  // A service from before settings existed runs its own command line; offer the guided settings.
  let guided = $state<CommandPreview | null>(null);
  async function askGuided() {
    if (!service) return;
    guided = (await attempt(() => api.previewService({ ...inputOf(service!), customArgs: false, args: [], command: "", id: service!.id }))) ?? null;
  }
  async function switchToGuided() {
    if (!service) return;
    busy = true;
    const saved = await attempt(() => api.updateService(service!.id, { ...inputOf(service!), customArgs: false, args: [], command: "" }), "Now using the settings.");
    busy = false;
    if (saved) upsertService(saved);
    guided = null;
  }
  const dbTools = $derived(service ? dbToolsFor(lists.runtimes, service.kind) : []);
  async function openIn(r: Runtime, body: { path?: string; serviceId?: string }) {
    await attempt(() => api.launchRuntime(r.id, body), `Opening in ${kindLabel(r.kind)}.`);
  }

  async function confirmDelete() {
    if (!service) return;
    busy = true;
    const ok = await deleteService(service);
    busy = false;
    if (ok) navigate("#/services");
    deleting = false;
  }
</script>

{#if !service}
  <div class="card empty">
    {#if missing}
      <h2>Service not found</h2>
      <p>This service was deleted or the link is wrong.</p>
      <a class="btn" href="#/services">Back to services</a>
    {:else}
      <p>Loading service.</p>
    {/if}
  </div>
{:else}
  <div class="head card">
    <div class="row wrap">
      <KindIcon kind={service.kind} size={24} />
      <StateBadge state={service.state} />
      <span>{serviceKindLabel(service.kind)}</span>
      {#if serviceRuntimeLabel(service.runtimeId, lists.runtimes)}<span class="badge plain" data-testid="svc-runtime">{serviceRuntimeLabel(service.runtimeId, lists.runtimes)}</span>{/if}
      {#if service.state === "running" && service.startedAt}<span class="muted" title="Started {fmtDateTime(service.startedAt)}">up {since(service.startedAt, clock.now)}</span>{/if}
      <span class="spacer"></span>
      <ServiceControls {service} showRestart />
      <button class="btn sm" disabled={isActive(service)} onclick={() => navigate(`#/services/${encodeURIComponent(service.id)}/edit`)} title={isActive(service) ? "Stop the service to edit it" : ""}><Icon name="edit" size={14} /> Edit</button>
      <button class="btn sm danger" onclick={() => (deleting = true)}><Icon name="trash" size={14} /> Delete</button>
    </div>
    <div class="row wrap open">
      {#if url && service.state === "running"}<a class="btn sm" href={url} target="_blank" rel="noreferrer"><Icon name="external" size={14} /> Open in the browser</a>{/if}
      {#if editors.length || dbTools.length}
        <span class="row wrap" data-testid="open-in">
          {#each editors as r (r.id)}
            <button class="btn sm" type="button" onclick={() => openIn(r, { path: service.cwd })} aria-label="Open {service.name} folder in {kindLabel(r.kind)}"><KindIcon kind={r.kind} size={14} /> Open in {kindLabel(r.kind)}</button>
          {/each}
          {#each dbTools as r (r.id)}
            <button class="btn sm" type="button" onclick={() => openIn(r, { serviceId: service.id })} disabled={!service.port} aria-label="Open {service.name} in {kindLabel(r.kind)}"><KindIcon kind={r.kind} size={14} /> Open in {kindLabel(r.kind)}</button>
          {/each}
        </span>
      {/if}
      <span class="row wrap" data-testid="open-terminal">
        <button class="btn sm" type="button" onclick={() => openTerminal(service)}><Icon name="terminal" size={14} /> Open terminal</button>
        <span class="muted small">The terminal uses the same runtime versions and variables as this service.</span>
      </span>
    </div>
    <CrashBanner serviceId={service.id} />
    {#if service.state === "failed" && service.lastError}
      <div class="notice bad" role="alert"><Icon name="alert" /><span>{service.lastError}</span></div>
    {/if}
  </div>

  <div class="cols">
    <div class="main-col">
      <!-- 0.0.5: each of these renders nothing for a service it does not apply to. A database is used
           through them, so they come before its output; for an app the output comes first. -->
      <DatabaseTools {service} />
      <ServiceSnapshots {service} />

      <section aria-labelledby="live-h">
        <h2 class="lh" id="live-h">Live output</h2>
        <div class="vh" class:quiet={service.state !== "running" && !(logs.byService[id] ?? []).length}>
          <LogViewer
            lines={logs.byService[id] ?? []}
            onclear={() => clearLogs(id)}
            emptyText={service.state === "running" ? "Waiting for output." : "No output yet. Start the service to see its logs here."}
          />
        </div>
      </section>

      <!-- 0.0.6: one-off tasks (npm install, composer install ...); renders nothing for kinds without any. -->
      <TaskPanel {service} />
    </div>

    {#if conn || mail}
      <aside class="card side conn-col" aria-label={conn ? "Connection" : "Sending mail"}>
        <ConnectionInfo {service} {dataDir} />
        <MailInfo {service} />
      </aside>
    {/if}

    <aside class="card side info-col" aria-labelledby="details-h">
      <h3 id="details-h">Details</h3>
      <dl>
        <div><dt>CPU</dt><dd class="num" data-testid="detail-cpu" title="Share of the whole machine, over the whole process tree">{usageText(service).cpu}</dd></div>
        <div><dt>Memory</dt><dd class="num" data-testid="detail-mem" title="Working set of the whole process tree">{usageText(service).mem}</dd></div>
        <div><dt>Process</dt><dd class="mono">{service.pid ? `pid ${service.pid}` : "not running"}</dd></div>
        <div><dt>Started</dt><dd class="num" title={fmtDateTime(service.startedAt)}>{fmtMoment(service.startedAt, clock.now) || "-"}</dd></div>
        {#if !conn}<div class="wide"><dt>Address</dt><dd class="mono">{#if url}<a class:down={service.state !== "running"} href={url} target="_blank" rel="noreferrer">{url} <Icon name="external" size={12} /></a>{:else}no port{/if}</dd></div>{/if}
        {#if sites.length}<div class="wide"><dt>{sites.length === 1 ? "Site" : "Sites"}</dt><dd>
          {#each sites as s (s.id)}
            {@const h = siteHealth(s, lists.services, siteServer(app.settings), lists.runtimes.some((r) => r.kind === siteServer(app.settings)), app.hosts)}
            <div>
              {#if s.enabled}<a class="mono" class:down={h.state !== "live"} href={s.url} target="_blank" rel="noreferrer">{s.url} <Icon name="external" size={12} /></a>{:else}<span class="mono muted">{s.url}</span>{/if}
              <!-- that this service is stopped is said at the top of the page -->
              {#if h.state === "off"}<span class="muted small">stopped</span>{:else if h.state === "down" && h.startId !== service.id}<span class="muted small">{h.text}</span>{/if}
            </div>
          {/each}
        </dd></div>{/if}
        {#if projects.length}<div class="wide"><dt>{projects.length === 1 ? "Project" : "Projects"}</dt><dd>{#each projects as p, i (p.id)}{i ? ", " : ""}<a href="#/projects?show={encodeURIComponent(p.id)}">{p.name}</a>{/each}</dd></div>{/if}
        {#if after.length}<div class="wide"><dt>Starts after</dt><dd>{#each after as s, i (s.id)}{i ? ", " : ""}<a href="#/services/{encodeURIComponent(s.id)}">{s.name}</a>{/each}</dd></div>{/if}
        {#if service.kind === "node"}<div class="wide"><dt>Node from</dt><dd data-testid="node-from">{nodeFromText(profile, service.settings, serviceRuntimeLabel(service.runtimeId, lists.runtimes))}</dd></div>{/if}
        <div class="wide">
          <dt>Runs {#if command}<CopyButton text={commandText(command.program, command.args)} what="Command line" />{/if}</dt>
          <dd class="mono runs" data-testid="command-line">{command ? commandText(command.program, command.args) : "..."}
            {#if service.customArgs && service.kind !== "custom"}<span class="muted small"> (your own command line, <button type="button" class="linkish" onclick={askGuided}>use the settings instead</button>)</span>{/if}</dd>
        </div>
        {#if service.cwd && profile?.folder.use !== "hidden"}<div class="wide"><dt>{profile?.folder.label ?? "Folder"} <CopyButton text={service.cwd} what={profile?.folder.label ?? "Folder"} /></dt><dd class="mono">{service.cwd}</dd></div>{/if}
        {#if command?.dataDir}<div class="wide"><dt>Data folder <CopyButton text={command.dataDir} what="Data folder" /></dt><dd class="mono" data-testid="data-dir">{command.dataDir}</dd></div>{/if}
        {#if command?.warnings.length}<div class="wide"><dt>Notes</dt><dd>{#each command.warnings as w, i (i)}<div class="small muted">{w}</div>{/each}</dd></div>{/if}
      </dl>
    </aside>
  </div>

  {#if guided}
    <ConfirmDialog
      title="Use the settings for {service.name}?"
      message={guided.warnings.length
        ? `${guided.warnings.join(" ")} Use Edit to complete the settings before switching.`
        : `Its own command line is replaced by the one its settings make: ${commandText(guided.program, guided.args)}. Check the settings with Edit afterwards.`}
      confirmLabel="Use the settings"
      danger={false}
      {busy}
      onconfirm={switchToGuided}
      oncancel={() => (guided = null)}
    />
  {/if}
  {#if deleting}
    <ConfirmDialog
      title="Delete {service.name}?"
      message={deleteServiceMessage(service, isActive(service), dataDir)}
      confirmLabel="Delete service"
      {busy}
      onconfirm={confirmDelete}
      oncancel={() => (deleting = false)}
    />
  {/if}
{/if}

<style>
  .head {
    display: grid;
    gap: 12px;
    margin-bottom: 16px;
    padding: 12px 16px;
  }
  .open {
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  /* The output beside the details, both in view at once. A connection comes first in the side column. */
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 344px;
    grid-template-rows: auto 1fr;
    grid-template-areas:
      "main conn"
      "main info";
    gap: 16px;
    align-items: start;
  }
  .cols:not(:has(.conn-col)) {
    grid-template-rows: auto;
    grid-template-areas: "main info";
  }
  .main-col {
    display: grid;
    grid-area: main;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  /* These sections bring a top margin of their own for a plain page. */
  .main-col > :global(.section-card) {
    margin-top: 0;
  }
  .conn-col {
    grid-area: conn;
  }
  .info-col {
    grid-area: info;
  }
  .side {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    padding: 16px;
  }
  .lh {
    margin-bottom: 8px;
  }
  .vh {
    height: clamp(300px, 56vh, 720px);
  }
  /* Nothing to read yet: a short box, not a wall of black. */
  .vh.quiet {
    height: 220px;
  }
  dl {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px 16px;
    margin: 0;
  }
  dl .wide {
    grid-column: 1 / -1;
  }
  dt {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 20px;
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
  }
  dt > :global(.btn.sm.icon) {
    width: 20px;
    height: 20px;
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  dd a.down {
    color: var(--muted);
  }
  dd.num {
    font-variant-numeric: tabular-nums;
  }
  /* A database's command line is long: it scrolls, and Copy takes all of it. */
  .runs {
    max-height: 132px;
    overflow: auto;
  }
  @media (max-width: 1160px) {
    .cols,
    .cols:not(:has(.conn-col)) {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto;
      grid-template-areas:
        "conn"
        "main"
        "info";
    }
    .cols:not(:has(.conn-col)) {
      grid-template-areas:
        "main"
        "info";
    }
  }
</style>

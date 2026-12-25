<script lang="ts">
  // The dashboard: what needs you, then your projects with their services in start order, then the
  // services outside a project; the sites and what happened lately beside them.
  import { isActive, startAll, startSite, stopAll, stopSite } from "../lib/actions";
  import { clock } from "../lib/clock.svelte";
  import { groupServices, overview, recentActivity, statusSentence, usageSentence } from "../lib/dashboard";
  import { fmtTime } from "../lib/format";
  import { siteAction, siteHealth, siteServer } from "../lib/sites";
  import { app, lists, logs, seedLogs } from "../lib/store.svelte";
  import { startTour } from "../lib/tour.svelte";
  import { SETUP_TOUR } from "../lib/tours";
  import { remainingText } from "../lib/tunnel";
  import type { Site } from "../lib/types";
  import { setupSteps } from "../lib/ux";
  import Attention from "../ui/Attention.svelte";
  import Icon from "../ui/Icon.svelte";
  import ProjectPanel from "../ui/ProjectPanel.svelte";
  import ServiceRow from "../ui/ServiceRow.svelte";

  const loaded = $derived(app.loaded.runtimes && app.loaded.services && app.loaded.sites);
  const setup = $derived(
    setupSteps({ runtimes: lists.runtimes.length, services: lists.services.length, sites: lists.sites.length }),
  );
  const o = $derived(overview(lists, app.settings));
  const use = $derived(usageSentence(lists.services));
  const groups = $derived(groupServices(lists.projects, lists.services));
  // Starts, stops, errors and tasks. The ordinary output of a busy web server is on the Logs page.
  const activity = $derived(recentActivity(logs.byService, lists.services, 8, ["system", "stderr", "task"]));
  const fresh = $derived(loaded && lists.runtimes.length === 0 && lists.services.length === 0);

  // The latest output of each service, for its row and the activity list.
  let seeded = false;
  $effect(() => {
    if (seeded || !app.loaded.services) return;
    seeded = true;
    for (const s of lists.services.slice(0, 20)) if (!logs.byService[s.id]) void seedLogs(s.id, 100);
  });

  const stoppable = $derived(lists.services.filter((s) => isActive(s)));
  const startable = $derived(lists.services.filter((s) => !isActive(s) && s.state !== "stopping"));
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

  const server = $derived(siteServer(app.settings));
  let siteBusy = $state<string | null>(null);
  async function runSite(s: Site, action: "start" | "stop") {
    siteBusy = s.id;
    try {
      await (action === "start" ? startSite(s) : stopSite(s));
    } finally {
      siteBusy = null;
    }
  }

  /** The first screen of a new install: what people come to do, not how Zero2Dev is built. */
  const WAYS = [
    { href: "#/create", icon: "rocket", title: "Start something new", text: "Pick a framework such as Laravel, Next.js or Django. Zero2Dev installs what it needs and sets it up." },
    { href: "#/services/new", icon: "folder", title: "Run a project I have", text: "Choose its folder. Zero2Dev works out what it is and how to run it." },
    { href: "#/projects/import", icon: "download", title: "Set up a cloned repository", text: "Its zero2dev.json brings the same services, sites and runtimes to this PC." },
  ];
</script>

<div class="dash">
  {#if !fresh}
    <div class="head">
      <p class="lede" data-testid="status-sentence">{loaded ? statusSentence(o) : "Loading..."}</p>
      {#if lists.services.length > 1}
        <div class="row">
          <button class="btn" type="button" disabled={bulk || startable.length === 0} onclick={() => all(true)} aria-label="Start all services" title="Starts every service that is not running, databases first"><Icon name="play" size={14} /> Start all</button>
          <button class="btn" type="button" disabled={bulk || stoppable.length === 0} onclick={() => all(false)} aria-label="Stop all services" title="Stops every running service, apps first. Zero2Dev keeps running"><Icon name="stop" size={14} /> Stop all</button>
        </div>
      {/if}
    </div>
  {/if}

  <Attention />

  {#if fresh}
    <section class="welcome" aria-labelledby="welcome-h" data-tour="overview">
      <h2 id="welcome-h">Welcome to Zero2Dev</h2>
      <p class="muted">Run your apps, databases and local sites from one place, with nothing installed system-wide. What do you want to do first?</p>
      <div class="ways">
        {#each WAYS as w (w.href)}
          <a class="card way" href={w.href}>
            <span class="w-ic" aria-hidden="true"><Icon name={w.icon} size={20} /></span>
            <b>{w.title}</b>
            <span class="muted">{w.text}</span>
          </a>
        {/each}
        <button class="card way" type="button" onclick={() => startTour("tour")}>
          <span class="w-ic" aria-hidden="true"><Icon name="compass" size={20} /></span>
          <b>Look around first</b>
          <span class="muted">A one-minute tour through every page.</span>
        </button>
      </div>
    </section>
  {/if}

  {#if loaded && !setup.complete}
    <section class="card setup" aria-labelledby="setup-h" data-testid="setup">
      <div class="setup-head">
        <h2 id="setup-h">{fresh ? "Get started step by step" : "Get started"}</h2>
        <span class="muted small">{setup.steps.filter((s) => s.done).length} of {setup.steps.length} done</span>
        <span class="spacer"></span>
        <a class="small" href="#/help">All tutorials</a>
      </div>
      <ol class="steps">
        {#each setup.steps as s, i (s.id)}
          <li class:done={s.done} class:current={setup.next?.id === s.id} data-step={s.id}>
            <span class="num" aria-hidden="true">{#if s.done}<Icon name="check" size={14} />{:else}{i + 1}{/if}</span>
            <div class="txt">
              <span class="t-row"><b>{s.title}</b>{#if s.optional}<span class="badge plain">optional</span>{/if}</span>
              {#if !s.done}<span class="muted small">{s.text}</span>{/if}
            </div>
            {#if s.done}
              <span class="sr-only">Done</span>
            {:else}
              <div class="row">
                {#if SETUP_TOUR[s.id]}<button class="btn sm ghost" type="button" onclick={() => startTour(SETUP_TOUR[s.id])} aria-label="Show me how: {s.title}"><Icon name="playCircle" size={14} /> Show me</button>{/if}
                <a class="btn sm {setup.next?.id === s.id && !fresh ? 'primary' : ''}" href={s.href}>{s.action}</a>
              </div>
            {/if}
          </li>
        {/each}
      </ol>
    </section>
  {/if}

  {#if !fresh}
    <nav class="card strip" aria-label="Overview" data-tour="overview">
      <a href="#/services" data-testid="tile-services">
        <Icon name="services" />
        <span class="k">Services</span>
        <span class="v">{use || (o.services.running ? `${o.services.running} running` : o.services.total ? "Nothing is running" : "None yet")}</span>
      </a>
      <a href="#/sites" data-testid="tile-sites">
        <Icon name="sites" />
        <span class="k">Sites</span>
        <span class="v">{#if !o.sites.total}None yet{:else if o.sites.serverRunning}{o.sites.enabled} of {o.sites.total} started{:else}{o.sites.total} {o.sites.total === 1 ? "site" : "sites"}, {o.sites.server} {o.sites.serverInstalled ? "stopped" : "missing"}{/if}</span>
      </a>
      <a href="#/runtimes?filter=installed" data-testid="tile-runtimes">
        <Icon name="runtimes" />
        <span class="k">Runtimes</span>
        <span class="v">{o.runtimes.kinds} installed{#if o.runtimes.updates}, <span class="acc">{o.runtimes.updates} update{o.runtimes.updates === 1 ? "" : "s"}</span>{/if}</span>
      </a>
      <a href="#/runtimes?filter=databases" data-testid="tile-databases">
        <Icon name="database" />
        <span class="k">Databases</span>
        <span class="v">{o.databases.total ? `${o.databases.running} of ${o.databases.total} running` : "None yet"}</span>
      </a>
    </nav>

    <div class="cols">
      <div class="col-main">
        {#if groups.projects.length}
          <section aria-labelledby="prj-h" data-testid="dash-projects">
            <div class="sect-head">
              <h2 id="prj-h">Projects</h2>
              <span class="spacer"></span>
              <a class="small extra" href="#/create" data-testid="dash-create">New from a framework</a>
              <a class="small" href="#/projects">Manage projects</a>
            </div>
            <div class="panels">
              {#each groups.projects as g (g.project.id)}<ProjectPanel project={g.project} services={g.services} expanded={groups.projects.length === 1} />{/each}
            </div>
          </section>
        {/if}

        {#if groups.rest.length || !groups.projects.length}
          <section aria-labelledby="svc-h">
            <div class="sect-head">
              <h2 id="svc-h">{groups.projects.length ? "Other services" : "Services"}</h2>
              <span class="spacer"></span>
              {#if !groups.projects.length && groups.rest.length > 1}<a class="small" href="#/projects/new" title="A project starts and stops its services together">Group them in a project</a>{/if}
              <a class="small" href="#/services">Manage services</a>
            </div>
            {#if groups.rest.length}
              <ul class="card rows">
                {#each groups.rest as s (s.id)}<li><ServiceRow service={s} /></li>{/each}
              </ul>
            {:else if loaded}
              <div class="card empty-s">
                <p class="muted">No services yet. A service is one of your apps or a database that Zero2Dev runs for you.</p>
                <div class="row wrap">
                  <a class="btn" href="#/services/new"><Icon name="plus" /> Add a service</a>
                  <button class="btn" type="button" onclick={() => startTour("service")}><Icon name="playCircle" size={14} /> Show me how</button>
                </div>
              </div>
            {/if}
          </section>
        {/if}
      </div>

      <aside class="col-side">
        <section aria-labelledby="site-h">
          <div class="sect-head">
            <h2 id="site-h">Sites</h2>
            <span class="spacer"></span>
            <a class="small" href="#/sites">Manage sites</a>
          </div>
          <div class="card list">
            {#each lists.sites as s (s.id)}
              {@const h = siteHealth(s, lists.services, server, o.sites.serverInstalled, app.hosts)}
              {@const t = lists.tunnels.find((x) => x.siteId === s.id && x.ready)}
              {@const act = siteAction(s, lists.services, server)}
              <div class="site" class:off={!s.enabled}>
                <span class="sd {h.state === 'live' ? 'running' : 'stopped'}" aria-hidden="true"></span>
                <div class="grow site-t">
                  <span class="nm">{s.name}</span>
                  {#if s.enabled}<a class="mono" class:down={h.state === "down"} href={s.url} target="_blank" rel="noreferrer">{s.url.replace(/^https?:\/\//, "")}</a>{:else}<span class="mono muted">{s.url.replace(/^https?:\/\//, "")}</span>{/if}
                  {#if h.state === "down"}<span class="small muted">{h.text}</span>{/if}
                  {#if t}<a class="small shared" href="#/sites" data-testid="dash-shared"><Icon name="share" size={12} /> Shared for another {remainingText(t.endsAt, clock.now)}</a>{/if}
                </div>
                <button class="btn sm site-run" type="button" disabled={siteBusy !== null} onclick={() => runSite(s, act)} aria-label="{act === 'start' ? 'Start' : 'Stop'} site {s.name}" title={act === "start" ? "Switches it on and starts what it needs" : "Takes the address offline; services keep running"}><Icon name={act === "start" ? "play" : "stop"} size={14} /> {act === "start" ? "Start" : "Stop"}</button>
              </div>
            {:else}
              <div class="empty-l">
                <p class="muted small">Give a service an address like shop.localhost.</p>
                <a class="btn sm" href="#/sites?new">New site</a>
              </div>
            {/each}
          </div>
        </section>

        <section aria-labelledby="act-h">
          <div class="sect-head">
            <h2 id="act-h">Recent activity</h2>
            <span class="spacer"></span>
            <a class="small" href="#/logs">All logs</a>
          </div>
          <div class="card list activity" data-testid="activity">
            {#each activity as a (a.serviceId + a.seq)}
              <a class="act {a.stream}" href="#/logs?service={encodeURIComponent(a.serviceId)}" title={a.text}>
                <span class="when mono">{fmtTime(a.ts)}</span>
                <span class="who">{a.serviceName}</span>
                <span class="what mono">{a.text}</span>
              </a>
            {:else}
              <p class="muted small empty-l">Starts, stops and errors of your services show up here.</p>
            {/each}
          </div>
        </section>
      </aside>
    </div>
  {/if}
</div>

<style>
  .dash {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    max-width: 1440px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    min-height: 32px;
  }
  .lede {
    font-size: 16px;
    line-height: 24px;
    font-weight: 600;
  }

  /* ---- a new install ---- */
  .welcome {
    display: grid;
    gap: 4px;
  }
  .welcome h2 {
    font-size: 20px;
    line-height: 28px;
  }
  /* four in a row, or two and two: never three and a leftover */
  .ways {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
    margin-top: 12px;
  }
  .way {
    display: grid;
    align-content: start;
    gap: 4px;
    padding: 16px;
    color: var(--text);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    transition: border-color var(--motion-mid) var(--ease-in-out);
  }
  .way:hover {
    border-color: var(--accent);
  }
  .way:focus-visible {
    border-radius: var(--radius-lg);
  }
  .w-ic {
    margin-bottom: 8px;
    color: var(--accent-text);
  }

  /* ---- the overview line ---- */
  .strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .strip a {
    display: grid;
    grid-template-columns: 16px minmax(0, 1fr);
    align-content: center;
    align-items: center;
    gap: 0 12px;
    padding: 8px 16px;
    border-left: 1px solid var(--line);
    color: var(--text);
    text-decoration: none;
  }
  .strip a:first-child {
    border-left: 0;
  }
  .strip a:hover {
    background: var(--surface-2);
  }
  .strip a > :global(svg) {
    grid-row: 1 / 3;
    color: var(--muted);
  }
  .strip a:hover > :global(svg) {
    color: var(--accent-text);
  }
  .k {
    font-size: 12px;
    line-height: 20px;
    color: var(--muted);
  }
  .v {
    font-variant-numeric: tabular-nums;
  }
  .acc {
    color: var(--accent-text);
  }

  /* ---- the two columns ---- */
  .cols {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 344px;
    gap: 24px;
    align-items: start;
    margin-top: 8px;
  }
  .col-main,
  .col-side {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
  }
  .panels {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .sect-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 16px;
    margin-bottom: 8px;
  }
  .rows {
    margin: 0;
    padding: 4px 0;
    list-style: none;
    container: rows / inline-size;
  }
  .rows li:hover {
    background: var(--surface-2);
  }
  .empty-s {
    display: grid;
    gap: 12px;
    padding: 16px;
  }
  .list {
    overflow: hidden;
  }
  .site {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 16px;
    border-top: 1px solid var(--line);
  }
  .site-run {
    min-width: 66px;
    flex: none;
  }
  .site:first-child {
    border-top: 0;
  }
  .site-t {
    display: grid;
    line-height: 20px;
  }
  .site-t .nm {
    font-weight: 600;
  }
  .site.off .nm {
    color: var(--muted);
  }
  .site-t .mono {
    overflow: hidden;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .site-t .down {
    color: var(--muted);
  }
  .site-t .shared {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .empty-l {
    display: grid;
    gap: 8px;
    justify-items: start;
    padding: 12px 16px;
  }
  .act {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr);
    align-items: baseline;
    gap: 8px;
    padding: 6px 16px;
    border-top: 1px solid var(--line);
    color: var(--text);
    font-size: 12px;
    text-decoration: none;
  }
  .act:first-child {
    border-top: 0;
  }
  .act:hover {
    background: var(--surface-2);
  }
  .when {
    color: var(--muted);
    font-size: 12px;
  }
  .who {
    font-weight: 600;
    white-space: nowrap;
  }
  .what {
    overflow: hidden;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .act.stderr .what {
    color: var(--bad);
  }

  /* ---- the setup checklist ---- */
  .setup {
    padding: 16px;
  }
  .setup-head {
    display: flex;
    align-items: baseline;
    gap: 12px;
    margin-bottom: 8px;
  }
  .steps {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .steps li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px;
    border-radius: var(--radius-lg);
  }
  .steps li.current {
    background: var(--accent-soft);
  }
  .num {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 1px solid var(--line-strong);
    border-radius: 50%;
    background: var(--surface);
    font-size: 12px;
    font-weight: 600;
  }
  li.done .num {
    border-color: var(--ok-solid);
    background: var(--ok-solid);
    color: var(--ok-ink);
  }
  li.done b {
    color: var(--muted);
    font-weight: 400;
  }
  .txt {
    display: grid;
    flex: 1;
    gap: 0;
    min-width: 0;
  }
  .t-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  @media (max-width: 1160px) {
    .cols {
      grid-template-columns: minmax(0, 1fr);
    }
    .ways {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 900px) {
    .strip {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .strip a:nth-child(odd) {
      border-left: 0;
    }
    .strip a:nth-child(n + 3) {
      border-top: 1px solid var(--line);
    }
  }
  @media (max-width: 560px) {
    .ways {
      grid-template-columns: minmax(0, 1fr);
    }
    /* New in the top bar has it too; here it would take a line of its own */
    .extra {
      display: none;
    }
    .steps li {
      flex-wrap: wrap;
    }
    .strip a {
      grid-template-columns: minmax(0, 1fr);
      align-content: start;
      padding: 8px 12px;
    }
    .strip a > :global(svg) {
      display: none;
    }
  }
</style>

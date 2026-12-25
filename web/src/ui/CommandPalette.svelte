<script lang="ts">
  // The search of the top bar (Ctrl+K). What it lists and how it ranks is in lib/palette.ts; this is
  // the dialog: type, move with the arrow keys, Enter. Every action is the one the pages use.
  import { onMount } from "svelte";
  import { api } from "../lib/api";
  import { openTerminal, restartService, startAll, startProject, startService, startSite, stopAll, stopProject, stopService, stopSharing, stopSite } from "../lib/actions";
  import { kindLabel } from "../lib/catalog";
  import { openModal } from "../lib/dialog";
  import { buildCommands, highlight, searchCommands, suggestedSections, type Command } from "../lib/palette";
  import { projectStatus } from "../lib/projects";
  import { navigate } from "../lib/router.svelte";
  import { siteServer } from "../lib/sites";
  import { app, attempt, lists, setAppearance } from "../lib/store.svelte";
  import { startTour } from "../lib/tour.svelte";
  import Icon from "./Icon.svelte";
  import KindIcon from "./KindIcon.svelte";

  let { onclose, onquit }: { onclose: () => void; onquit: () => void } = $props();

  let dlg: HTMLDialogElement;
  let listEl: HTMLElement;
  let query = $state("");
  const all = $derived(buildCommands({ ...lists, server: siteServer(app.settings) }));
  const sections = $derived(query.trim() ? [{ title: "", items: searchCommands(all, query) }] : suggestedSections(all));
  const flat = $derived(sections.flatMap((s) => s.items));

  // The highlighted line is remembered by what it is, not by its place: a service that changes state
  // while the search is open must not put another command under Enter.
  let activeId = $state("");
  const active = $derived(Math.max(0, flat.findIndex((c) => c.id === activeId)));
  const current = $derived<Command | undefined>(flat[active]);

  onMount(() => openModal(dlg));

  function move(to: number) {
    if (!flat.length) return;
    const i = (to + flat.length) % flat.length;
    activeId = flat[i].id;
    listEl.querySelector(`#cmd-${i}`)?.scrollIntoView({ block: "nearest" });
  }
  function onKey(e: KeyboardEvent) {
    if (e.isComposing) return;
    if (e.key === "ArrowDown") move(active + 1);
    else if (e.key === "ArrowUp") move(active - 1);
    else if (e.key === "PageDown") move(Math.min(flat.length - 1, active + 8));
    else if (e.key === "PageUp") move(Math.max(0, active - 8));
    else if (e.key === "Enter") {
      if (current) void run(current);
    } else return;
    e.preventDefault();
  }

  async function run(c: Command) {
    const a = c.run;
    const service = "serviceId" in a ? lists.services.find((s) => s.id === a.serviceId) : undefined;
    onclose();
    switch (a.type) {
      case "go":
        return navigate(a.href);
      case "open":
        return void window.open(a.url, "_blank", "noreferrer");
      case "start":
        return service && startService(service);
      case "stop":
        return service && stopService(service);
      case "restart":
        return service && restartService(service);
      case "terminal":
        return service && openTerminal(service);
      case "launch": {
        const r = lists.runtimes.find((x) => x.id === a.runtimeId);
        if (r) await attempt(() => api.launchRuntime(r.id, a.path ? { path: a.path } : { serviceId: a.serviceId }), `Opening in ${kindLabel(r.kind)}.`);
        return;
      }
      case "projectStart":
        return startProject(a.projectId);
      case "projectStop": {
        const p = lists.projects.find((x) => x.id === a.projectId);
        return p && stopProject(p.id, projectStatus(p, lists.services, lists.sites).active);
      }
      case "startAll":
        return startAll();
      case "stopAll":
        return stopAll();
      case "site": {
        const s = lists.sites.find((x) => x.id === a.siteId);
        return s && (a.on ? startSite(s) : stopSite(s));
      }
      case "unshare": {
        const s = lists.sites.find((x) => x.id === a.siteId);
        return s && stopSharing(s);
      }
      case "theme":
        await setAppearance({ theme: a.theme });
        return;
      case "tour":
        return startTour(a.id);
      case "quit":
        return onquit();
    }
  }
  const index = (c: Command) => flat.indexOf(c);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (a click on the backdrop closes it, as Escape does) -->
<dialog bind:this={dlg} class="palette" aria-label="Search or run a command" oncancel={(e) => { e.preventDefault(); onclose(); }} onclick={(e) => { if (e.target === dlg) onclose(); }} data-testid="palette">
  <div class="box">
    <div class="find">
      <Icon name="search" />
      <!-- svelte-ignore a11y_autofocus (a search dialog opens to be typed in) -->
      <input
        type="text"
        role="combobox"
        placeholder="Search or run a command"
        aria-label="Search or run a command"
        aria-expanded="true"
        aria-controls="cmd-list"
        aria-autocomplete="list"
        aria-activedescendant={current ? `cmd-${active}` : undefined}
        autocomplete="off"
        spellcheck="false"
        autofocus
        bind:value={query}
        oninput={() => { activeId = ""; listEl.scrollTop = 0; }}
        onkeydown={onKey}
      />
      <button class="esc" type="button" onclick={onclose} aria-label="Close"><kbd>Esc</kbd></button>
    </div>
    <div class="list" id="cmd-list" role="listbox" aria-label="Results" bind:this={listEl}>
      {#each sections as s (s.title)}
        {#if s.title}<div class="sec" role="presentation">{s.title}</div>{/if}
        {#each s.items as c (c.id)}
          {@const i = index(c)}
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus (the text field keeps the focus and handles the keys) -->
          <div class="cmd" id="cmd-{i}" role="option" aria-selected={i === active} class:on={i === active} onpointermove={() => (activeId = c.id)} onclick={() => void run(c)} data-command={c.id}>
            <span class="ic">{#if c.kind}<KindIcon kind={c.kind} size={16} />{:else if c.icon}<Icon name={c.icon} />{/if}</span>
            <span class="lb">{#each highlight(c.label, query) as part, n (n)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
            {#if c.hint}<span class="hint">{c.hint}</span>{/if}
            {#if c.state}<span class="st"><span class="sd {c.state}" aria-hidden="true"></span>{c.state}</span>{:else if query.trim()}<span class="ty">{c.type}</span>{/if}
          </div>
        {/each}
      {/each}
      {#if !flat.length}<p class="none">Nothing matches "{query.trim()}". Try a service, a page or a word like "stop".</p>{/if}
    </div>
    <div class="foot" aria-hidden="true"><span><kbd>↑</kbd> <kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to run</span></div>
    <span class="sr-only" role="status">{query.trim() ? `${flat.length} result${flat.length === 1 ? "" : "s"}` : ""}</span>
  </div>
</dialog>

<style>
  .palette {
    width: min(640px, calc(100vw - 24px));
    max-height: none;
    margin-top: min(12vh, 96px);
    border: 1px solid var(--line);
    overflow: hidden;
  }
  .box {
    display: flex;
    flex-direction: column;
    max-height: min(560px, 76vh);
  }
  .find {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    padding: 0 12px 0 16px;
    border-bottom: 1px solid var(--line);
    color: var(--muted);
  }
  .find input {
    flex: 1;
    height: 48px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font-size: 16px;
  }
  .find input:focus {
    outline: none;
    box-shadow: none;
  }
  .esc {
    padding: 4px;
    border: 0;
    background: none;
    cursor: pointer;
  }
  .list {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 4px 8px 8px;
    scroll-padding: 32px 0 8px;
  }
  .sec {
    padding: 8px 8px 4px;
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
  }
  .cmd {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 36px;
    padding: 0 8px;
    border-radius: var(--radius);
    cursor: pointer;
  }
  .cmd.on {
    background: var(--accent-soft);
  }
  .ic {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: 16px;
    color: var(--muted);
  }
  .cmd.on .ic {
    color: var(--accent-text);
  }
  .lb {
    flex: 0 1 auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  mark {
    background: none;
    color: inherit;
    font-weight: 600;
  }
  .hint {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .st,
  .ty {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    color: var(--muted);
    font-size: 12px;
  }
  .none {
    padding: 24px 8px;
    color: var(--muted);
    text-align: center;
  }
  .foot {
    display: flex;
    flex: none;
    gap: 16px;
    padding: 8px 16px;
    border-top: 1px solid var(--line);
    background: var(--surface-2);
    color: var(--muted);
    font-size: 12px;
  }
  @media (max-width: 560px) {
    .hint,
    .foot {
      display: none;
    }
  }
</style>

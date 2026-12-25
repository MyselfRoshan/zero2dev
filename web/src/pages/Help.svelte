<script lang="ts">
  // Help: what is wrong right now, a search, and the answers by what someone wants to do. Beside them the
  // tutorials, what to send when nothing here helps, and where things are. The answers are data (lib/help.ts).
  import { tick, untrack } from "svelte";
  import {
    HELP_GROUPS,
    HELP_TOPICS,
    HELP_TRY,
    HELP_WORDS,
    ISSUES_URL,
    breakable,
    bugReport,
    helpHref,
    helpTopic,
    helpVars,
    searchHelp,
    searchTitled,
    telling,
    topicsForNow,
    type HelpTopic,
  } from "../lib/help";
  import { hashParam, router } from "../lib/router.svelte";
  import { app, crashes, lists, toast } from "../lib/store.svelte";
  import { startTour, tour } from "../lib/tour.svelte";
  import { TOURS } from "../lib/tours";
  import Attention from "../ui/Attention.svelte";
  import CopyButton from "../ui/CopyButton.svelte";
  import HelpAnswer from "../ui/HelpAnswer.svelte";
  import Icon from "../ui/Icon.svelte";

  const loaded = $derived(app.loaded.services && app.loaded.sites && app.loaded.runtimes);
  const vars = $derived(helpVars(app.status, app.settings));
  const now = $derived(loaded ? topicsForNow({ ...lists, hosts: app.hosts }, app.settings, crashes) : []);

  let query = $state("");
  /** What was asked; nothing yet while only "how do I" is typed. */
  const asked = $derived(telling(query).length ? query.trim() : "");
  const results = $derived(searchHelp(asked));
  const tours = $derived(asked ? searchTitled(TOURS, (t) => `tutorial ${t.summary}`, asked) : TOURS);
  /** Explained when it is the word itself that was typed. */
  const words = $derived(asked ? searchTitled(HELP_WORDS, () => "", asked) : HELP_WORDS);
  const doneCount = $derived(TOURS.filter((t) => tour.completed.includes(t.id)).length);

  let open = $state<Record<string, boolean>>({});
  /** The answer that is being read: it is in the address, so that Back returns to it from where it led. */
  let reading = $state("");
  let box = $state<HTMLInputElement | null>(null);

  /** While typing, the best answer is open already. */
  function openBest() {
    const best = results.items[0];
    open = best ? { [best.id]: true } : {};
  }
  function ask(text: string) {
    query = text;
    reading = "";
    openBest();
  }
  function toggled(id: string, is: boolean) {
    open[id] = is;
    if (is) reading = id;
    else if (reading === id) reading = "";
  }
  async function show(id: string) {
    await tick();
    const el = document.getElementById(`help-${id}`);
    el?.scrollIntoView({ block: "start" });
    el?.querySelector("summary")?.focus({ preventScroll: true });
  }
  function onKey(e: KeyboardEvent) {
    const best = results.items[0];
    if (e.key !== "Enter" || e.isComposing || !best) return;
    e.preventDefault();
    open[best.id] = true;
    void show(best.id);
  }

  // #/help?topic=port opens an answer and #/help?q=port asks, also when the page is open already.
  let unsettled = "";
  $effect(() => {
    void router.route;
    const [q, topic] = [hashParam("q"), hashParam("topic")];
    untrack(() => {
      query = q;
      reading = helpTopic(topic) ? topic : "";
      if (reading && !results.items.some((t) => t.id === reading)) query = "";
      openBest();
      if (reading) {
        open = { [reading]: true };
        void show(reading);
      } else {
        box?.closest(".content")?.scrollTo(0, 0);
        if (!tour.active && matchMedia("(hover: hover)").matches) box?.focus({ preventScroll: true });
      }
      unsettled = loaded ? "" : reading;
    });
  });
  // What needs attention appears above the answers once the lists are there, and moves them.
  $effect(() => {
    if (!loaded) return;
    if (unsettled && unsettled === reading) void show(unsettled);
    unsettled = "";
  });
  $effect(() => {
    const p = new URLSearchParams();
    if (asked) p.set("q", asked);
    if (reading) p.set("topic", reading);
    const hash = `#/help${String(p) && `?${p}`}`;
    if (location.hash !== hash && location.hash.startsWith("#/help"))
      history.replaceState(null, "", location.pathname + location.search + hash);
  });

  /** The search of the top bar has no other handle than its keys (App.svelte). */
  const openSearch = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));

  const report = $derived(
    bugReport({
      status: app.status,
      settings: app.settings,
      services: lists.services,
      runtimes: lists.runtimes,
      sites: lists.sites,
      browser: navigator.userAgent,
    }),
  );
  async function copyReport() {
    try {
      await navigator.clipboard.writeText(report);
      toast("success", "Details copied. Paste them into the report.");
    } catch {
      toast("error", "Could not copy to the clipboard in this browser context.");
    }
  }

  const places = $derived([
    { label: "Data folder", path: app.status?.homeDir },
    { label: "Logs folder", path: app.status && vars.logs },
    { label: "Program folder", path: app.status?.exeDir },
  ]);
  /** Read one after the other where there is room for one column only. */
  const COLUMNS = [HELP_GROUPS.slice(0, 2), HELP_GROUPS.slice(2)];
</script>

{#snippet answers(topics: HelpTopic[])}
  <div class="card list">
    {#each topics as t (t.id)}
      <HelpAnswer topic={t} {vars} open={!!open[t.id]} ontoggle={(is) => toggled(t.id, is)} onsearch={openSearch} />
    {/each}
  </div>
{/snippet}

{#snippet glossary()}
  {#if words.length}
    <section aria-labelledby="words-h" data-testid="help-words">
      <h2 id="words-h">Words used here</h2>
      <dl class="card pad words">
        {#each words as w (w.title)}<div><dt><a href={w.href}>{w.title}</a></dt> <dd>{w.text}</dd></div>{/each}
      </dl>
    </section>
  {/if}
{/snippet}

<div class="help">
  <div class="main">
    <div class="now">
      <Attention />
      {#if now.length}
        <p class="about">About this: {#each now as id, i (id)}{i ? ", " : ""}<a href={helpHref(id)}>{helpTopic(id)?.title}</a>{/each}</p>
      {/if}
      {#if loaded && app.conn === "online"}
        <p class="fine muted" data-testid="help-fine"><Icon name="circleCheck" size={14} /> Nothing on this PC needs attention right now.</p>
      {/if}
    </div>

    <div class="ask" role="search">
      <label for="help-q">What do you want to do, or what does not work?</label>
      <div class="find">
        <Icon name="search" />
        <input id="help-q" type="search" placeholder="Such as port in use or certificate" autocomplete="off" spellcheck="false" bind:this={box} bind:value={() => query, ask} onkeydown={onKey} data-testid="help-find" />
      </div>
      <p class="sr-only" role="status">{asked ? `${results.exact ? "" : "No answer has all of these words. The closest: "}${results.items.length} answer${results.items.length === 1 ? "" : "s"}` : ""}</p>
    </div>

    {#if !asked}
      <div class="two">
        {#each COLUMNS as groups, i (i)}
          <div class="column">
            {#each groups as g (g.id)}
              <section aria-labelledby="hg-{g.id}">
                <h2 id="hg-{g.id}">{g.title}</h2>
                {@render answers(HELP_TOPICS.filter((t) => t.group === g.id))}
              </section>
            {/each}
          </div>
        {/each}
        {@render glossary()}
      </div>
    {:else}
      {#if results.items.length}
        <section aria-labelledby="results-h" data-testid="help-results">
          <h2 id="results-h">{results.exact ? "Answers" : "The closest answers"}</h2>
          {#if !results.exact}<p class="muted closest">No answer has all of these words.</p>{/if}
          {@render answers(results.items)}
        </section>
      {:else}
        <section class="card none" aria-labelledby="none-h" data-testid="help-none">
          <h2 id="none-h">Nothing here matches "{asked}"</h2>
          <p class="muted">Try one word of what you see on the screen, such as:</p>
          <div class="row wrap">
            {#each HELP_TRY as w (w)}<button class="btn sm" type="button" onclick={() => { ask(w); box?.focus(); }}>{w}</button>{/each}
          </div>
          <p class="muted">The search of the top bar finds your services, sites and pages by name.</p>
          <div><button class="btn" type="button" onclick={openSearch}><Icon name="search" size={14} /> Search or run a command</button></div>
        </section>
      {/if}
      {@render glossary()}
    {/if}
  </div>

  <aside class="side" aria-label="Tutorials and more">
    <div class="two">
      {#if tours.length}
        <section aria-labelledby="tut-h">
          <div class="head">
            <h2 id="tut-h">Tutorials</h2>
            {#if tour.active}<span class="badge accent">A tutorial is running</span>{/if}
            <span class="spacer"></span>
            <span class="muted small">{doneCount} of {TOURS.length} done</span>
          </div>
          <ul class="card">
            {#each tours as t (t.id)}
              {@const done = tour.completed.includes(t.id)}
              {@const running = tour.active?.id === t.id}
              <li class:done data-tour-card={t.id} title={t.summary}>
                <span class="ic" aria-hidden="true"><Icon name={done ? "circleCheck" : t.icon} /></span>
                <span class="grow">
                  <span>{t.title}{#if done}<span class="sr-only">, done</span>{/if}</span>
                  <span class="muted small">{t.minutes} minute{t.minutes === 1 ? "" : "s"}, {t.steps.length} steps</span>
                </span>
                <button class="btn sm" type="button" onclick={() => startTour(t.id)} title={t.summary} aria-label="{running ? 'Restart' : done ? 'Do again' : 'Start'}: {t.title}">{running ? "Restart" : done ? "Do again" : "Start"}</button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}

      <div class="column">
        <section aria-labelledby="stuck-h" data-testid="help-report">
          <h2 id="stuck-h">Still stuck?</h2>
          <div class="card pad">
            <p>Describe it on <a href={ISSUES_URL} target="_blank" rel="noreferrer">GitHub <Icon name="external" size={12} /></a> and paste in what is installed here and how it runs. Passwords, variables, folders and the names you gave are left out.</p>
            <div><button class="btn sm" type="button" onclick={copyReport} data-testid="help-copy"><Icon name="copy" size={14} /> Copy details for a bug report</button></div>
            <details>
              <summary class="linkish">See what is copied</summary>
              <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls) -->
              <pre class="mono" tabindex="0" aria-label="Details for a bug report" data-testid="help-details">{report}</pre>
            </details>
          </div>
        </section>

        <section aria-labelledby="places-h">
          <h2 id="places-h">Where things are</h2>
          <dl class="card pad">
            <div><dt>Version</dt><dd>Zero2Dev {app.status?.version ?? "-"}</dd></div>
            {#each places as p (p.label)}
              {#if p.path}<div><dt>{p.label}</dt><dd class="path-row"><code>{#each breakable(p.path) as part, i (i)}{#if i}<wbr />{/if}{part}{/each}</code><CopyButton text={p.path} what={p.label} /></dd></div>{/if}
            {/each}
          </dl>
        </section>
      </div>

      <section aria-labelledby="keys-h">
        <h2 id="keys-h">Keyboard</h2>
        <dl class="card pad keys">
          <div><dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Search, or run a command, on any page</dd></div>
          <div><dt><kbd>↑</kbd> <kbd>↓</kbd> <kbd>Enter</kbd></dt><dd>Move and choose in the search and in menus</dd></div>
          <div><dt><kbd>Esc</kbd></dt><dd>Close the search, a menu, a dialog or a tutorial</dd></div>
        </dl>
      </section>
    </div>
  </aside>
</div>

<style>
  .help {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 344px;
    align-items: start;
    gap: 24px;
    max-width: 1440px;
  }
  @media (max-width: 1160px) {
    .help {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  /* Fewer answers while typing must not take the scrollbar away and shift the field under the fingers. */
  :global(.content:has(.help)) {
    scrollbar-gutter: stable;
  }
  .main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
  }
  .main,
  .side {
    container-type: inline-size;
  }
  .column,
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 24px;
  }
  /* Where there is room for two columns, the third part goes under the first, which is the shorter one. */
  @container (min-width: 700px) {
    .two {
      grid-template-areas: "one two" "three two";
      grid-template-rows: auto 1fr;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .two > :nth-child(1) {
      grid-area: one;
    }
    .two > :nth-child(2) {
      grid-area: two;
    }
    .two > :nth-child(3) {
      grid-area: three;
    }
  }
  h2 {
    margin-bottom: 8px;
  }
  .pad {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    padding: 12px 16px;
  }

  /* ---- right now ---- */
  .fine {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .fine > :global(svg) {
    flex: none;
    color: var(--ok);
  }
  .about {
    margin-top: 8px;
  }
  /* Attention shows itself only when there is something to do. */
  .now:has(:global([data-testid="attention"])) .fine,
  .now:not(:has(:global([data-testid="attention"]))) .about {
    display: none;
  }

  /* ---- the question ---- */
  .ask {
    margin-bottom: 8px;
  }
  .ask label {
    display: block;
    margin-bottom: 8px;
    font-size: 16px;
    line-height: 24px;
    font-weight: 600;
  }
  .find {
    position: relative;
    color: var(--muted);
  }
  .find > :global(svg) {
    position: absolute;
    top: 12px;
    left: 12px;
    pointer-events: none;
  }
  .find input {
    height: 40px;
    padding-left: 36px;
    border-radius: var(--radius-lg);
    font-size: 16px;
  }

  /* ---- the answers ---- */
  .list {
    overflow: hidden;
  }
  .closest {
    margin: -4px 0 8px;
  }
  .none {
    display: grid;
    justify-items: start;
    gap: 12px;
    padding: 16px;
  }
  .none h2 {
    margin: 0;
    overflow-wrap: anywhere;
  }

  /* ---- beside them ---- */
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 8px;
    margin-bottom: 8px;
  }
  .head h2 {
    margin: 0;
  }
  ul {
    margin: 0;
    padding: 4px 0;
    list-style: none;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 12px 6px 16px;
  }
  li .grow {
    display: grid;
  }
  .ic {
    display: grid;
    flex: none;
    color: var(--accent-text);
  }
  .done .ic {
    color: var(--ok);
  }
  pre {
    max-height: 320px;
    margin: 8px 0 0;
    padding: 8px 12px;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
    font-size: 12px;
    line-height: 20px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  dl {
    margin: 0;
  }
  dt {
    color: var(--muted);
    font-size: 12px;
    line-height: 20px;
  }
  dd {
    margin: 0;
  }
  /* The word and what it means on one line. */
  .words {
    gap: 8px;
  }
  .words dt,
  .words dd {
    display: inline;
    font-size: 14px;
    line-height: 22px;
  }
  .words dt {
    margin-right: 4px;
    font-weight: 600;
  }
  .path-row {
    display: flex;
    align-items: flex-start;
    gap: 4px;
  }
  .path-row code {
    flex: 1;
    min-width: 0;
    font-size: 12px;
    line-height: 24px;
    overflow-wrap: anywhere;
  }
  .keys > div {
    display: grid;
    grid-template-columns: 104px minmax(0, 1fr);
    align-items: baseline;
    gap: 8px;
  }
</style>

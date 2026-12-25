<script lang="ts">
  // A question of the Help page that unfolds into its answer: the steps, lines to copy, and buttons that go
  // to the place they are about. The texts are in lib/help.ts.
  import { breakable, fill, helpHref, helpTopic, textParts, topicActions, type HelpTopic } from "../lib/help";
  import { lists } from "../lib/store.svelte";
  import { startTour } from "../lib/tour.svelte";
  import CopyButton from "./CopyButton.svelte";
  import Icon from "./Icon.svelte";

  type Props = {
    topic: HelpTopic;
    /** What {data}, {server} and the like stand for on this PC. */
    vars: Record<string, string>;
    open: boolean;
    /** Opened or closed by hand. */
    ontoggle: (open: boolean) => void;
    /** Opens the search of the top bar. */
    onsearch: () => void;
  };
  let { topic: t, vars, open, ontoggle, onsearch }: Props = $props();
  const actions = $derived(topicActions(t, lists.runtimes, vars));
  const web = (href: string) => /^https?:/.test(href);
</script>

{#snippet rich(text: string)}{#each textParts(fill(text, vars)) as p, i (i)}{#if p.as === "name"}<b>{p.text}</b>{:else if p.as === "code"}<code>{p.text}</code>{:else}{p.text}{/if}{/each}{/snippet}

<details id="help-{t.id}" data-topic={t.id} bind:open={() => open, (v) => v !== open && ontoggle(v)}>
  <summary><span class="chev" aria-hidden="true"><Icon name="chevronRight" /></span><span class="t">{t.title}</span></summary>
  <div class="answer">
    {#if t.warn}<div class="notice warn"><Icon name="alert" /><span>{@render rich(t.warn)}</span></div>{/if}
    {#if t.answer}<p>{@render rich(t.answer)}</p>{/if}
    {#if t.steps}
      <ol>
        {#each t.steps as s (s)}<li>{@render rich(s)}</li>{/each}
      </ol>
    {/if}
    {#if t.lines}
      <div class="lines">
        {#if t.linesIn}<p>{@render rich(t.linesIn)}</p>{/if}
        {#each t.lines as l (l.label)}
          {@const text = fill(l.text, vars)}
          <div>
            <span class="muted small">{fill(l.label, vars)}</span>
            <div class="line"><code>{#each breakable(text) as part, i (i)}{#if i}<wbr />{/if}{part}{/each}</code><CopyButton {text} what={fill(l.label, vars)} /></div>
          </div>
        {/each}
      </div>
    {/if}
    {#each t.notes ?? [] as n (n)}<p class="muted">{@render rich(n)}</p>{/each}
    {#if actions.length || t.tour}
      <div class="row wrap">
        {#each actions as a (a.label)}
          {#if a.href}
            <a class="btn sm" href={a.href} target={web(a.href) ? "_blank" : undefined} rel={web(a.href) ? "noreferrer" : undefined}>{a.label} <Icon name={web(a.href) ? "external" : "arrowRight"} size={14} /></a>
          {:else}
            <button class="btn sm" type="button" onclick={onsearch}><Icon name="search" size={14} /> {a.label}</button>
          {/if}
        {/each}
        {#if t.tour}<button class="btn sm ghost" type="button" onclick={() => startTour(t.tour!)} aria-label="Show me: {t.title}"><Icon name="playCircle" size={14} /> Show me</button>{/if}
      </div>
    {/if}
    {#if t.see}<p class="muted">See also: {#each t.see as id, i (id)}{i ? ", " : ""}<a href={helpHref(id)}>{helpTopic(id)?.title}</a>{/each}</p>{/if}
  </div>
</details>

<style>
  details {
    border-top: 1px solid var(--line);
    /* a link to the topic leaves this much above it */
    scroll-margin-top: 16px;
  }
  details:first-child {
    border-top: 0;
  }
  summary {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 8px 12px;
    cursor: pointer;
    list-style: none;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary:hover {
    background: var(--surface-2);
  }
  summary:focus-visible {
    outline-offset: -2px;
  }
  .chev {
    display: grid;
    flex: none;
    height: 22px;
    align-items: center;
    color: var(--muted);
    transition: transform var(--motion-mid) var(--ease-in-out);
  }
  details[open] .chev {
    transform: rotate(90deg);
  }
  details[open] .t {
    font-weight: 600;
  }
  .answer {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    max-width: 76ch;
    padding: 4px 16px 16px 36px;
    overflow-wrap: anywhere;
  }
  ol {
    display: grid;
    gap: 8px;
    margin: 0;
    padding-left: 20px;
  }
  li::marker {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  b {
    font-weight: 600;
  }
  /* code in a sentence must not push its line down */
  p code,
  li code {
    line-height: 1;
  }
  .lines {
    display: grid;
    gap: 8px;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .line code {
    flex: 1;
    min-width: 0;
    padding: 4px 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface-2);
    font-size: 12px;
    line-height: 20px;
  }
</style>

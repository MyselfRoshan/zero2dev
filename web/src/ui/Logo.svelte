<script lang="ts">
  import { MARK } from "../lib/mark";
  import { WORDMARK } from "../lib/wordmark";

  /** Height of the mark in pixels; the wordmark beside it is drawn to the same scale. */
  let { size = 26 }: { size?: number } = $props();

  // gradient ids have to be unique on the page
  const id = $props.id();
  const paint = (fill: string) => (MARK.gradients.some((g) => g[0] === fill) ? `url(#${id}-${fill})` : fill);
</script>

<!-- The mark takes the two logo colours of the accent; the wordmark takes the text colour. -->
<span class="logo" role="img" aria-label="Zero2Dev" style="--h: {size}px">
  <svg class="mark" viewBox={MARK.viewBox} aria-hidden="true">
    <defs>
      {#each MARK.gradients as [name, x1, y1, x2, y2, first, second] (name)}
        <linearGradient id="{id}-{name}" gradientUnits="userSpaceOnUse" {x1} {y1} {x2} {y2}>
          <stop style="stop-color: {first}" />
          <stop offset="1" style="stop-color: {second}" />
        </linearGradient>
      {/each}
    </defs>
    {#each MARK.faces as face (face.d)}
      <path d={face.d} style="fill: {paint(face.fill)}" />
    {/each}
  </svg>
  <svg class="wordmark" viewBox={WORDMARK.viewBox} aria-hidden="true">
    <path d={WORDMARK.zero} />
    <path class="two" d={WORDMARK.two} />
    <path d={WORDMARK.dev} />
  </svg>
</span>

<style>
  .logo {
    display: inline-flex;
    align-items: center;
    /* the gap on the brand sheet: 242 units beside a mark 1010 tall */
    gap: calc(var(--h) * 0.24);
    color: var(--text);
  }
  .mark,
  .wordmark {
    display: block;
    height: var(--h);
    width: auto;
  }
  .mark {
    aspect-ratio: 1146 / 1010;
  }
  .wordmark {
    aspect-ratio: 3648 / 1010;
    fill: currentColor;
  }
  .two {
    fill: var(--brand-two);
  }
</style>

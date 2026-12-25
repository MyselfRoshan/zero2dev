<script lang="ts">
  // Brand marks for runtime / service kinds. Like Icon.svelte, the data is bundled: no network
  // request at run time. "logos" icons carry their own colours; the Caddy mark is monochrome
  // (Simple Icons) and is tinted with Caddy's brand blue.
  import OfflineIcon from "@iconify/svelte/dist/OfflineIcon.svelte";
  import node from "@iconify-icons/logos/nodejs-icon";
  import php from "@iconify-icons/logos/php";
  import go from "@iconify-icons/logos/go";
  import java from "@iconify-icons/logos/java";
  import python from "@iconify-icons/logos/python";
  import rust from "@iconify-icons/logos/rust";
  import viteplus from "@iconify-icons/logos/vitejs";
  import apiclient from "@iconify-icons/lucide/send";
  import cloudflared from "@iconify-icons/lucide/cloud";
  import composer from "@iconify-icons/logos/composer";
  import nginx from "@iconify-icons/logos/nginx";
  import caddy from "@iconify-icons/simple-icons/caddy";
  import mariadb from "@iconify-icons/logos/mariadb-icon";
  import mysql from "@iconify-icons/logos/mysql-icon";
  import postgres from "@iconify-icons/logos/postgresql";
  import redis from "@iconify-icons/logos/redis";
  import vscode from "@iconify-icons/logos/visual-studio-code";
  import vscodium from "@iconify-icons/simple-icons/vscodium";
  import notepadpp from "@iconify-icons/simple-icons/notepadplusplus";
  import dbeaver from "@iconify-icons/simple-icons/dbeaver";
  import heidisql from "@iconify-icons/lucide/database-zap";
  import mailpit from "@iconify-icons/lucide/mail";
  import fallback from "@iconify-icons/lucide/package";
  import custom from "@iconify-icons/lucide/square-terminal";
  import type { IconifyIcon } from "@iconify/types";

  type Props = { kind: string; size?: number; label?: string };
  let { kind, size = 18, label }: Props = $props();

  const icons: Record<string, IconifyIcon> = {
    node, php, go, java, python, rust, composer, viteplus, cloudflared, bruno: apiclient, hoppscotch: apiclient, nginx, caddy, custom,
    mariadb, mysql, postgres, redis, mailpit, vscode, vscodium, notepadpp, heidisql, dbeaver,
  };
  // Monochrome marks get their brand colour (chosen to stay readable on light and dark backgrounds).
  // Rust's mark is black and MySQL's a dark teal: on a dark background both need a lighter one.
  const tint: Record<string, string> = {
    rust: "var(--text)",
    mysql: "light-dark(#00546b, #4f93c1)",
    caddy: "#1f88c0",
    vscodium: "#2f80ed",
    notepadpp: "#4a9c32",
    dbeaver: "#a0785a",
    heidisql: "#3f8fd2",
    mailpit: "var(--accent-text)", // a plain envelope (Mailpit has no published mark) in the theme accent
  };
  const icon = $derived(icons[kind] ?? fallback);
</script>

<span class="kind-icon" style:color={tint[kind]} style:width="{size}px" style:height="{size}px" data-kind-icon={kind}>
  <OfflineIcon
    {icon}
    width={size}
    height={size}
    role={label ? "img" : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : "true"}
  />
</span>

<style>
  .kind-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    vertical-align: middle;
  }
  .kind-icon[data-kind-icon="rust"],
  .kind-icon[data-kind-icon="mysql"] :global(path) {
    fill: currentColor;
  }
</style>

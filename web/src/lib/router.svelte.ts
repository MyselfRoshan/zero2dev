export type Route =
  | { name: "dashboard" }
  | { name: "services" }
  | { name: "service"; id: string }
  | { name: "serviceNew" }
  | { name: "serviceEdit"; id: string }
  | { name: "projects" }
  | { name: "projectNew" }
  | { name: "projectEdit"; id: string }
  | { name: "projectSnapshots"; id: string }
  | { name: "projectImport" }
  | { name: "create" }
  | { name: "runtimes" }
  | { name: "sites" }
  | { name: "environment" }
  | { name: "migrate" }
  | { name: "logs" }
  | { name: "settings" }
  | { name: "help" };

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, "").split("?")[0];
  const parts = path.split("/").filter(Boolean);
  switch (parts[0]) {
    case undefined:
    case "dashboard":
      return { name: "dashboard" };
    case "services":
      if (parts[1] === "new") return { name: "serviceNew" };
      if (parts[1] && parts[2] === "edit") return { name: "serviceEdit", id: decodeURIComponent(parts[1]) };
      return parts[1] ? { name: "service", id: decodeURIComponent(parts[1]) } : { name: "services" };
    case "projects":
      if (parts[1] === "new") return { name: "projectNew" };
      if (parts[1] === "import") return { name: "projectImport" };
      if (parts[1] && parts[2] === "edit") return { name: "projectEdit", id: decodeURIComponent(parts[1]) };
      if (parts[1] && parts[2] === "snapshots") return { name: "projectSnapshots", id: decodeURIComponent(parts[1]) };
      return { name: "projects" };
    case "create":
      return { name: "create" };
    case "runtimes":
      return { name: "runtimes" };
    case "sites":
      return { name: "sites" };
    case "migrate":
      return { name: "migrate" };
    case "environment":
      return { name: "environment" };
    case "logs":
      return { name: "logs" };
    case "settings":
      return { name: "settings" };
    case "help":
      return { name: "help" };
    default:
      return { name: "dashboard" };
  }
}

export const router = $state<{ route: Route }>({ route: parseHash(location.hash) });

// Guards run before publishing the route, so a rejected hash change keeps the form mounted.
const guards = new Set<(to: Route) => boolean>();
export function beforeNavigate(guard: (to: Route) => boolean): () => void {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}
let acceptedHash = location.hash;
window.addEventListener("hashchange", () => {
  const to = parseHash(location.hash);
  if ([...guards].some((guard) => !guard(to))) {
    history.replaceState(null, "", location.pathname + location.search + acceptedHash);
    return;
  }
  acceptedHash = location.hash;
  router.route = to;
});

/** The value of `?key=` in the hash, e.g. `#/services/svc_1/edit?back=list`. */
export function hashParam(key: string, hash: string = location.hash): string {
  const q = hash.split("?")[1] ?? "";
  return new URLSearchParams(q).get(key) ?? "";
}

export function navigate(path: string): void {
  location.hash = path;
}

/** True when the hash carries `?new` (used by quick links); the flag is removed after reading. */
export function consumeNewFlag(): boolean {
  return consumeFlag("new");
}

/** The same for any flag: `#/sites?addresses` opens the address settings. */
export function consumeFlag(name: string): boolean {
  const flag = new RegExp("\\?" + name + "\\b");
  if (!flag.test(location.hash)) return false;
  history.replaceState(null, "", location.pathname + location.search + location.hash.replace(flag, ""));
  return true;
}

/** The value of a parameter that asks for something once: `#/sites?share=<id>` opens that site's Share dialog.
 *  It is removed after reading; "" when it is not there. */
export function takeParam(name: string): string {
  const v = hashParam(name);
  if (v) history.replaceState(null, "", location.pathname + location.search + location.hash.replace(/\?.*$/, ""));
  return v;
}

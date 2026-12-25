import { ApiError, api } from "./api";
import { siteAction, siteNeeds, siteServer } from "./sites";
import {
  app,
  attempt,
  errMessage,
  lists,
  loadConnector,
  loadServices,
  loadSites,
  loadStatus,
  toast,
} from "./store.svelte";
import type { Service, Site } from "./types";
import { sitesBulkMessage, startAllMessage, stopAllMessage } from "./ux";

export { isActive, serviceUrl } from "./ux";

// The 202 body of start/stop/restart is a snapshot taken before the daemon's own
// `service.status` events, and a fast stop can deliver those events first. Applying the
// body would put a stale state back ("stopping" forever), so we refetch the list instead.
async function afterAction(r: unknown): Promise<void> {
  if (r) await loadServices();
}

export async function startService(s: Service): Promise<void> {
  await afterAction(await attempt(() => api.startService(s.id)));
}
export async function stopService(s: Service): Promise<void> {
  await afterAction(await attempt(() => api.stopService(s.id)));
}
/**
 * Starts every service that is not running (or those of one project) in one request. The daemon
 * does the ordering (databases before the apps that need them) and answers when they are up.
 * One summary toast; the Dashboard, the Services page and the project pages all use this.
 */
export async function startAll(projectId?: string): Promise<void> {
  const r = await attempt(() => api.startAllServices(projectId));
  if (!r) return;
  await loadServices();
  const m = startAllMessage(r);
  toast(m.kind, m.text);
}
/**
 * Stops every running service (or those of one project) in one request. The daemon does the
 * ordering (apps, then databases, then the site server) and answers when they are down.
 */
export async function stopAll(projectId?: string): Promise<void> {
  const r = await attempt(() => api.stopAllServices(projectId));
  if (!r) return;
  await loadServices();
  const m = stopAllMessage(r);
  toast(m.kind, m.text);
}
/**
 * Switches every site (or those of one project) on or off with one config write and one site
 * server restart, then tells the user how many changed.
 */
export async function setAllSites(on: boolean, projectId?: string): Promise<void> {
  const r = await attempt(() => (on ? api.enableAllSites(projectId) : api.disableAllSites(projectId)));
  if (!r) return;
  await loadSites();
  const m = sitesBulkMessage(r, on);
  toast(m.kind, m.text);
}
/** Starts what the sites wait for: the web server first, then their services, each once. */
async function startNeeded(sites: Site[]): Promise<boolean> {
  await loadServices(); // switching a site on can itself restart the web server
  const server = siteServer(app.settings);
  const needed = new Map<string, Service>();
  for (const s of sites) for (const svc of siteNeeds(s, lists.services, server)) needed.set(svc.id, svc);
  const inOrder = [...needed.values()].sort((a, b) => Number(b.kind === server) - Number(a.kind === server));
  let ok = true;
  for (const svc of inOrder) {
    const r = await attempt(() => api.startService(svc.id));
    await afterAction(r);
    ok &&= !!r;
  }
  return ok;
}
/** The Start of a site: switches it on and starts what it needs. */
export async function startSite(s: Site): Promise<void> {
  if (!s.enabled) {
    if (!(await attempt(() => api.enableSite(s.id)))) return;
    await loadSites();
  }
  if (await startNeeded([{ ...s, enabled: true }])) toast("success", `${s.name} started.`);
}
/** The Stop of a site: takes its address offline. Services keep running; they may serve other things. */
export async function stopSite(s: Site): Promise<void> {
  const r = await attempt(() => api.disableSite(s.id), `${s.name} stopped.`);
  if (r) await loadSites();
}
/** Start all on the sites: every site on with one restart of the web server, then what they need. */
export async function startAllSites(): Promise<void> {
  const server = siteServer(app.settings);
  const waiting = lists.sites.filter((s) => siteAction(s, lists.services, server) === "start").length;
  const r = await attempt(() => api.enableAllSites());
  if (!r) return;
  await loadSites();
  if (await startNeeded(lists.sites)) toast("success", `Started ${waiting === 1 ? "1 site" : `${waiting} sites`}.`);
}
/** A project's Start also switches its sites on, its Stop switches them off. */
export async function startProject(id: string): Promise<void> {
  await startAll(id);
  await loadSites();
}
/** With no service running only the sites are left to switch off, and the message then says that. */
export async function stopProject(id: string, running: number): Promise<void> {
  if (running > 0) await stopAll(id);
  else await setAllSites(false, id);
  await loadSites();
}
/** Ends the public address of a shared site; the panel under it goes with the tunnel.changed event. */
export async function stopSharing(s: Site): Promise<void> {
  await attempt(() => api.stopSharing(s.id).then(() => true), `${s.name} is not shared any more.`);
}
// The connector's answers are a snapshot taken before its own events, like a service's: read it again instead.
export async function startConnector(): Promise<void> {
  if (await attempt(() => api.startConnector())) await loadConnector();
}
export async function stopConnector(): Promise<void> {
  if (await attempt(() => api.stopConnector())) await loadConnector();
}
export async function setConnectorKeepOn(keepOn: boolean): Promise<void> {
  await attempt(() => api.setConnectorKeepOn(keepOn));
  await loadConnector(); // also after a failure: the checkbox shows what is saved
}
/** "" when the token was saved, else why not, to show beside the field. */
export async function saveTunnelToken(token: string): Promise<string> {
  try {
    await api.setTunnelToken(token);
  } catch (e) {
    return errMessage(e);
  }
  await loadConnector();
  toast("success", "Tunnel token saved.");
  return "";
}
export async function removeTunnelToken(): Promise<void> {
  if (await attempt(() => api.deleteTunnelToken(), "Tunnel token removed.")) await loadConnector();
}
/** "" when the API token was saved, else why not, to show beside the field. */
export async function saveApiToken(token: string): Promise<string> {
  try {
    await api.setApiToken(token);
  } catch (e) {
    return errMessage(e);
  }
  await loadConnector();
  toast("success", "API token saved.");
  return "";
}
/**
 * Removes the API token, and first what Zero2Dev made with it in Cloudflare; with `forget` nothing there is touched.
 * null when done. `canForget`: Cloudflare is what stood in the way, so forgetting is a way out.
 */
export async function removeApiToken(forget = false): Promise<{ why: string; canForget: boolean } | null> {
  try {
    await api.deleteApiToken(forget);
  } catch (e) {
    return { why: errMessage(e), canForget: e instanceof ApiError && e.status === 502 };
  }
  await Promise.all([loadConnector(), loadSites()]); // the sites may have lost their names
  toast("success", forget ? "API token forgotten." : "API token removed.");
  return null;
}
/** Gives a site its name on the user's domain, or takes it away with "". "" when done, else why not. */
export async function setSitePublic(s: Site, hostname: string): Promise<string> {
  try {
    await api.setSitePublic(s.id, hostname);
  } catch (e) {
    return errMessage(e);
  }
  await Promise.all([loadSites(), loadConnector()]); // with an API token the first name also brings the tunnel
  toast("success", hostname ? "Address saved." : `${s.name} has no address on your domain any more.`);
  return "";
}
/** Opens a console in the service's folder with the environment the service runs with. */
export async function openTerminal(s: Service): Promise<void> {
  await attempt(() => api.openTerminal(s.id), "Terminal opened.");
}
export async function restartService(s: Service): Promise<void> {
  await afterAction(await attempt(() => api.restartService(s.id)));
}
export async function deleteService(s: Service): Promise<boolean> {
  const ok = await attempt(async () => {
    await api.deleteService(s.id);
    return true;
  }, `${s.name} deleted.`);
  if (ok) {
    await loadServices();
    void loadStatus();
  }
  return !!ok;
}

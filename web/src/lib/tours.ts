// The in-app tutorials (Help). A tour is a list of steps; each step points at something on
// a page (a CSS selector, usually [data-tour=...]) and, when it can tell, finishes by itself
// once the thing really happened (the runtime is installed, the service runs).

export interface TourState {
  route: string; // location.hash
  runtimes: { kind: string }[];
  services: { id: string; kind: string; state: string }[];
  sites: { id: string }[];
  /** Whether an element matching the selector is on the page. */
  has: (selector: string) => boolean;
}

/** What existed when the step began, to tell "you just did it" from "it was there before". */
export interface TourBase {
  runtimes: number;
  services: number;
  sites: number;
  running: number;
  serviceIds: string[];
}

export interface TourStep {
  title: string;
  text: string;
  /** The page the step happens on (a hash prefix); the guide offers "Go there" elsewhere. */
  route?: string;
  /** What to highlight. The first visible match is used. */
  target?: string;
  /** Finished by itself when true; steps without it continue with Next. */
  done?: (s: TourState, base: TourBase) => boolean;
  /** Shown while waiting for `done`, e.g. "Waiting for the install to finish". */
  waiting?: string;
}

export interface Tour {
  id: string;
  title: string;
  summary: string;
  minutes: number;
  icon: string;
  steps: TourStep[];
}

const on = (prefix: string) => (s: TourState) => s.route.startsWith(prefix);
const running = (s: TourState) => s.services.filter((x) => x.state === "running").length;
const newServiceRunning = (s: TourState, b: TourBase) =>
  s.services.some((x) => x.state === "running" && !b.serviceIds.includes(x.id)) || running(s) > b.running;

const openServices: TourStep = {
  title: "Open Services",
  text: "Services are the apps Zero2Dev runs for you. Click Services in the sidebar.",
  target: '[data-tour="nav-services"]',
  done: on("#/services"),
};
const openRuntimes: TourStep = {
  title: "Open Runtimes",
  text: "Runtimes are the programs your apps run on, such as Node.js or PHP. Click Runtimes in the sidebar.",
  target: '[data-tour="nav-runtimes"]',
  done: on("#/runtimes"),
};
const newService: TourStep = {
  title: "Start a new service",
  text: "Press New service.",
  route: "#/services",
  target: '[data-tour="new-service"]',
  done: on("#/services/new"),
};
const createIt: TourStep = {
  title: "Create it",
  text: "Press Create service. Anything missing is pointed out next to its field.",
  route: "#/services/",
  target: '[data-tour="create-service"]',
  done: (s, b) => s.services.length > b.services,
  waiting: "Waiting for you to create the service",
};
const startIt: TourStep = {
  title: "Start it",
  text: "Press Start. The state turns to starting, then running once the app answers on its port.",
  route: "#/services",
  target: '[data-tour="start"]',
  done: newServiceRunning,
  waiting: "Waiting for a service to run",
};

function installStep(kind: string, label: string): TourStep {
  return {
    title: `Install ${label}`,
    text: `Press Install on ${label}. Zero2Dev downloads it from the publisher, checks it against the published checksum and puts it in its bin folder.`,
    route: "#/runtimes",
    target: `article[data-kind="${kind}"] [data-tour="rt-install"]`,
    done: (s) => s.runtimes.some((r) => r.kind === kind),
    waiting: `Waiting for ${label} to finish installing`,
  };
}

export const TOURS: Tour[] = [
  {
    id: "runtime",
    title: "Install a runtime",
    summary: "Download Node.js (or any runtime) into Zero2Dev's own folder, checked and ready to use.",
    minutes: 2,
    icon: "download",
    steps: [
      openRuntimes,
      installStep("node", "Node.js"),
      {
        title: "Done",
        text: "Node.js is installed. Services of type Node.js use it from now on. Manage adds other versions beside it, and says which one is the default.",
        route: "#/runtimes",
        target: 'article[data-kind="node"]',
      },
    ],
  },
  {
    id: "service",
    title: "Create a service",
    summary: "Run your app: choose what it is, point at its folder, check the command line and start it.",
    minutes: 3,
    icon: "services",
    steps: [
      openServices,
      newService,
      {
        title: "Choose what it is",
        text: "Pick the card for your app: Node.js, PHP, a database, or Custom command for anything else.",
        route: "#/services/new",
        target: '[data-tour="type-picker"]',
        done: (s) => s.has('[data-testid="chosen-type"]'),
      },
      {
        title: "Name and folder",
        text: "Give it a name and choose its project folder: the folder with your app's code. Browse... opens the Windows folder dialog. Then press Next.",
        route: "#/services/new",
        target: '[data-tour="basics"]',
      },
      {
        title: "Check what will run",
        text: "This panel shows the exact command Zero2Dev will run, updated as you change the settings. Settings start at values that work; change only what you need.",
        route: "#/services/new",
        target: '[data-tour="cmd-panel"]',
      },
      createIt,
      startIt,
      {
        title: "Done",
        text: "Your service runs. Open it to see its live output, its address and the exact command. Stop or restart it from the list or the dashboard.",
      },
    ],
  },
  {
    id: "site",
    title: "Give it a local domain",
    summary: "Open your app at shop.localhost instead of a port number, with HTTPS if you want it.",
    minutes: 2,
    icon: "sites",
    steps: [
      {
        title: "Open Sites",
        text: "Sites are addresses like shop.localhost. Click Sites in the sidebar.",
        target: '[data-tour="nav-sites"]',
        done: on("#/sites"),
      },
      {
        title: "Start a new site",
        text: "Press New site.",
        route: "#/sites",
        target: '[data-tour="new-site"]',
        done: (s) => s.has("#site-form"),
      },
      {
        title: "Say what it points to",
        text: "A service (its port is used), a port, or a folder of files. Choose the service you created, give the site a name, and the address is suggested.",
        route: "#/sites",
        target: '[data-tour="site-target"]',
      },
      {
        title: "Create it",
        text: "Press Create site. Zero2Dev writes the web server's configuration and reloads it.",
        route: "#/sites",
        target: '[data-tour="save-site"]',
        done: (s, b) => s.sites.length > b.sites,
        waiting: "Waiting for you to create the site",
      },
      {
        title: "Open it",
        text: "The address is in the list. Status says whether it can be opened; if not, it names what is in the way and has a Start button.",
        route: "#/sites",
        target: "tr[data-site] a",
      },
    ],
  },
  {
    id: "database",
    title: "Add a database",
    summary: "Install MariaDB, run it as a service with its data kept by Zero2Dev, and connect to it.",
    minutes: 4,
    icon: "database",
    steps: [
      openRuntimes,
      installStep("mariadb", "MariaDB"),
      { ...openServices, done: (s) => s.route.startsWith("#/services") },
      newService,
      {
        title: "Choose MariaDB",
        text: "Pick the MariaDB card. A database needs no project folder: Zero2Dev keeps its files in its own data folder, and the port is filled in.",
        route: "#/services/new",
        target: '[data-tour="type-picker"]',
        done: (s) => s.has('[data-testid="chosen-type"]'),
      },
      createIt,
      startIt,
      {
        title: "Connect to it",
        text: "Open the service: its page shows the host, port, user and a connection URL to copy. With HeidiSQL or DBeaver installed, Open in fills the connection in for you.",
        route: "#/services",
      },
    ],
  },
  {
    id: "editor",
    title: "Open a project in your editor",
    summary: "Install VS Code into Zero2Dev and open a service's folder in it with one click.",
    minutes: 2,
    icon: "external",
    steps: [
      openRuntimes,
      installStep("vscode", "VS Code"),
      {
        title: "Open a service",
        text: "Go to Services and click a service's name.",
        target: '[data-tour="nav-services"]',
        done: (s) => /^#\/services\/[^/?]+$/.test(s.route.split("?")[0]) && !s.route.startsWith("#/services/new"),
      },
      {
        title: "Open in VS Code",
        text: "Press Open in VS Code. Its settings and extensions are kept in Zero2Dev's data folder, apart from any VS Code you installed yourself.",
        target: '[data-testid="open-in"]',
      },
    ],
  },
  {
    id: "create",
    title: "Create a project",
    summary:
      "Start from a framework such as Laravel or Next.js: Zero2Dev installs what is missing and sets everything up.",
    minutes: 3,
    icon: "rocket",
    steps: [
      {
        title: "Open Projects",
        text: "New projects start from the Projects page. Click Projects in the sidebar.",
        target: '[data-tour="nav-projects"]',
        done: on("#/projects"),
      },
      {
        title: "Start from a framework",
        text: "Press New project from a framework.",
        route: "#/projects",
        target: '[data-tour="create-project"]',
        done: on("#/create"),
      },
      {
        title: "Choose a language and a framework",
        text: "Pick the language, then the framework. Each card says what it needs, such as PHP, Composer or a database.",
        route: "#/create",
        target: '[data-tour="create-framework"]',
      },
      {
        title: "Name and folder",
        text: "Give the project a name and choose the folder it goes in. The project gets its own folder inside it, named like the short name shown under the field.",
        route: "#/create",
        target: '[data-tour="create-name"]',
      },
      {
        title: "Read the plan",
        text: "What will happen is always on the right: what is installed first, the steps, and what is created. A problem, such as a folder that already exists, is shown here and stops Create until you fix it.",
        route: "#/create",
        target: '[data-tour="create-plan"]',
      },
      {
        title: "Create it",
        text: "Press Create project. Nothing outside the project folder and the Zero2Dev data folder is touched. A progress list follows each step.",
        route: "#/create",
        target: '[data-tour="create-go"]',
        done: (s, b) => s.services.length > b.services || s.sites.length > b.sites,
        waiting: "Waiting for the project to be created",
      },
      {
        title: "Done",
        text: "The project exists. Press Start the project to run its services, or open its site from the result.",
        route: "#/create",
        target: '[data-testid="create-result"]',
      },
    ],
  },
  {
    id: "tour",
    title: "A quick look around",
    summary: "One minute through every page, to see where things are.",
    minutes: 1,
    icon: "compass",
    steps: [
      {
        title: "Dashboard",
        text: "Your start page: what runs, what needs you with the button that fixes it, and one Start and Stop for each project.",
        route: "#/dashboard",
        target: '[data-tour="overview"]',
      },
      {
        title: "Search",
        text: "Press Ctrl+K on any page and type what you want: the name of a service, a page, or something to do, such as stop shop.",
        route: "#/dashboard",
        target: '[data-testid="palette-button"]',
      },
      {
        title: "Projects",
        text: "Services and sites that belong together, started and stopped as one.",
        route: "#/projects",
        target: '[data-tour="nav-projects"]',
      },
      {
        title: "Services",
        text: "Your apps and databases. Start, stop and open each one; its page has the live output.",
        route: "#/services",
        target: '[data-tour="nav-services"]',
      },
      {
        title: "Sites",
        text: "Local addresses like shop.localhost, served by Caddy or nginx. Ports, endings and HTTPS are under Address settings.",
        route: "#/sites",
        target: '[data-tour="nav-sites"]',
      },
      {
        title: "Logs",
        text: "The output of every service in one place, filterable.",
        route: "#/logs",
        target: '[data-tour="nav-logs"]',
      },
      {
        title: "Runtimes",
        text: "The programs your services run on. Install versions side by side; one per type is the default.",
        route: "#/runtimes",
        target: '[data-tour="nav-runtimes"]',
      },
      {
        title: "Settings",
        text: "The download proxy, startup, where your data lives and the access token. The theme and the accent colour are behind the button at the right end of the top bar.",
        route: "#/settings",
        target: '[data-tour="nav-settings"]',
      },
      {
        title: "Help",
        text: "Type what you want to do, or what does not work, and read how. The tutorials are here too.",
        route: "#/help",
        target: '[data-tour="nav-help"]',
      },
    ],
  },
];

export function tourById(id: string): Tour | undefined {
  return TOURS.find((t) => t.id === id);
}

export function baseOf(s: Pick<TourState, "runtimes" | "services" | "sites">): TourBase {
  return {
    runtimes: s.runtimes.length,
    services: s.services.length,
    sites: s.sites.length,
    running: s.services.filter((x) => x.state === "running").length,
    serviceIds: s.services.map((x) => x.id),
  };
}

/** Whether the guide is on the step's page (routes are hash prefixes). */
export function onStepPage(step: TourStep, route: string): boolean {
  return !step.route || route.startsWith(step.route);
}

/** The setup checklist on the dashboard maps to these tours. */
export const SETUP_TOUR: Record<string, string> = { runtime: "runtime", service: "service", site: "site" };

// ---- progress, kept in localStorage so a reload continues the tour ----

export interface TourProgress {
  id: string;
  step: number;
  base: TourBase;
}

const PROGRESS = "zero2dev.tour";
const DONE = "zero2dev.tours.done";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function read<T>(st: Store | undefined, key: string, fallback: T): T {
  try {
    const v = st?.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(st: Store | undefined, key: string, v: unknown): void {
  try {
    if (v === null) st?.removeItem(key);
    else st?.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable: progress lasts for this page */
  }
}

export function loadProgress(st: Store | undefined = globalThis.localStorage): TourProgress | null {
  const p = read<TourProgress | null>(st, PROGRESS, null);
  const t = p && tourById(p.id);
  if (!p || !t || typeof p.step !== "number" || p.step < 0 || p.step >= t.steps.length || !p.base) return null;
  return p;
}
export function saveProgress(p: TourProgress | null, st: Store | undefined = globalThis.localStorage): void {
  write(st, PROGRESS, p);
}
export function completedTours(st: Store | undefined = globalThis.localStorage): string[] {
  const d = read<unknown>(st, DONE, []);
  return Array.isArray(d) ? d.filter((x): x is string => typeof x === "string") : [];
}
export function markCompleted(id: string, st: Store | undefined = globalThis.localStorage): string[] {
  const d = [...new Set([...completedTours(st), id])];
  write(st, DONE, d);
  return d;
}

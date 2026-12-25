// The pages of the dashboard, in menu order. The sidebar (App.svelte) and the search (palette.ts)
// read the same list, so a page is added in one place.

export interface NavItem {
  name: string;
  href: string;
  label: string;
  icon: string;
  /** Other words people look for this page with (search only). */
  words: string;
}

export interface NavGroup {
  id: "work" | "setup" | "app";
  /** Shown above the group; the daily pages need none. */
  title?: string;
  items: NavItem[];
}

/** What you use every day, what you set up once in a while, and the program itself. */
export const NAV: NavGroup[] = [
  {
    id: "work",
    items: [
      {
        name: "dashboard",
        href: "#/dashboard",
        label: "Dashboard",
        icon: "dashboard",
        words: "home overview status start",
      },
      {
        name: "projects",
        href: "#/projects",
        label: "Projects",
        icon: "projects",
        words: "stack group snapshots export",
      },
      {
        name: "services",
        href: "#/services",
        label: "Services",
        icon: "services",
        words: "apps databases processes ports",
      },
      {
        name: "sites",
        href: "#/sites",
        label: "Sites",
        icon: "sites",
        words: "domains addresses localhost test https ports share public",
      },
      { name: "logs", href: "#/logs", label: "Logs", icon: "logs", words: "output errors console" },
    ],
  },
  {
    id: "setup",
    title: "Set up",
    items: [
      {
        name: "runtimes",
        href: "#/runtimes",
        label: "Runtimes",
        icon: "runtimes",
        words: "install versions languages databases editors tools",
      },
      {
        name: "environment",
        href: "#/environment",
        label: "Environment",
        icon: "variable",
        words: "path variables terminal shims activate java_home goroot gobin",
      },
      {
        name: "migrate",
        href: "#/migrate",
        label: "Import from this PC",
        icon: "import",
        words: "migrate copy move adopt editors settings caches",
      },
    ],
  },
  {
    id: "app",
    items: [
      {
        name: "settings",
        href: "#/settings",
        label: "Settings",
        icon: "settings",
        words: "download proxy startup token access data folder version",
      },
      { name: "help", href: "#/help", label: "Help", icon: "help", words: "tutorials guide problems how" },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV.flatMap((g) => g.items);

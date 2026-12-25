// The screenshots of docs/USAGE.md, taken against the mock daemon by walking through the guide.
//
//   pnpm run build
//   NODE_PATH=<playwright>/node_modules node e2e/guide-screenshots.mjs
//
// It writes docs/screenshots/<name>.png (1280x800, light). Run it after a change that shows in the guide.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const PORT = Number(process.env.E2E_PORT) || 7103;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.resolve(import.meta.dirname, "../../docs/screenshots");

if (!fs.existsSync(path.resolve(import.meta.dirname, "../../internal/webui/dist/index.html")))
  throw new Error("build the dashboard first: pnpm run build");
const mock = spawn(process.execPath, [path.resolve(import.meta.dirname, "../mock/server.mjs")], {
  env: { ...process.env, MOCK_PORT: String(PORT), MOCK_EMPTY: "1" },
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((resolve) => mock.stdout.once("data", resolve));

let browser;
try {
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
  context.setDefaultTimeout(15000);
  const page = await context.newPage();

  const dialog = page.getByRole("dialog");
  const card = (kind) => page.locator(`article[data-kind="${kind}"]`);
  const version = (kind, v) => card(kind).locator(`li[data-version="${v}"]`);
  const expand = async (kind) => {
    const toggle = card(kind).locator("button.toggle");
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  };
  async function install(kind, id) {
    await expand(kind);
    await card(kind)
      .getByLabel(/^Install (a|another) version$/)
      .selectOption(id);
    await card(kind).getByRole("button", { name: "Install", exact: true }).click();
  }
  const top = () => page.evaluate(() => document.querySelector("#main")?.scrollTo(0, 0));
  const scrollTo = (locator) => locator.evaluate((el) => el.scrollIntoView({ block: "center" }));
  /** Messages in the corner go away by themselves: they are not part of a picture. */
  async function shot(name) {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(6500);
    await page.screenshot({ path: path.join(OUT, name + ".png") });
    console.log(name);
  }

  await page.goto(BASE + "/");
  await page.getByRole("heading", { name: /Open Zero2Dev from the daemon/ }).waitFor();
  await shot("01-first-run");

  await page.goto(BASE + "/#token=devtoken");
  await page.getByRole("heading", { name: "Get started" }).waitFor();
  await shot("02-dashboard-empty");

  // runtimes: the list, then versions side by side
  await page.goto(BASE + "/#/runtimes");
  await page.getByText(/Version lists checked/).waitFor();
  await page.getByRole("button", { name: "Check for new versions" }).click();
  await page.getByText("2 new versions found").waitFor();
  await shot("03-runtimes");

  await install("nginx", "nginx-1.26.2");
  await dialog.getByText(/does not publish a checksum for this download/).waitFor();
  await shot("13-nginx-unverified-confirm");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await install("php", "php-8.4.1");
  await version("php", "8.4.1").waitFor();
  await expand("php");
  await scrollTo(card("php"));
  await shot("12-runtimes-versions");

  await install("php", "php-7.1.33");
  await dialog.getByRole("button", { name: "Install anyway" }).waitFor();
  await shot("14-php-old-unverified");
  await dialog.getByRole("button", { name: "Install anyway" }).click();
  await version("php", "7.1.33").waitFor();
  await expand("php");
  await scrollTo(card("php"));
  await shot("15-php-two-versions");

  await version("php", "7.1.33").getByRole("button", { name: "Make PHP 7.1.33 the default" }).click();
  await version("php", "7.1.33").getByTestId("default-badge").waitFor();
  await expand("php");
  await version("php", "8.4.1").getByRole("button", { name: "Make PHP 8.4.1 the default" }).click();
  await version("php", "8.4.1").getByTestId("default-badge").waitFor();
  await expand("php");
  await scrollTo(card("php"));
  await shot("16-php-default-changed");

  await install("node", "node-26.13.1");
  await version("node", "26.13.1").waitFor();

  // services
  await page.goto(BASE + "/#/services/new");
  await page.getByRole("radio", { name: "PHP", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Shop web");
  await page.getByLabel("Project folder", { exact: true }).fill("C:\\work\\shop");
  await top();
  await shot("04-service-form");

  await page.goto(BASE + "/#/services/new");
  await page.reload();
  await page.getByRole("radio", { name: "Node.js", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("Demo API");
  await page.getByLabel("Script", { exact: true }).fill("server.js");
  await page.getByLabel("Project folder", { exact: true }).fill("C:\\work\\demo");
  await page.locator("#main").getByLabel("Port").fill("3100");
  await page.getByRole("button", { name: "Create service" }).click();
  // a new service opens on its own page
  await page.getByRole("heading", { level: 1, name: /Demo API/ }).waitFor();
  const row = page.locator('tr[data-service="Demo API"]');
  await page.goto(BASE + "/#/services");
  await row.waitFor();
  await shot("05-services-list");

  await row
    .getByRole("button", { name: /^Start/ })
    .first()
    .click();
  await row.getByRole("link", { name: "Demo API", exact: true }).click();
  await page
    .getByRole("log")
    .getByText(/listening/)
    .first()
    .waitFor();
  await shot("06-service-running-logs");

  // sites: Caddy is installed, its service is not started
  await page.goto(BASE + "/#/runtimes");
  await page.getByText(/Version lists checked/).waitFor();
  await install("caddy", "caddy-2.8.4");
  await version("caddy", "2.8.4").waitFor();

  await page.goto(BASE + "/#/sites");
  await page.getByRole("button", { name: "New site" }).first().click();
  await page.getByLabel("Name", { exact: true }).fill("Demo");
  await page.getByRole("combobox", { name: /^Service/ }).selectOption({ label: "Demo API (:3100)" });
  await shot("07-site-form");
  await page.getByRole("button", { name: "Create site" }).click();
  await page.locator('tr[data-site="demo.localhost"]').waitFor();
  await shot("08-sites-list");

  await page.goto(BASE + "/#/logs");
  await page
    .getByRole("log")
    .getByText(/listening/)
    .first()
    .waitFor();
  await shot("09-logs");

  await page.goto(BASE + "/#/settings");
  await page.getByLabel("Download proxy").fill("http://proxy.company.com:8080");
  await shot("10-settings");
} finally {
  try {
    await browser?.close();
  } finally {
    mock.kill();
  }
}

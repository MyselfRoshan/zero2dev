// e2e steps for ports 80 and 443 (0.0.7, stage 1), run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// The mock's first look at port 80 finds IIS holding it (as on many PCs); the second finds it stopped.
export default async function steps({ page, BASE, step, apiCall, assert }) {
  await step("ports: 80 and 443 are checked, the holder is named, and sites then open without a port", async () => {
    const before = await apiCall("GET", "/api/settings");
    const dialog = page.getByTestId("address-settings");
    const save = page.getByRole("button", { name: "Save", exact: true });
    await page.goto(BASE + "/#/sites");
    await page.getByTestId("address-button").click();
    await dialog.waitFor();
    // picking "no port number" asks who holds 80 and 443; Save waits until they can be used
    await dialog.getByRole("radio", { name: /Without a port number/ }).check();
    const report = page.getByTestId("std-ports-report");
    await report.getByText("Port 80", { exact: true }).waitFor();
    await report
      .getByTestId("std-ports-holder")
      .getByText(/Internet Information Services \(IIS\) \(process 4\)/)
      .waitFor();
    await report.getByText(/net stop w3svc/).waitFor();
    assert.ok(await save.isDisabled(), "a port is in use");
    // the user stops IIS and checks again
    await page.getByTestId("std-ports-check").click();
    await page.getByTestId("std-ports-ready").waitFor();

    // Returning to 80/443 through the custom fields must ask again and wait for the new result.
    await dialog.getByRole("radio", { name: /With a port number/ }).check();
    await dialog.getByRole("radio", { name: /Custom ports/ }).check();
    const portsRoute = /\/api\/sites\/ports\?http=80&https=443$/;
    let release;
    const pending = new Promise((resolve) => (release = resolve));
    const hold = async (route) => {
      await pending;
      await route.continue();
    };
    await page.route(portsRoute, hold);
    try {
      await dialog.getByLabel("HTTP port", { exact: true }).fill("080");
      await dialog.getByLabel("HTTPS port", { exact: true }).fill("443");
      await dialog.getByText("Checking ports 80 and 443...").waitFor();
      assert.ok(await save.isDisabled(), "the earlier ready result cannot enable Save during a new check");
      release();
      await page.getByTestId("std-ports-ready").waitFor();
    } finally {
      release();
      await page.unrouteAll({ behavior: "wait" });
    }
    await save.click();
    await page.getByText("Address settings saved.").waitFor();
    assert.equal((await apiCall("GET", "/api/settings")).proxyHttpPort, 80);
    const site = await apiCall("POST", "/api/sites", {
      name: "Std ports",
      domain: "std-ports.localhost",
      type: "proxy",
      upstreamPort: 3000,
    });
    assert.equal(site.url, "http://std-ports.localhost", "no :80 in the address");
    const https = await apiCall("PUT", `/api/sites/${site.id}`, {
      name: "Std ports",
      domain: "std-ports.localhost",
      type: "proxy",
      upstreamPort: 3000,
      https: true,
    });
    assert.equal(https.url, "https://std-ports.localhost", "no :443 either");
    // and back to addresses with a port number
    await page.getByTestId("address-button").click();
    assert.ok(await dialog.getByRole("radio", { name: /Without a port number/ }).isChecked());
    await dialog.getByRole("radio", { name: /With a port number/ }).check();
    await save.click();
    await dialog.waitFor({ state: "detached" });
    assert.equal((await apiCall("GET", "/api/settings")).proxyHttpPort, 8080);
    await apiCall("PUT", "/api/settings", {
      proxyHttpPort: before.proxyHttpPort,
      proxyHttpsPort: before.proxyHttpsPort,
    });
    await apiCall("DELETE", `/api/sites/${site.id}`);
    await page.reload();
  });

  await step("ports: the API refuses bad ports", async () => {
    for (const q of ["?http=0&https=443", "?http=80&https=80", "?http=abc"]) {
      const r = await apiCall("GET", "/api/sites/ports" + q);
      assert.ok(r.error, q + " should be refused");
    }
  });
}

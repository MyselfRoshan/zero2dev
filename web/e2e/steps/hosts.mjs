// e2e steps for hosts-file domains (0.0.7, stage 2), run by smoke.mjs against the mock (before the final checks).
//   export default async function steps(t)
// The mock plays Windows: turning it on "grants" access to the hosts file, the block follows the enabled sites that are
// not *.localhost, Undo takes the lines and the access back.
export default async function steps({ page, BASE, step, apiCall, assert }) {
  await step(
    "hosts: a .test site says it needs a hosts line; turning Domains on writes it, Undo takes it away",
    async () => {
      const site = await apiCall("POST", "/api/sites", {
        name: "Hosts shop",
        domain: "hosts-shop.test",
        type: "proxy",
        upstreamPort: 3000,
      });
      const local = await apiCall("POST", "/api/sites", {
        name: "Hosts local",
        domain: "hosts-local.localhost",
        type: "proxy",
        upstreamPort: 3001,
      });
      await page.goto(BASE + "/#/sites");
      const row = page.locator('tr[data-site="hosts-shop.test"]');
      await row.waitFor();
      await row.getByTestId("needs-hosts").waitFor();
      assert.equal(
        await page.locator('tr[data-site="hosts-local.localhost"]').getByTestId("needs-hosts").count(),
        0,
        ".localhost needs no line",
      );

      // the row leads to the part of the address settings that adds the line, with the focus on its button
      await row.getByText("Not in the hosts file").first().waitFor();
      await row.getByTestId("needs-hosts").getByRole("button", { name: "Add the line" }).click();
      await page.getByTestId("hosts-card").waitFor();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-testid")), "hosts-on-btn");
      await page.getByText("What does this change on my PC?").click();
      await page
        .getByTestId("hosts-explain")
        .getByText(/one\s+Windows prompt/i)
        .waitFor();
      await page.getByTestId("hosts-explain").getByText(/Undo/).waitFor();
      await page.getByTestId("hosts-on-btn").click();
      const on = page.getByTestId("hosts-on");
      await on.waitFor();
      await on.getByText("127.0.0.1 hosts-shop.test").waitFor();
      assert.equal(await on.getByText("hosts-local.localhost").count(), 0, "no line for a .localhost site");
      let st = await apiCall("GET", "/api/hosts");
      assert.deepEqual(st.entries, ["hosts-shop.test"]);
      assert.equal(st.enabled, true);
      assert.equal(st.writable, true);
      // saving settings (which sends hostsEnabled back) leaves it on
      const cur = await apiCall("GET", "/api/settings");
      assert.equal(cur.hostsEnabled, true);

      // it acted at once: there is nothing to save, and nothing that Cancel could undo
      assert.equal(await page.getByRole("button", { name: "Save", exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole("button", { name: "Cancel" }).count(), 0);
      // the Sites page has no hint any more
      await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
      await page.locator('tr[data-site="hosts-shop.test"]').waitFor();
      assert.equal(await page.getByTestId("needs-hosts").count(), 0);

      // a new .test site is added to the lines at once
      const api2 = await apiCall("POST", "/api/sites", {
        name: "Hosts api",
        domain: "api.hosts-shop.test",
        type: "proxy",
        upstreamPort: 3002,
      });
      st = await apiCall("GET", "/api/hosts");
      assert.deepEqual(st.wanted, ["api.hosts-shop.test", "hosts-shop.test"]);
      // and it is not told that its line is missing
      const row2 = page.locator('tr[data-site="api.hosts-shop.test"]');
      await row2.waitFor();
      await page.waitForTimeout(300);
      assert.equal(await row2.getByTestId("needs-hosts").count(), 0, "the line of a new site is there");

      // Undo
      await page.getByTestId("address-button").click();
      await page.getByTestId("hosts-off").click();
      await page.getByTestId("hosts-on-btn").waitFor();
      await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last().click();
      st = await apiCall("GET", "/api/hosts");
      assert.equal(st.enabled, false);
      assert.equal(st.writable, false, "the access is taken back");
      assert.deepEqual(st.entries, []);

      for (const s of [site, local, api2]) await apiCall("DELETE", `/api/sites/${s.id}`);
      await page.reload();
    },
  );
}

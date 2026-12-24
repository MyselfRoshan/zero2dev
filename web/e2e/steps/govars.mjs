// e2e steps for the Go folder variables (0.0.7): GOBIN is one click on the Environment page and stands for
// the folder where `go install` puts programs (data\\go\\path\\bin), not for Go's install folder.
export default async function steps({ page, BASE, step, apiCall, assert }) {
  await step("environment: GOBIN is offered for the default Go and points at data\\go\\path\\bin", async () => {
    const had = (await apiCall("GET", "/api/runtimes")).some((r) => r.kind === "go");
    const go = had
      ? null
      : await apiCall("POST", "/api/runtimes/register", {
          kind: "go",
          binary: "C:\\tools\\go\\bin\\go.exe",
          version: "1.24.0",
        });
    const before = (await apiCall("GET", "/api/environment")).config;
    await page.goto(BASE + "/#/environment");
    await page.reload(); // the runtime list is read again
    await page.getByTestId("env-vars-card").waitFor();
    await page
      .getByTestId("env-var-suggest")
      .filter({ hasText: /GOBIN \(/ })
      .click();
    const row = page.getByTestId("env-var-row").filter({ hasText: "GOBIN" });
    await row.getByText("D:\\zero2dev\\bin\\data\\go\\path\\bin", { exact: true }).waitFor();
    await page.getByRole("button", { name: /^Apply \d+ changes?$/ }).click();
    await page.getByTestId("env-result").waitFor();
    const env = await apiCall("GET", "/api/environment");
    const v = env.report.vars.find((x) => x.name === "GOBIN");
    assert.equal(
      v.value,
      "D:\\zero2dev\\bin\\data\\go\\path\\bin",
      "the daemon resolves it to the Zero2Dev tools folder",
    );
    // put the list back the way it was
    await apiCall("PUT", "/api/environment", { path: before.path, vars: before.vars, nodeFrom: before.nodeFrom ?? "" });
    if (go?.id) await apiCall("DELETE", `/api/runtimes/${go.id}`);
    await page.reload();
  });
}

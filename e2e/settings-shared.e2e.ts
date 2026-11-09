import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { LOCAL_SIDECAR_CONNECTION_ID } from "@marinara-engine/shared";
import { mockLoopbackAccess, seedUIState } from "./ui-state-fixture.js";
import { SETTINGS_SEARCHABLE_CONTROLS } from "../packages/client/src/lib/settings-registry.js";

const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

async function openSheet(page: Page, shortcut = "Control+k") {
  await page.keyboard.press(shortcut);
  const dialog = page.locator('[data-component="GlobalOmnibar"]');
  await dialog.getByRole("button", { name: "Search and Professor Mari settings", exact: true }).click();
  const sheet = dialog.locator('[data-component="GlobalOmnibar.Settings"]');
  await expect(sheet.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  return sheet;
}

async function closeSheet(page: Page) {
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-component="GlobalOmnibar.Settings"]')).toHaveCount(0);
  await page.locator('[data-component="GlobalOmnibar"]').getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator('[data-component="GlobalOmnibar"]')).toHaveCount(0);
}

async function inventory(root: Locator) {
  return root.locator('[id^="settings-control-"], [id^="omnibar-setting-"]').evaluateAll((rows) =>
    rows.map((row) => ({
      id: row.id.replace(/^(settings-control-|omnibar-setting-)/, ""),
      controls: Array.from(row.querySelectorAll("input, select, button"))
        .filter((control) => !control.matches("button.cursor-help"))
        .map((control) => ({
          tag: control.tagName,
          type: control.getAttribute("type"),
          text: control.tagName === "BUTTON" ? control.textContent : null,
          min: control.getAttribute("min"),
          max: control.getAttribute("max"),
          step: control.getAttribute("step"),
          options:
            control instanceof HTMLSelectElement
              ? Array.from(control.options).map((o) => ({ value: o.value, label: o.text }))
              : null,
        })),
    })),
  );
}

test.beforeEach(async ({ page }) => {
  await mockLoopbackAccess(page);
  await seedUIState(page, {
    hasCompletedOnboarding: true,
    sidebarOpen: false,
    rightPanelOpen: true,
    rightPanel: "settings",
    settingsTab: "general",
    omnibarAsideEnabled: false,
  });
  await page.addInitScript((value) => localStorage.setItem("marinara:whats-new:seen-version", value), version);
  await page.route("**/api/app-settings/ui", (route) => route.fulfill({ json: { value: "" } }));
  await page.route("**/api/connection-accounts", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/app-settings/feature-model-connections", (route) =>
    route.fulfill({ json: { mariConnectionId: "language", omnibarAsideConnectionId: LOCAL_SIDECAR_CONNECTION_ID } }),
  );
  await page.route("**/api/connections", (route) =>
    route.fulfill({
      json: [
        {
          id: "language",
          name: "Language fixture",
          provider: "openai",
          model: "fixture",
          isDefault: "true",
          defaultForAgents: "false",
        },
        { id: "image", name: "Image fixture", provider: "image_generation" },
      ],
    }),
  );
  await page.route("**/api/professor-mari/workspace/permissions-mode", (route) =>
    route.fulfill({ json: { mode: "auto" } }),
  );
  await page.route("**/api/professor-mari/workspace/skill-gate", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/professor-mari/workspace/status*", (route) =>
    route.fulfill({ json: { runtimeSelected: "pi", runtimeActive: "pi", pendingApprovals: [] } }),
  );
  await page.goto("/");
  await page.locator("#settings-topic-omnibar").click();
  await expect(page.locator('[data-component="Settings.SearchAndMari"]')).toBeVisible();
});

test("General and the Search/Mari window retain the same unique controls and choices", async ({ page }) => {
  const inline = page.locator('[data-component="Settings.SearchAndMari"]');
  const before = await inventory(inline);
  for (const control of SETTINGS_SEARCHABLE_CONTROLS.filter((c) => c.sectionId === "omnibar"))
    await expect(inline.locator("#settings-control-" + control.id)).toHaveCount(1);
  await expect(inline.locator("#settings-control-mari-skill-gate")).toHaveCount(1);
  const sheet = await openSheet(page);
  expect(await inventory(sheet)).toEqual(before);
  const duplicates = await page.locator("[id]").evaluateAll((elements) => {
    const ids = elements.map((el) => el.id);
    return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
  });
  expect(duplicates).toEqual([]);
  await closeSheet(page);
  await page.getByRole("button", { name: "Back to topics", exact: true }).click();
  await page.getByRole("button", { name: "All settings", exact: true }).click();
  await expect(inline).toBeVisible();
  await expect(page.locator('[data-component="GlobalOmnibar"]')).toHaveCount(0);
});

test("General uses Settings controls and help without hiding required status", async ({ page }, testInfo) => {
  const inline = page.locator('[data-component="Settings.SearchAndMari"]');
  await expect(inline.locator(".mari-settings-section")).toHaveCount(7);
  await expect(inline.locator(".omnibar-settings-menu__description")).toHaveCount(0);
  const suggestions = inline.locator("#settings-control-omnibar-suggestions");
  await expect(suggestions.locator("[data-settings-switch-track]")).toHaveCount(1);
  const checked = await suggestions.locator("input").isChecked();
  await suggestions.getByRole("button").click();
  await expect(page.getByText("Offers Professor Mari's help while you edit a field.", { exact: true })).toBeVisible();
  await expect(suggestions.locator("input")).toBeChecked({ checked });
  await page.keyboard.press("Escape");
  await expect(page.getByText("Offers Professor Mari's help while you edit a field.", { exact: true })).toHaveCount(0);
  await expect(inline).toBeVisible();
  await expect(inline.getByLabel("Permissions mode", { exact: true })).toHaveValue("auto");
  await expect(inline.getByLabel("Runtime", { exact: true })).toHaveValue("pi");
  await page.screenshot({ path: testInfo.outputPath("general-search-mari.png") });
  await inline.locator("#settings-control-quick-answers label").first().click();
  await expect(
    inline.getByText("Download a local model or choose a connection to enable quick answers."),
  ).toBeVisible();
  await page.route("**/api/professor-mari/workspace/status*", (route) =>
    route.fulfill({ json: { runtimeSelected: "pi", runtimeActive: "classic", pendingApprovals: [] } }),
  );
  const sheet = await openSheet(page);
  await expect(sheet.locator(".omnibar-settings-menu__description").first()).toBeVisible();
  await closeSheet(page);
  await expect(
    inline.getByText("This provider cannot run Pi, so Professor Mari uses Classic.", { exact: true }),
  ).toBeVisible();
});

test("Edits are shared through General, Search and Mari and inline Tab leaves the settings rows", async ({
  page,
  isMobile,
}) => {
  const inline = page.locator('[data-component="Settings.SearchAndMari"]');
  const suggestions = inline.locator("#settings-control-omnibar-suggestions input");
  const original = await suggestions.isChecked();
  await inline.locator("#settings-control-omnibar-suggestions label").first().click();
  const searchSheet = await openSheet(page);
  await expect(searchSheet.locator("#omnibar-setting-omnibar-suggestions input")).toBeChecked({ checked: !original });
  await searchSheet.locator("#omnibar-setting-omnibar-suggestions input").setChecked(original);
  await closeSheet(page);
  await expect(suggestions).toBeChecked({ checked: original });
  const mariSheet = await openSheet(page, "Control+j");
  await expect(mariSheet.locator("#omnibar-setting-omnibar-suggestions input")).toBeChecked({ checked: original });
  await closeSheet(page);
  const quick = inline.locator("#settings-control-quick-answers input");
  await inline.locator("#settings-control-quick-answers label").first().click();
  await expect(quick).toBeChecked();
  const model = inline.locator("#settings-control-quick-answer-model button[aria-haspopup='dialog']");
  await expect(model).toBeEnabled();
  await model.click();
  const picker = page.getByRole("dialog", { name: "Model for Search", exact: true });
  await expect(picker).toBeVisible();
  if (isMobile) await picker.getByRole("button", { name: "All connections", exact: true }).click();
  await expect(picker.getByText("Same as Prof. Mari (Language fixture)", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toBeHidden();
  const direct = await openSheet(page);
  await direct.locator("#omnibar-setting-quick-answer-model button[aria-haspopup='dialog']").click();
  const directPicker = page.getByRole("dialog", { name: "Model for Search", exact: true });
  await directPicker.getByRole("button", { name: "Close Model for Search", exact: true }).click();
  await expect(directPicker).toBeHidden();
  await closeSheet(page);
  await inline.locator("#settings-control-quick-answers label").first().click();
  await expect(quick).not.toBeChecked();
  await page.getByRole("button", { name: "All settings", exact: true }).focus();
  await page.keyboard.press("Tab");
  const help = inline.locator("#settings-control-omnibar-suggestions button");
  await expect(help).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(suggestions).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(help).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "All settings", exact: true })).toBeFocused();
});

test("Server settings refresh between entry points and failed writes keep their rollback", async ({ page }) => {
  let mode = "auto",
    runtime = "pi",
    enabled = true,
    fail = false;
  await page.route("**/api/professor-mari/workspace/permissions-mode", (route) => {
    if (route.request().method() === "PUT") {
      if (fail) return route.fulfill({ status: 500, json: { error: "Fixture failure" } });
      mode = route.request().postDataJSON().mode;
    }
    return route.fulfill({ json: { mode } });
  });
  await page.route("**/api/professor-mari/workspace/skill-gate", (route) => {
    if (route.request().method() === "PUT") enabled = route.request().postDataJSON().enabled;
    return route.fulfill({ json: { enabled } });
  });
  await page.route("**/api/professor-mari/workspace/runtime", (route) => {
    runtime = route.request().postDataJSON().runtime;
    return route.fulfill({ json: { runtime } });
  });
  await page.route("**/api/professor-mari/workspace/status*", (route) =>
    route.fulfill({ json: { runtimeSelected: runtime, runtimeActive: runtime, pendingApprovals: [] } }),
  );
  const sheet = await openSheet(page);
  const select = sheet.locator("#omnibar-setting-mari-permissions-mode select");
  const next = await select
    .locator("option")
    .evaluateAll((options) => (options as HTMLOptionElement[]).find((o) => o.value !== "auto")!.value);
  await select.selectOption(next);
  await expect.poll(() => mode).toBe(next);
  await sheet.locator("#omnibar-setting-mari-skill-gate input").uncheck();
  await expect.poll(() => enabled).toBe(false);
  await sheet.locator("#omnibar-setting-mari-runtime select").selectOption("classic");
  await expect.poll(() => runtime).toBe("classic");
  await closeSheet(page);
  const inline = page.locator('[data-component="Settings.SearchAndMari"]');
  const inlineMode = inline.locator("#settings-control-mari-permissions-mode select");
  await expect(inlineMode).toHaveValue(next);
  await expect(inline.locator("#settings-control-mari-skill-gate input")).not.toBeChecked();
  await expect(inline.locator("#settings-control-mari-runtime select")).toHaveValue("classic");
  fail = true;
  await inlineMode.selectOption("auto");
  await expect(inlineMode).toHaveValue(next);
  expect(mode).toBe(next);
});

test("Clearing history from General clears both existing ranking stores", async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem(
      "marinara:omnibar:frecency:v1",
      JSON.stringify([{ resultId: "home", surface: "home", timestamp: Date.now() }]),
    );
    localStorage.setItem(
      "marinara:command-center:ranking:v1",
      JSON.stringify({
        recent: [{ id: "home", lastUsedAt: Date.now(), useCount: 2 }],
        favorites: ["home"],
        frequency: { home: 2 },
      }),
    );
  });
  await page
    .locator('[data-component="Settings.SearchAndMari"]')
    .getByRole("button", { name: "Clear search history", exact: true })
    .click();
  expect(await page.evaluate(() => localStorage.getItem("marinara:omnibar:frecency:v1"))).toBeNull();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("marinara:command-center:ranking:v1")!).recent),
  ).toEqual([]);
});

import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { SETTINGS_SECTIONS, SETTINGS_TABS } from "../packages/shared/src/constants/settings-registry.js";
import { seedUIState } from "./ui-state-fixture.js";

const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

test.beforeEach(async ({ page }) => {
  await seedUIState(page, {
    hasCompletedOnboarding: true,
    sidebarOpen: false,
    rightPanelOpen: true,
    rightPanel: "settings",
    settingsTab: "general",
  });
  await page.route("**/api/app-settings/ui", (route) => route.fulfill({ json: { value: "" } }));
  await page.addInitScript((value) => localStorage.setItem("marinara:whats-new:seen-version", value), version);
  await page.goto("/");
});

test("Settings search keeps composition keys in the input", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search all settings", exact: true });
  const results = page.locator("#settings-search-results");
  await search.fill("Chat Font Size");
  await expect(results.getByRole("button").first()).toContainText("Chat Font Size");
  for (const key of ["Enter", "ArrowDown", "Escape"]) {
    await search.dispatchEvent("keydown", { key, isComposing: true });
    await expect(results).toBeVisible();
    await expect(search).toBeFocused();
  }
  await search.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await expect(results).toBeVisible();
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await expect(results.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(search).toBeFocused();
  await expect(results).toBeHidden();
});

test("Settings back navigation restores focus and preserves a control value", async ({ page }) => {
  const topic = page.locator("#settings-topic-application");
  await topic.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#settings-section-application")).toBeFocused();
  const back = page.getByRole("button", { name: "Back to topics", exact: true });
  await back.focus();
  await page.keyboard.press("Enter");
  await expect(topic).toBeFocused();

  const search = page.getByRole("searchbox", { name: "Search all settings", exact: true });
  await search.fill("Chat Font Size");
  await search.press("Enter");
  const font = page.locator('#settings-control-chat-font-size input[type="range"]');
  await expect
    .poll(() =>
      page.locator("#settings-control-chat-font-size").evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await font.focus();
  const original = await font.inputValue();
  await font.press("ArrowRight");
  const changed = await font.inputValue();
  expect(changed).not.toBe(original);
  await page.getByRole("button", { name: "Back to search results", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Chat Font Size");
  await expect(page.locator("#settings-search-results")).toBeVisible();
  await search.press("Enter");
  await expect(font).toHaveValue(changed);
  await font.fill(original);
});

test("App Behavior has no duplicate Search and Professor Mari launcher", async ({ page }) => {
  await page.locator("#settings-topic-application").click();
  await expect(page.locator("#settings-omnibar-row-open")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open Search and Professor Mari settings", exact: true })).toHaveCount(
    0,
  );
  await page.getByRole("button", { name: "Back to topics", exact: true }).click();
  await expect(page.locator("#settings-topic-omnibar")).toBeVisible();
});

test("Show all uses Topics as its only return-to-topics action", async ({ page }) => {
  for (const tab of SETTINGS_TABS) {
    await page.getByRole("tab", { name: tab.label, exact: true }).click();
    await page.getByRole("button", { name: "Show all", exact: true }).click();
    await expect(page.getByRole("button", { name: "Back to topics", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Back to search results", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Topics", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Settings topics", exact: true })).toBeVisible();
  }
});

test("Show all keeps retained search reachable through Topics", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Search all settings", exact: true });
  await search.fill("Chat Font Size");
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Back to search results", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show all", exact: true }).click();
  await expect(page.getByRole("button", { name: "Back to search results", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Topics", exact: true }).click();
  await expect(search).toHaveValue("Chat Font Size");
  await page.getByRole("button", { name: "Back to search results", exact: true }).click();
  await expect(page.locator("#settings-search-results")).toBeVisible();
});

test("Settings topics retain every registered destination", async ({ page }) => {
  const seen = new Set<string>();
  for (const tab of SETTINGS_TABS) {
    await page.getByRole("tab", { name: tab.label, exact: true }).click();
    const groups = tab.id === "appearance" ? ["App", "Conversation", "Roleplay", "Game"] : [null];
    for (const group of groups) {
      if (group) {
        await page
          .getByRole("group", { name: "Appearance by chat mode", exact: true })
          .getByRole("button", { name: group, exact: true })
          .click();
      }
      const topics = page.getByRole("navigation", { name: "Settings topics", exact: true }).getByRole("button");
      for (const id of await topics.evaluateAll((buttons) => buttons.map((button) => button.id))) {
        expect(seen.has(id)).toBe(false);
        seen.add(id);
        await expect(page.locator(`#${id}`)).toBeVisible();
      }
    }
  }
  expect([...seen].sort()).toEqual(SETTINGS_SECTIONS.map((section) => `settings-topic-${section.id}`).sort());
});

for (const entry of ["topic", "search", "return-from-show-all"] as const) {
  for (const dismiss of ["Escape", "Back"] as const) {
    test(`Search from Settings ${entry} closes one layer at a time with ${dismiss}`, async ({ page }) => {
      if (entry === "topic") {
        await page.locator("#settings-topic-omnibar").focus();
        await page.keyboard.press("Enter");
      } else if (entry === "search") {
        await page
          .getByRole("searchbox", { name: "Search all settings", exact: true })
          .fill("Search and Professor Mari");
        await page.locator("#settings-search-results button").first().click();
      } else {
        await page.getByRole("button", { name: "Show all", exact: true }).click();
        await expect(page.locator("#settings-omnibar-row-open")).toHaveCount(0);
        await page.getByRole("button", { name: "Topics", exact: true }).click();
        await page.locator("#settings-topic-omnibar").click();
      }
      const dialog = page.locator('[data-component="GlobalOmnibar"]');
      const sheet = page.locator('[data-component="GlobalOmnibar.Settings"]');
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Back", exact: true })).toBeFocused();
      if (dismiss === "Back") await sheet.getByRole("button", { name: "Back", exact: true }).click();
      else await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
      await expect(dialog).toBeVisible();
      await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page.locator(".mari-settings-panel-chrome")).toBeVisible();
      if (entry === "topic") await expect(page.locator("#settings-topic-omnibar")).toBeFocused();
    });
  }
}

test("Search opened normally keeps its settings-button focus and Escape behavior", async ({ page }) => {
  const opener = page.getByRole("searchbox", { name: "Search all settings", exact: true });
  await opener.focus();
  const shortcut = await page.evaluate(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
      navigator.platform;
    return /mac|iphone|ipad|ipod/i.test(platform ?? "") ? "Meta+k" : "Control+k";
  });
  await page.keyboard.press(shortcut);
  const dialog = page.locator('[data-component="GlobalOmnibar"]');
  const settingsButton = dialog.getByRole("button", { name: "Search and Professor Mari settings", exact: true });
  await settingsButton.focus();
  await page.keyboard.press("Enter");
  const sheet = page.locator('[data-component="GlobalOmnibar.Settings"]');
  await expect(sheet.getByRole("button", { name: "Back", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(settingsButton).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

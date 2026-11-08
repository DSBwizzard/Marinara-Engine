import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { isolateSyncedUISettings, mockLoopbackAccess, seedUIState } from "./ui-state-fixture.js";
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

test.beforeEach(async ({ page }) => {
  await mockLoopbackAccess(page);
  await isolateSyncedUISettings(page);
  await seedUIState(page, {
    hasCompletedOnboarding: true,
    sidebarOpen: false,
    rightPanelOpen: true,
    rightPanel: "settings",
    settingsTab: "general",
  });
  await page.addInitScript((v) => localStorage.setItem("marinara:whats-new:seen-version", v), version);
  await page.goto("/");
});

test("New staging settings remain reachable through topic navigation and search", async ({ page }) => {
  const pane = page.locator(".mari-settings-panel-chrome");
  const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
  for (const [query, id] of [
    ["Save generated images as WebP", "generated-image-webp"],
    ["Chat area width", "roleplay-chat-width"],
    ["Narrator's Avatar Borders", "narrator-avatar-borders"],
    ["Previous revisions to keep", "extension-revision-limit"],
    ["UI Editor", "ui-element-styles"],
  ] as const) {
    await search.fill(query);
    await search.press("Enter");
    await expect(pane.locator(`#settings-control-${id}`)).toBeVisible();
    await expect(pane.locator(`#settings-control-${id}`)).toHaveAttribute("data-settings-search-target", "true");
  }
  await pane.getByRole("tab", { name: "Images & Video", exact: true }).click();
  await pane.locator("#settings-topic-overall-generations").click();
  const webp = pane.locator("#settings-control-generated-image-webp input");
  await pane.getByText("Save generated images as WebP", { exact: true }).click();
  await expect(webp).toBeChecked();
  await expect(pane.locator("#settings-control-generated-image-webp-quality input")).toHaveValue("95");
  await pane.getByText("Save generated images as WebP", { exact: true }).click();
  await expect(webp).not.toBeChecked();
  await pane.getByRole("tab", { name: "Addons", exact: true }).click();
  await pane.locator("#settings-topic-personal-extensions").click();
  await expect(pane.locator("#settings-section-extension-history")).toBeHidden();
  await pane.getByRole("button", { name: "All settings", exact: true }).click();
  await expect(pane.locator("#settings-section-extension-history")).toBeVisible();
});

for (const theme of ["dark", "light"] as const) {
  test(`UI Editor opens from Settings, saves and reverts, and retains screen picking (${theme})`, async ({
    page,
  }, info) => {
    await seedUIState(page, { theme }, "merge");
    await page.reload();
    const pane = page.locator(".mari-settings-panel-chrome");
    await pane.getByRole("searchbox", { name: "Search all settings", exact: true }).fill("UI Editor");
    await page.keyboard.press("Enter");
    const styles = pane.locator("#settings-control-ui-element-styles");
    await expect(styles).toBeVisible();
    await styles.getByRole("combobox", { name: "What to change" }).selectOption("app");
    const editor = page.getByRole("dialog", { name: "Whole app", exact: true });
    await expect(editor).toBeVisible();
    const opacity = editor.getByRole("slider", { name: "Opacity", exact: true });
    await opacity.fill("80");
    await editor.getByRole("button", { name: "Revert", exact: true }).click();
    await opacity.fill("85");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await expect(opacity).toHaveValue("85");
    await page.screenshot({ path: info.outputPath(`ui-editor-${theme}.png`), animations: "disabled" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await editor.getByRole("button", { name: "Pick on screen", exact: true }).click();
    const screenPicker = page.getByRole("dialog", { name: "Pick on screen", exact: true });
    await expect(screenPicker).toBeVisible();
    await page.locator('[data-component="TopBar"]').click();
    await expect(screenPicker).toHaveCount(0);
    const pickedEditor = page.locator('[role="dialog"][data-ui-style-editor]');
    await expect(pickedEditor.getByRole("combobox", { name: "What to change" })).not.toHaveValue("");
    await pickedEditor.getByRole("button", { name: "Close", exact: true }).click();
    // Mobile deliberately steps aside for the editor; reopen the existing Settings pane.
    await page.keyboard.press("Control+k");
    const global = page.locator('[data-component="GlobalOmnibar"]');
    await global.getByRole("searchbox", { name: "Search Marinara" }).fill("UI Editor");
    await global.locator('[data-result-id="settings-control:ui-element-styles"]').click();
    await expect(styles).toBeVisible();
    await styles.getByRole("button", { name: "Pick on screen", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Pick on screen", exact: true });
    await expect(picker).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);
  });
}

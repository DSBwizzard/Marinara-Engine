import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { UI_PERSISTENCE } from "../packages/client/src/lib/ui-persistence.js";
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

test("Documentation language help explains scope without changing the language", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/docs/language") && request.method() !== "GET") writes.push(request.url());
  });
  const pane = page.locator(".mari-settings-panel-chrome");
  const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
  await search.fill("Documentation Language");
  await search.press("Enter");
  await expect(pane.locator("#settings-control-docs-language")).toHaveAttribute("data-settings-search-target", "true");
  const help = pane
    .locator("#settings-control-docs-language")
    .getByRole("button", { name: "Documentation language help" });
  const copy = page.getByText(
    "Sets the language of built-in guides on every device. Untranslated guides use English.",
    {
      exact: true,
    },
  );
  await help.focus();
  await expect(copy).toBeVisible();
  await help.press("Escape");
  await expect(copy).toBeHidden();
  await help.click();
  await expect(copy).toBeVisible();
  expect(writes).toEqual([]);
});

for (const theme of ["dark", "light"] as const) {
  test(`UI Editor keeps or discards its draft in an app dialog (${theme})`, async ({ page }, info) => {
    const nativeDialogs: string[] = [];
    page.on("dialog", async (dialog) => {
      nativeDialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await seedUIState(page, { theme, uiStyleOverrides: { app: { opacity: 90 } } }, "merge");
    await page.reload();
    const pane = page.locator(".mari-settings-panel-chrome");
    const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
    await search.fill("UI Editor");
    await search.press("Enter");
    await pane
      .locator("#settings-control-ui-element-styles")
      .getByRole("combobox", { name: "What to change" })
      .selectOption("app");
    const editor = page.getByRole("dialog", { name: "Whole app", exact: true });
    const opacity = editor.getByRole("slider", { name: "Opacity", exact: true });
    const close = editor.getByRole("button", { name: "Close", exact: true });
    const confirmation = page.getByRole("dialog", { name: "UI Editor", exact: true });
    await expect(opacity).toHaveValue("90");
    await opacity.fill("80");
    await close.click();
    await expect(confirmation.getByText("Discard unsaved changes?", { exact: true })).toBeVisible();
    await expect(confirmation.getByRole("button", { name: "Keep editing", exact: true })).toBeFocused();
    expect(await confirmation.evaluate((node) => Number(getComputedStyle(node).zIndex))).toBeGreaterThan(
      await editor.evaluate((node) => Number(getComputedStyle(node).zIndex)),
    );
    await page.screenshot({ path: info.outputPath(`ui-editor-confirm-${theme}.png`), animations: "disabled" });
    await confirmation.getByRole("button", { name: "Keep editing", exact: true }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(close).toBeFocused();
    await expect(opacity).toHaveValue("80");
    await expect(editor.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
    await opacity.focus();
    await opacity.press("Escape");
    await expect(confirmation).toBeVisible();
    // Focus can still be outside the phone sheet during its opening frame.
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.keyboard.press("Escape");
    await expect(confirmation).toHaveCount(0);
    await expect(opacity).toHaveValue("80");
    await close.click();
    await confirmation.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(confirmation).toHaveCount(0);
    expect(
      await page.evaluate(
        (name) => JSON.parse(localStorage.getItem(name)!).state.uiStyleOverrides,
        UI_PERSISTENCE.name,
      ),
    ).toEqual({ app: { opacity: 90 } });
    await page.keyboard.press("Control+k");
    const global = page.locator('[data-component="GlobalOmnibar"]');
    await global.getByRole("searchbox", { name: "Search Marinara" }).fill("UI Editor");
    await global.locator('[data-result-id="settings-control:ui-element-styles"]').click();
    await pane
      .locator("#settings-control-ui-element-styles")
      .getByRole("combobox", { name: "What to change" })
      .selectOption("app");
    await expect(opacity).toHaveValue("90");
    await close.click();
    await expect(editor).toHaveCount(0);
    await expect(confirmation).toHaveCount(0);
    expect(nativeDialogs).toEqual([]);
  });
}

test("UI style preset and reset confirmations preserve data when canceled", async ({ page }) => {
  const nativeDialogs: string[] = [];
  page.on("dialog", async (dialog) => {
    nativeDialogs.push(dialog.message());
    await dialog.dismiss();
  });
  await seedUIState(
    page,
    {
      uiStyleOverrides: { app: { opacity: 90 } },
      uiStylePresets: [{ id: "confirmation-test", name: "Test preset", overrides: { app: { opacity: 65 } } }],
    },
    "merge",
  );
  await page.reload();
  const pane = page.locator(".mari-settings-panel-chrome");
  const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
  await search.fill("UI Editor");
  await search.press("Enter");
  const styles = pane.locator("#settings-control-ui-element-styles");
  const confirmation = page.getByRole("dialog", { name: "UI Editor", exact: true });
  const saved = () =>
    page.evaluate((name) => JSON.parse(localStorage.getItem(name)!).state.uiStyleOverrides, UI_PERSISTENCE.name);
  await styles.getByRole("button", { name: "Reset all", exact: true }).click();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(saved).toEqual({ app: { opacity: 90 } });
  await styles.getByRole("button", { name: "Apply", exact: true }).click();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(saved).toEqual({ app: { opacity: 90 } });
  await styles.getByRole("button", { name: "Apply", exact: true }).click();
  await confirmation.getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(saved).toEqual({ app: { opacity: 65 } });
  await styles.getByRole("button", { name: "Delete preset", exact: true }).click();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(styles.getByText("Test preset", { exact: true })).toBeVisible();
  await styles.getByRole("button", { name: "Delete preset", exact: true }).click();
  await confirmation.getByRole("button", { name: "Delete preset", exact: true }).click();
  await expect(styles.getByText("Test preset", { exact: true })).toHaveCount(0);
  await expect.poll(saved).toEqual({ app: { opacity: 65 } });
  await styles.getByRole("button", { name: "Reset all", exact: true }).click();
  await confirmation.getByRole("button", { name: "Reset all", exact: true }).click();
  await expect.poll(saved).toEqual({});
  await expect(styles.getByRole("button", { name: "Reset all", exact: true })).toBeDisabled();
  expect(nativeDialogs).toEqual([]);
});

for (const permission of ["granted", "denied"] as const) {
  test(`Settings help explains actions and keeps notification permission details (${permission})`, async ({ page }) => {
    await page.addInitScript((value) => {
      if ("Notification" in window) {
        Object.defineProperty(Notification, "permission", { configurable: true, get: () => value });
      }
    }, permission);
    await page.reload();
    const pane = page.locator(".mari-settings-panel-chrome");
    const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
    for (const [query, id, copy] of [
      [
        "Confirm before deleting",
        "confirm-before-delete",
        "Shows confirmation before deleting individual items. Bulk deletes, branched chats, resets, account/package removals and dialogs with deletion choices always ask.",
      ],
      [
        "Text Outline / Stroke",
        "text-outline-width",
        "Adds an outline around chat text. Set the width to 0 to turn it off.",
      ],
    ] as const) {
      await search.fill(query);
      await search.press("Enter");
      const control = pane.locator(`#settings-control-${id}`);
      await expect(control).toHaveAttribute("data-settings-search-target", "true");
      const help = control.getByRole("button", { name: "Show help", exact: true }).first();
      await help.click();
      await expect(page.getByText(copy, { exact: true })).toBeVisible();
      await help.press("Escape");
    }
    await pane.getByRole("tab", { name: "General", exact: true }).click();
    await pane.locator("#settings-topic-notifications").click();
    const soundHelp = pane
      .getByText("Notification Sounds", { exact: true })
      .locator("..")
      .getByRole("button", { name: "Show help", exact: true });
    await soundHelp.click();
    await expect(
      page.getByText(
        "Plays a sound when a reply arrives in the chat modes you enable below, including the chat you're viewing.",
        { exact: true },
      ),
    ).toBeVisible();
    await soundHelp.press("Escape");
    const browser = pane.locator("#settings-control-browser-background-notifications");
    const checkbox = browser.locator("input[type=checkbox]");
    const wasChecked = await checkbox.isChecked();
    const browserHelp = browser.getByRole("button", { name: "Show help", exact: true });
    await browserHelp.click();
    await expect(
      page.getByText(
        "Shows a browser notification when an autonomous Conversation reply arrives while Marinara is hidden or unfocused.",
        { exact: false },
      ),
    ).toBeVisible();
    if (permission === "denied" && (await page.evaluate(() => "Notification" in window))) {
      await expect(
        page.getByText(/Browser notifications are blocked\. Reset this site's notification permission/),
      ).toBeVisible();
    }
    expect(await checkbox.isChecked()).toBe(wasChecked);
    await browserHelp.press("Escape");
    await expect(pane).toBeVisible();
  });
}

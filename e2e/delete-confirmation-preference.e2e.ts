import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isolateSyncedUISettings, mockLoopbackAccess, seedUIState } from "./ui-state-fixture.js";
import { clickTopbarPanel } from "./topbar-navigation.js";

const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

test.beforeEach(async ({ page }) => {
  await mockLoopbackAccess(page);
  await isolateSyncedUISettings(page);
  await page.addInitScript((v) => localStorage.setItem("marinara:whats-new:seen-version", v), version);
});

async function openPreview(page: Page, state: Parameters<typeof seedUIState>[1]) {
  await seedUIState(page, {
    hasCompletedOnboarding: true,
    sidebarOpen: false,
    rightPanelOpen: true,
    rightPanel: "characters",
    ...state,
  });
  await page.goto("/");
}

async function createCharacter(request: APIRequestContext, name: string) {
  const response = await request.post("/api/characters", {
    data: { data: { name, description: "Synthetic deletion preference test card.", tags: [] } },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const id = ((await response.json()) as { id: string }).id;
  test.info().annotations.push({ type: "owned-character", description: id });
  return id;
}

test("Cancel preserves a character; a live preference change skips confirmation and keeps failures recoverable", async ({
  page,
  request,
}) => {
  const name = `Delete preference ${randomUUID()}`;
  const id = await createCharacter(request, name);
  let attempts = 0;
  let failNext = true;
  try {
    await page.route(`**/api/characters/${id}`, async (route) => {
      if (route.request().method() !== "DELETE") return route.continue();
      attempts++;
      if (failNext) {
        failNext = false;
        return route.fulfill({ status: 500, json: { error: "Synthetic deletion failure" } });
      }
      return route.continue();
    });
    await openPreview(page, { confirmBeforeDelete: true });
    await page.getByPlaceholder("Search characters/tags", { exact: true }).fill(name);
    const card = page.locator(`[data-character-id="${id}"]`);
    await card.hover();
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "Delete character", exact: true });
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(attempts).toBe(0);
    await expect(card).toBeVisible();

    await clickTopbarPanel(page, "settings");
    const pane = page.locator(".mari-settings-panel-chrome");
    const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
    await search.fill("Confirm before deleting");
    await search.press("Enter");
    const setting = pane.locator("#settings-control-confirm-before-delete");
    await expect(setting).toHaveAttribute("data-settings-search-target", "true");
    await expect(setting.locator("input")).toBeChecked();
    await setting.getByText("Confirm before deleting", { exact: true }).click();
    await expect(setting.locator("input")).not.toBeChecked();
    await clickTopbarPanel(page, "characters");
    await card.hover();
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    await expect.poll(() => attempts).toBe(1);
    await expect(confirmation).toHaveCount(0);
    await expect(card).toBeVisible();
    expect((await request.get(`/api/characters/${id}`)).ok()).toBeTruthy();

    await card.hover();
    await card.getByRole("button", { name: "Delete", exact: true }).click();
    await expect.poll(() => attempts).toBe(2);
    await expect(card).toHaveCount(0);
    await expect(confirmation).toHaveCount(0);
  } finally {
    await request.delete(`/api/characters/${id}`).catch(() => undefined);
  }
});

for (const enabled of [true, false]) {
  test(`Standalone chat deletion respects confirmation preference (${enabled ? "on" : "off"})`, async ({
    page,
    request,
    isMobile,
  }) => {
    const name = `Delete preference chat ${randomUUID()}`;
    const created = await request.post("/api/chats", { data: { name, mode: "conversation", characterIds: [] } });
    expect(created.ok(), await created.text()).toBeTruthy();
    const { id } = (await created.json()) as { id: string };
    test.info().annotations.push({ type: "owned-chat", description: id });
    let attempts = 0;
    try {
      page.on("request", (request) => {
        if (request.method() === "DELETE" && new URL(request.url()).pathname === `/api/chats/${id}`) attempts++;
      });
      await openPreview(page, { confirmBeforeDelete: enabled, sidebarOpen: true, rightPanelOpen: false });
      if (isMobile) {
        const chats = page.getByRole("button", { name: "Chats", exact: true });
        if ((await chats.getAttribute("aria-pressed")) !== "true") await chats.click();
      }
      const row = page.locator(`[data-chat-id="${id}"]`).first();
      const remove = row.getByRole("button", { name: /^Delete /u });
      await remove.click();
      const confirmation = page.getByRole("dialog", { name: "Delete chat", exact: true });
      if (enabled) {
        await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
        expect(attempts).toBe(0);
        await expect(row).toBeVisible();
        await remove.click();
        await confirmation.getByRole("button", { name: "Delete", exact: true }).click();
      }
      await expect.poll(() => attempts).toBe(1);
      await expect(row).toHaveCount(0);
      await expect(confirmation).toHaveCount(0);
    } finally {
      await request.delete(`/api/chats/${id}?force=true`).catch(() => undefined);
    }
  });
}

test("Bulk deletion still asks with the preference off", async ({ page, request }) => {
  const prefix = `Bulk deletion guard ${randomUUID()}`;
  const ids: string[] = [];
  try {
    ids.push(await createCharacter(request, `${prefix} A`));
    ids.push(await createCharacter(request, `${prefix} B`));
    let attempts = 0;
    page.on("request", (request) => {
      if (
        request.method() === "DELETE" &&
        ids.some((id) => new URL(request.url()).pathname === `/api/characters/${id}`)
      )
        attempts++;
    });
    await openPreview(page, { confirmBeforeDelete: false });
    await page.getByPlaceholder("Search characters/tags", { exact: true }).fill(prefix);
    await page.getByRole("button", { name: "Select", exact: true }).click();
    for (const id of ids)
      await page
        .locator(`[data-character-id="${id}"]`)
        .getByRole("button", { name: "Select character", exact: true })
        .click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const confirmation = page.getByRole("dialog", { name: "Delete Characters", exact: true });
    await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(attempts).toBe(0);
    for (const id of ids) expect((await request.get(`/api/characters/${id}`)).ok()).toBeTruthy();
  } finally {
    await Promise.all(ids.map((id) => request.delete(`/api/characters/${id}`).catch(() => undefined)));
  }
});

test("Saved preset deletion skips its prompt while reset and dirty-close guards remain", async ({ page }) => {
  await openPreview(page, {
    rightPanel: "settings",
    settingsTab: "general",
    confirmBeforeDelete: false,
    uiStyleOverrides: { app: { opacity: 90 } },
    uiStylePresets: [
      { id: "delete-preference-test", name: "Delete preference preset", overrides: { app: { opacity: 65 } } },
    ],
  });
  const pane = page.locator(".mari-settings-panel-chrome");
  const search = pane.getByRole("searchbox", { name: "Search all settings", exact: true });
  await search.fill("UI Editor");
  await search.press("Enter");
  const styles = pane.locator("#settings-control-ui-element-styles");
  await expect(styles).toHaveAttribute("data-settings-search-target", "true");
  await styles.getByRole("button", { name: "Delete preset", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "UI Editor", exact: true });
  await expect(styles.getByText("Delete preference preset", { exact: true })).toHaveCount(0);
  await expect(confirmation).toHaveCount(0);
  await styles.getByRole("button", { name: "Reset all", exact: true }).click();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await styles.getByRole("combobox", { name: "What to change" }).selectOption("app");
  const editor = page.getByRole("dialog", { name: "Whole app", exact: true });
  const opacity = editor.getByRole("slider", { name: "Opacity", exact: true });
  await expect(opacity).toHaveValue("90");
  await opacity.fill("80");
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await confirmation.getByRole("button", { name: "Keep editing", exact: true }).click();
  await expect(opacity).toHaveValue("80");
  await editor.getByRole("button", { name: "Revert", exact: true }).click();
  await editor.getByRole("button", { name: "Close", exact: true }).click();
});

test.afterEach(async ({ request }, info) => {
  for (const item of info.annotations.filter((item) => item.type === "owned-character" || item.type === "owned-chat")) {
    const path =
      item.type === "owned-character"
        ? `/api/characters/${item.description}`
        : `/api/chats/${item.description}?force=true`;
    const response = await request.delete(path);
    expect(
      response.ok() || response.status() === 404,
      "Cleanup removes only this test's synthetic fixture",
    ).toBeTruthy();
  }
});

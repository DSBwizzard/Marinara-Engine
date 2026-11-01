import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { ttsConfigSchema } from "../packages/shared/src/types/tts.js";
import { SETTINGS_SECTION_BY_ID } from "../packages/shared/src/constants/settings-registry.js";
import { seedUIState } from "./ui-state-fixture.js";

test.use({ serviceWorkers: "block" });
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

test.beforeEach(async ({ page }) => {
  await seedUIState(page, {
    hasCompletedOnboarding: true,
    sidebarOpen: false,
    rightPanelOpen: true,
    rightPanel: "settings",
    settingsTab: "general",
    roleplayDisplayStyle: "classic",
    roleplayAvatarStyle: "none",
    speechToTextEnabled: false,
  });
  await page.route("**/api/app-settings/ui", (route) => route.fulfill({ json: { value: "" } }));
  await page.route("**/api/capability-packages/installed", (route) => route.fulfill({ json: [] }));
  await page.addInitScript((value) => localStorage.setItem("marinara:whats-new:seen-version", value), version);
});

test("Moved settings retain their controls and old section destinations", async ({ page }) => {
  expect(SETTINGS_SECTION_BY_ID.get("text-rules")?.id).toBe("text-scale");
  expect(SETTINGS_SECTION_BY_ID.get("game-playback")?.id).toBe("game-presentation");
  await page.goto("/");
  const pane = page.locator(".mari-settings-panel-chrome");
  await pane.getByRole("tab", { name: "General", exact: true }).click();
  await expect(pane.locator("#settings-topic-text-rules, #settings-topic-game-playback")).toHaveCount(0);
  await pane.locator("#settings-topic-application").click();
  await expect(pane.locator("#settings-control-load-remote-message-images")).toBeVisible();
  await pane.getByRole("tab", { name: "General", exact: true }).click();
  await pane.locator("#settings-topic-input-editing").click();
  await expect(pane.locator("#settings-control-game-middle-mouse-navigation")).toBeVisible();
  await expect(pane.locator("#settings-control-speech-to-text input")).not.toBeChecked();
  for (const [query, section, control] of [
    ["Quote style", "text-scale", "quote-style"],
    ["Game auto-play segment delay", "game-presentation", "game-auto-play-delay"],
    ["Automatic backups", "backup-export", ""],
    ["Optimize avatar storage", "storage-optimization", "avatar-storage-optimization"],
  ] as const) {
    await pane.getByRole("searchbox", { name: "Search all settings", exact: true }).fill(query);
    await pane.locator("#settings-search-results button").first().click();
    await expect(pane.locator(`#settings-section-${section}`)).toBeVisible();
    if (control) await expect(pane.locator(`#settings-control-${control}`)).toBeVisible();
  }
  await pane.getByRole("tab", { name: "Appearance", exact: true }).click();
  await pane.locator("#settings-topic-theme-library").click();
  await expect(pane.locator("#settings-section-theme-library")).toBeVisible();
  await expect(pane.getByRole("button", { name: "Create Theme", exact: true })).toBeVisible();
  await pane.getByRole("tab", { name: "Data", exact: true }).click();
  await expect(pane.locator("#settings-topic-backup-export")).toBeVisible();
  await expect(pane.locator("#settings-topic-storage-optimization")).toBeVisible();
});

test("Images and video remain configurable without Illustrator and prompt lists do not overlap", async ({ page }) => {
  const entries = ["game.video", "game.npcPortrait", "conversation.selfie", "future.customPrompt"];
  await page.route("**/api/prompt-overrides**", (route) => {
    const request = route.request();
    expect(request.method()).toBe("GET");
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/prompt-overrides"))
      return route.fulfill({
        json: entries.map((key) => ({
          key,
          label: key,
          description: "",
          variables: [],
          hasOverride: false,
          enabled: true,
          updatedAt: null,
        })),
      });
    const key = path.split("/")[3];
    return route.fulfill({
      json: path.endsWith("/default")
        ? { key, template: "A scene", exampleContext: {} }
        : { key, label: key, description: "", variables: [], override: null },
    });
  });
  await page.goto("/");
  const pane = page.locator(".mari-settings-panel-chrome");
  await pane.getByRole("tab", { name: "Images & Video", exact: true }).click();
  await pane.getByRole("button", { name: "Show all", exact: true }).click();
  for (const id of ["overall-generations", "image-generation", "video-generation", "prompt-overrides"])
    await expect(pane.locator(`#settings-section-${id}`)).toBeVisible();
  await expect(pane.locator("#settings-control-image-background-size input").first()).toBeEnabled();
  const overrides = pane.locator("#settings-section-prompt-overrides");
  await overrides.getByRole("button", { name: "Video Generation Prompt Overrides", exact: true }).click();
  await overrides.getByRole("button", { name: "Image Generation Prompt Overrides", exact: true }).click();
  const lists = overrides.locator("select");
  await expect(lists).toHaveCount(2);
  await expect(lists.nth(0).locator("option")).toHaveText(["game.video"]);
  await expect(lists.nth(1).locator("option")).toHaveText(entries.slice(1));
  await lists.nth(1).selectOption("future.customPrompt");
  const draft = overrides.locator("textarea").nth(1);
  await expect(draft).toHaveValue("A scene");
  await draft.fill("Keep this draft");
  await pane.getByRole("button", { name: "Topics", exact: true }).click();
  await pane.locator("#settings-topic-prompt-overrides").click();
  await expect(draft).toHaveValue("Keep this draft");
});

test("TTS search opens its existing Connections control without changing configuration", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/api/tts/config", async (route) => {
    if (route.request().method() !== "GET") writes.push(route.request().method());
    await new Promise((resolve) => setTimeout(resolve, 200));
    return route.fulfill({ json: ttsConfigSchema.parse({}) });
  });
  await page.goto("/");
  const search = page.getByRole("searchbox", { name: "Search all settings", exact: true });
  await search.fill("text to speech");
  const result = page.locator("#settings-search-results button").first();
  await expect(result).toContainText("Connections");
  await search.press("Enter");
  const card = page.locator("#settings-control-text-to-speech");
  await expect(card).toBeVisible();
  await expect(card.locator("[data-settings-focus]")).toBeFocused();
  await card.locator("[data-settings-focus]").click();
  await expect(card.locator("[data-settings-focus]")).toHaveAttribute("aria-expanded", "true");
  expect(writes).toEqual([]);
});

test("Prerequisite hints appear only while relevant and global defaults remain editable", async ({ page }) => {
  await page.goto("/");
  const pane = page.locator(".mari-settings-panel-chrome");
  await pane.getByRole("tab", { name: "Appearance", exact: true }).click();
  await pane.locator("#settings-topic-roleplay-messages").click();
  const hint = pane.getByText("Requires Visual Novel display.", { exact: true });
  await expect(hint).toHaveCount(3);
  await expect(pane.locator("#settings-control-roleplay-vn-portrait-scale input")).toBeEnabled();
  await expect(pane.locator("#settings-control-roleplay-avatar-scale input")).toBeDisabled();
  await pane.locator("#settings-control-roleplay-vn-display input").focus();
  await page.keyboard.press("Space");
  await expect(hint).toHaveCount(0);
});

test("Data keeps backup settings and storage cleanup confirmation", async ({ page }) => {
  let backup = {
    enabled: true,
    frequency: "daily",
    retentionCount: 3,
    lastBackupAt: null,
    lastError: null,
    nextBackupAt: null,
    backupExists: false,
  };
  let cleanupRequests = 0;
  await page.route("**/api/backup/automatic", (route) => {
    if (route.request().method() === "PUT") backup = { ...backup, ...route.request().postDataJSON() };
    return route.fulfill({ json: backup });
  });
  await page.route("**/api/admin/avatar-storage/abandoned", (route) =>
    route.fulfill({ json: { files: 2, bytes: 1024, minimumAgeMinutes: 60 } }),
  );
  await page.route("**/api/admin/avatar-storage/cleanup", (route) => {
    cleanupRequests++;
    return route.fulfill({ json: {} });
  });
  await page.goto("/");
  const pane = page.locator(".mari-settings-panel-chrome");
  await pane.getByRole("tab", { name: "Data", exact: true }).click();
  await pane.locator("#settings-topic-backup-export").click();
  await expect(pane.getByLabel("Number of automatic backups kept")).toHaveValue("3");
  await pane.getByRole("button", { name: "Weekly", exact: true }).click();
  await expect.poll(() => backup.frequency).toBe("weekly");
  await pane.getByRole("button", { name: "Show all", exact: true }).click();
  const storage = pane.locator("#settings-section-storage-optimization");
  await storage.getByRole("button", { name: "Check Avatar Storage", exact: true }).click();
  await storage.getByRole("button", { name: "Delete Abandoned Avatars", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(cleanupRequests).toBe(0);
});

test("A theme draft stays in its topic and survives a topic change", async ({ page }) => {
  await page.goto("/");
  const pane = page.locator(".mari-settings-panel-chrome");
  await pane.getByRole("tab", { name: "Appearance", exact: true }).click();
  await pane.locator("#settings-topic-theme-library").click();
  await pane.getByRole("button", { name: "Create Theme", exact: true }).click();
  const css = pane.getByPlaceholder("/* Enter your CSS here... */");
  await css.fill("/* unsaved theme */");
  await pane.getByRole("button", { name: "Back to topics", exact: true }).click();
  await pane.locator("#settings-topic-app-style").click();
  await expect(css).toBeHidden();
  await pane.getByRole("button", { name: "Back to topics", exact: true }).click();
  await pane.locator("#settings-topic-theme-library").click();
  await expect(css).toHaveValue("/* unsaved theme */");
});

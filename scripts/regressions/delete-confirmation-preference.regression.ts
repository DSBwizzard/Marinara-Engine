import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { useDialogStore } from "../../packages/client/src/stores/dialog.store.js";
import {
  confirmNonEmptyFolderDelete,
  resolveActiveDialog,
  showConfirmDialog,
} from "../../packages/client/src/lib/app-dialogs.js";

const preference = Symbol.for("marinara.delete-confirmation-regression");
const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (/\/stores\/ui\.store\.[jt]s$/.test(url)) {
      return {
        format: "module",
        source: `export const useUIStore = { getState: () => globalThis[Symbol.for("marinara.delete-confirmation-regression")] };`,
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
const { confirmItemDelete } = await import("../../packages/client/src/lib/confirm-item-delete.js");
hooks.deregister();

try {
  Reflect.set(globalThis, preference, { confirmBeforeDelete: true });
  const cancelled = confirmItemDelete({ title: "Delete item", message: "Delete this item?" });
  assert.equal(useDialogStore.getState().dialog?.title, "Delete item");
  resolveActiveDialog(false);
  assert.equal(await cancelled, false, "Cancel stops a single-item deletion");

  Reflect.set(globalThis, preference, { confirmBeforeDelete: false });
  assert.equal(await confirmItemDelete({ message: "Delete this item?" }), true);
  assert.equal(useDialogStore.getState().dialog, null, "Off skips only the opted-in confirmation");

  const protectedDialog = showConfirmDialog({ title: "Discard draft", message: "Discard changes?" });
  assert.equal(await confirmItemDelete({ message: "Delete another item?" }), true);
  assert.equal(useDialogStore.getState().dialog?.title, "Discard draft", "Skipping must not dismiss another guard");
  resolveActiveDialog(false);
  assert.equal(await protectedDialog, false, "General confirmations remain active when deletion confirmation is off");

  const folder = confirmNonEmptyFolderDelete(2, { message: "Delete this folder and its contents?" });
  assert.equal(useDialogStore.getState().dialog?.kind, "confirm");
  resolveActiveDialog(false);
  assert.equal(await folder, false, "A nonempty folder keeps its confirmation");

  for (const value of [true, undefined]) {
    Reflect.set(globalThis, preference, { confirmBeforeDelete: value });
    const approved = confirmItemDelete({ message: "Delete this item?" });
    assert.equal(useDialogStore.getState().dialog?.kind, "confirm", "On and missing preferences require confirmation");
    resolveActiveDialog(true);
    assert.equal(await approved, true);
  }
} finally {
  Reflect.deleteProperty(globalThis, preference);
  resolveActiveDialog(false);
}
console.log("delete confirmation preference regression passed");

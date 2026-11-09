import { showConfirmDialog } from "./app-dialogs";
import { useUIStore } from "../stores/ui.store";

// Only single-item delete handlers opt in; broader safeguards keep their own dialogs.
export function confirmItemDelete(options: Parameters<typeof showConfirmDialog>[0]): Promise<boolean> {
  if (useUIStore.getState().confirmBeforeDelete === false) return Promise.resolve(true);
  return showConfirmDialog(options);
}

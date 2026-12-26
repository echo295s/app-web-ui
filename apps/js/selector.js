import { requireSession } from "../../js/authenticated-page.js";
import { fetchItems } from "../daily-supplies/js/store.js";

function initAppSelector() {
  if (requireSession()) {
    // Refresh the local copy shown by the daily supplies app when logged out.
    fetchItems().catch(() => {});
  }
}

initAppSelector();

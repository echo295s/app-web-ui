import { requestJson } from "../../../js/api.js";
import { isUnauthorized } from "../../../js/auth.js";
import { getSessionToken } from "../../../js/session.js";

export const ITEM_TYPE = "daily-supplies-item";
export const STATE_TYPE = "daily-supplies-states";
const SNAPSHOT_KEY = "daily_supplies_snapshot";

function readData(record) {
  try {
    return JSON.parse(record.rawData);
  } catch {
    return null;
  }
}

function isItem(data) {
  return typeof data?.name === "string" && typeof data.needed === "boolean" &&
    Array.isArray(data.shops) && data.shops.length > 0 &&
    data.shops.every((shop) => typeof shop === "string");
}

function parseItems(records) {
  const items = [];
  const savedStates = new Map();
  for (const record of records) {
    const data = readData(record);
    // GAS lists appended records in sheet order. Later batches override earlier choices.
    if (data?.type === STATE_TYPE && data.states && typeof data.states === "object") {
      for (const [id, needed] of Object.entries(data.states)) {
        if (typeof needed === "boolean") {
          savedStates.set(id, needed);
        }
      }
    }
    if (data?.type === ITEM_TYPE && isItem(data)) {
      items.push({ ...data, initialNeeded: data.needed, id: record.id });
    }
  }
  for (const item of items) {
    item.needed = savedStates.get(item.id) ?? item.initialNeeded;
  }
  return items;
}

// Returns null when the session has expired. A successful fetch also refreshes the local copy.
export async function fetchItems() {
  const response = await requestJson({ action: "list", token: getSessionToken() });
  if (isUnauthorized(response)) {
    return null;
  }
  if (response?.status !== "success") {
    throw new Error(response?.message);
  }
  const items = parseItems(response.records);
  saveSnapshot(items);
  return items;
}

export function saveSnapshot(items) {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
      savedAt: new Date().toISOString(),
      items: items.map(({ id, name, shops, needed }) => ({ id, name, shops, needed })),
    }));
  } catch {
    // The app still works without a local copy.
  }
}

export function loadSnapshot() {
  try {
    const snapshot = JSON.parse(localStorage.getItem(SNAPSHOT_KEY));
    const savedAt = new Date(snapshot.savedAt);
    if (Number.isNaN(savedAt.getTime()) || !snapshot.items.every(isItem)) {
      return null;
    }
    return { savedAt, items: snapshot.items };
  } catch {
    return null;
  }
}

import { requestJson } from "../../../js/api.js";
import { handleUnauthorized } from "../../../js/auth.js";
import { requireSession, setupLogout } from "../../../js/authenticated-page.js";
import { getSessionToken } from "../../../js/session.js";

const ITEM_TYPE = "daily-supplies-item";
const SHOP_TYPE = "daily-supplies-shop";
const STATE_TYPE = "daily-supplies-states";
const collator = new Intl.Collator("ja");
const byName = (first, second) => collator.compare(first, second);

function readData(record) {
  try {
    return JSON.parse(record.rawData);
  } catch {
    return null;
  }
}

function groupItems(items) {
  const groups = new Map();
  for (const item of items) {
    for (const name of new Set(item.shops)) {
      if (!groups.has(name)) {
        groups.set(name, { name, items: [], neededCount: 0 });
      }
      const group = groups.get(name);
      group.items.push(item);
      group.neededCount += Number(item.needed);
    }
  }
  return [...groups.values()].sort(
    (first, second) => second.neededCount - first.neededCount || byName(first.name, second.name),
  );
}

async function api(action, fields = {}) {
  const response = await requestJson({ action, token: getSessionToken(), ...fields });
  if (handleUnauthorized(response)) {
    throw new Error("セッションの有効期限が切れました。");
  }
  if (response?.status !== "success") {
    throw new Error(response?.message);
  }
  return response;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function init() {
  if (!requireSession()) {
    return;
  }

  const refreshButton = document.querySelector("#refresh-button");
  const addItemButton = document.querySelector("#add-item-button");
  const saveStatesButton = document.querySelector("#save-states-button");
  const listStatus = document.querySelector("#list-status");
  const shopList = document.querySelector("#shop-list");
  const dialog = document.querySelector("#item-dialog");
  const form = document.querySelector("#item-form");
  const itemHeading = document.querySelector("#item-heading");
  const itemFields = document.querySelector("#item-fields");
  const nameInput = document.querySelector("#item-name");
  const neededInput = document.querySelector("#item-needed");
  const initialState = document.querySelector("#initial-state");
  const shopOptions = document.querySelector("#shop-options");
  const newShopInput = document.querySelector("#new-shop-name");
  const addShopButton = document.querySelector("#add-shop-button");
  const deleteItemButton = document.querySelector("#delete-item-button");
  const cancelEditButton = document.querySelector("#cancel-edit-button");
  const editorStatus = document.querySelector("#editor-status");
  const logoutButton = document.querySelector("#logout-button");

  let items = [];
  let shops = new Set();
  const pendingStates = new Map();
  const itemControls = new Map();
  const shopCounts = [];
  let loaded = false;
  let busy = false;
  let editingItem = null;
  let editorTrigger = null;

  function updateSaveButton() {
    saveStatesButton.disabled = busy || pendingStates.size === 0;
    saveStatesButton.textContent = pendingStates.size
      ? `状態を登録（${pendingStates.size}件）`
      : "状態を登録";
  }

  function setBusy(value) {
    busy = value;
    refreshButton.disabled = value;
    addItemButton.disabled = value || !loaded;
    itemFields.disabled = value;
    updateSaveButton();
    shopList.querySelectorAll("button, input").forEach((control) => {
      control.disabled = value;
    });
  }

  async function runOperation(status, progress, failure, operation) {
    if (busy) {
      return false;
    }
    setBusy(true);
    status.textContent = progress;
    try {
      await operation();
      status.textContent = "";
      return true;
    } catch {
      status.textContent = failure;
      return false;
    } finally {
      setBusy(false);
    }
  }

  function isNeeded(item) {
    return pendingStates.get(item.id) ?? item.needed;
  }

  function updateShopCounts() {
    const total = items.filter(isNeeded).length;
    for (const { group, count } of shopCounts) {
      const needed = group.items.filter(isNeeded).length;
      const complete = total > 0 && needed === total;
      count.textContent = total > 0
        ? `${needed}/${total}品${complete ? " · 全品そろう" : ""}`
        : "買うものなし";
      count.classList.toggle("complete", complete);
    }
  }

  function changeNeeded(item, needed) {
    if (needed === item.needed) {
      pendingStates.delete(item.id);
    } else {
      pendingStates.set(item.id, needed);
    }
    for (const { checkbox, status } of itemControls.get(item.id)) {
      checkbox.checked = needed;
      status.textContent = needed ? "買う" : "いまは不要";
    }
    listStatus.textContent = "";
    updateShopCounts();
    updateSaveButton();
  }

  function renderItem(item) {
    const row = element("li", "supply-row");
    const label = element("label", "supply-check");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.checked = isNeeded(item);
    checkbox.setAttribute("aria-label", `${item.name}を買う`);
    checkbox.addEventListener("change", () => changeNeeded(item, checkbox.checked));
    const details = element("div");
    const status = element("span", "supply-state", checkbox.checked ? "買う" : "いまは不要");
    details.append(element("strong", "", item.name), status);
    label.append(checkbox, details);
    if (!itemControls.has(item.id)) {
      itemControls.set(item.id, []);
    }
    itemControls.get(item.id).push({ checkbox, status });

    const actions = element("div", "supply-actions");
    const editButton = element("button", "", "編集");
    editButton.type = "button";
    editButton.setAttribute("aria-label", `${item.name}：編集`);
    editButton.addEventListener("click", () => openEditor(item, editButton));
    actions.append(editButton);
    row.append(label, actions);
    return row;
  }

  function renderList() {
    const groups = groupItems(items);
    itemControls.clear();
    shopCounts.length = 0;
    shopList.replaceChildren();
    if (groups.length === 0) {
      shopList.append(element("p", "empty-message", "日用品を追加してください。"));
      return;
    }

    for (const group of groups) {
      const card = element("section", "panel shop-card");
      const heading = element("div", "shop-heading");
      heading.append(element("h2", "", group.name));
      const count = element("span", "shop-count");
      heading.append(count);
      shopCounts.push({ group, count });

      const rows = element("ul", "supply-items");
      group.items.sort((first, second) =>
        Number(second.needed) - Number(first.needed) || byName(first.name, second.name),
      );
      rows.append(...group.items.map(renderItem));
      card.append(heading, rows);
      shopList.append(card);
    }
    updateShopCounts();
  }

  async function load() {
    const success = await runOperation(listStatus, "読み込み中…", "一覧を読み込めませんでした。再読み込みしてください。", async () => {
      const { records } = await api("list");
      const nextItems = [];
      const nextShops = new Set();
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
        if (data?.type === SHOP_TYPE && typeof data.name === "string") {
          nextShops.add(data.name);
        }
        if (data?.type === ITEM_TYPE && typeof data.name === "string" &&
            typeof data.needed === "boolean" && Array.isArray(data.shops) &&
            data.shops.length > 0 && data.shops.every((shop) => typeof shop === "string")) {
          nextItems.push({ ...data, initialNeeded: data.needed, id: record.id });
          data.shops.forEach((shop) => nextShops.add(shop));
        }
      }
      const nextItemsById = new Map(nextItems.map((item) => {
        item.needed = savedStates.get(item.id) ?? item.initialNeeded;
        return [item.id, item];
      }));
      for (const [id, needed] of pendingStates) {
        const item = nextItemsById.get(id);
        if (!item || item.needed === needed) {
          pendingStates.delete(id);
        }
      }
      items = nextItems;
      shops = nextShops;
      loaded = true;
    });
    if (success) {
      renderList();
    }
  }

  async function saveStates() {
    if (pendingStates.size === 0) {
      return;
    }
    const count = pendingStates.size;
    const success = await runOperation(listStatus, "状態を登録中…", "登録に失敗しました。変更は画面に残っています。", async () => {
      await api("create", {
        rawData: { type: STATE_TYPE, states: Object.fromEntries(pendingStates) },
      });
      for (const item of items) {
        item.needed = isNeeded(item);
      }
      pendingStates.clear();
    });
    if (success) {
      renderList();
      listStatus.textContent = `${count}件の状態を登録しました。`;
    }
  }

  function selectedShops() {
    return [...shopOptions.querySelectorAll("input:checked")].map((checkbox) => checkbox.value);
  }

  function renderShopOptions(selection) {
    const options = [...shops].sort(byName).map((shop) => {
      const label = element("label", "supply-check");
      const checkbox = element("input");
      checkbox.type = "checkbox";
      checkbox.value = shop;
      checkbox.checked = selection.includes(shop);
      label.append(checkbox, element("span", "", shop));
      return label;
    });
    shopOptions.replaceChildren(...options);
  }

  function openEditor(item = null, trigger = addItemButton) {
    editingItem = item;
    editorTrigger = trigger;
    form.reset();
    editorStatus.textContent = "";
    listStatus.textContent = "";
    itemHeading.textContent = item ? "品目を編集" : "品目を追加";
    nameInput.value = item?.name ?? "";
    initialState.hidden = item !== null;
    neededInput.checked = true;
    deleteItemButton.hidden = item === null;
    renderShopOptions(item?.shops ?? []);
    dialog.showModal();
  }

  async function addShop() {
    const name = newShopInput.value.trim();
    if (!name) {
      editorStatus.textContent = "店名を入力してください。";
      newShopInput.focus();
      return;
    }
    const selection = selectedShops();
    if (!shops.has(name)) {
      const success = await runOperation(editorStatus, "店を登録中…", "店を登録できませんでした。", async () => {
        await api("create", { rawData: { type: SHOP_TYPE, name } });
        shops.add(name);
      });
      if (!success) {
        return;
      }
    }
    renderShopOptions([...selection, name]);
    newShopInput.value = "";
    editorStatus.textContent = `${name}を販売店に選びました。`;
    newShopInput.focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    const selection = selectedShops();
    if (!name || selection.length === 0) {
      editorStatus.textContent = name ? "販売店を1つ以上選んでください。" : "品名を入力してください。";
      (name ? shopOptions.querySelector("input") ?? newShopInput : nameInput).focus();
      return;
    }
    const needed = editingItem?.initialNeeded ?? neededInput.checked;
    const rawData = { type: ITEM_TYPE, name, shops: selection, needed };
    const success = await runOperation(editorStatus, "品目を保存中…", "品目を保存できませんでした。再読み込みして確認してください。", async () => {
      if (editingItem) {
        await api("update", { id: editingItem.id, rawData });
        Object.assign(editingItem, { name, shops: selection });
      } else {
        const { record } = await api("create", { rawData });
        items.push({ ...rawData, initialNeeded: needed, id: record.id });
      }
    });
    if (success) {
      renderList();
      dialog.close();
      listStatus.textContent = `${name}を保存しました。`;
    }
  });

  deleteItemButton.addEventListener("click", async () => {
    const { id, name } = editingItem;
    if (!window.confirm(`「${name}」を削除しますか？`)) {
      return;
    }
    const success = await runOperation(editorStatus, "品目を削除中…", "品目を削除できませんでした。", async () => {
      await api("delete", { id });
      items = items.filter((item) => item.id !== id);
      pendingStates.delete(id);
    });
    if (success) {
      renderList();
      dialog.close();
      listStatus.textContent = `${name}を削除しました。`;
    }
  });

  saveStatesButton.addEventListener("click", saveStates);
  refreshButton.addEventListener("click", load);
  addItemButton.addEventListener("click", () => openEditor());
  addShopButton.addEventListener("click", addShop);
  newShopInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      addShop();
    }
  });
  cancelEditButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (busy) {
      event.preventDefault();
    }
  });
  dialog.addEventListener("close", () => {
    (editorTrigger?.isConnected ? editorTrigger : addItemButton).focus();
  });
  setupLogout(logoutButton);
  load();
}

init();

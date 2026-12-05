import { requestJson } from "../../../js/api.js";
import { handleUnauthorized } from "../../../js/auth.js";
import { requireSession, setupLogout } from "../../../js/authenticated-page.js";
import { getSessionToken } from "../../../js/session.js";

const ITEM_TYPE = "daily-supplies-item";
const SHOP_TYPE = "daily-supplies-shop";
const collator = new Intl.Collator("ja");
const byName = (first, second) => collator.compare(first, second);

function readData(record) {
  try {
    return JSON.parse(record.rawData);
  } catch {
    return null;
  }
}

function groupItems(items, shoppingOnly) {
  const groups = new Map();
  for (const item of items) {
    if (shoppingOnly && !item.needed) {
      continue;
    }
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

  const shoppingView = document.querySelector("#shopping-view");
  const allView = document.querySelector("#all-view");
  const refreshButton = document.querySelector("#refresh-button");
  const addItemButton = document.querySelector("#add-item-button");
  const listStatus = document.querySelector("#list-status");
  const shopList = document.querySelector("#shop-list");
  const dialog = document.querySelector("#item-dialog");
  const form = document.querySelector("#item-form");
  const itemHeading = document.querySelector("#item-heading");
  const itemFields = document.querySelector("#item-fields");
  const nameInput = document.querySelector("#item-name");
  const neededInput = document.querySelector("#item-needed");
  const shopOptions = document.querySelector("#shop-options");
  const newShopInput = document.querySelector("#new-shop-name");
  const addShopButton = document.querySelector("#add-shop-button");
  const deleteItemButton = document.querySelector("#delete-item-button");
  const cancelEditButton = document.querySelector("#cancel-edit-button");
  const editorStatus = document.querySelector("#editor-status");
  const logoutButton = document.querySelector("#logout-button");

  let items = [];
  let shops = new Set();
  let shoppingOnly = true;
  let loaded = false;
  let busy = false;
  let editingItem = null;
  let editorTrigger = null;

  function setBusy(value) {
    busy = value;
    refreshButton.disabled = value;
    addItemButton.disabled = value || !loaded;
    itemFields.disabled = value;
    shopList.querySelectorAll("button").forEach((button) => {
      button.disabled = value;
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

  function itemButton(label, item, onClick) {
    const button = element("button", "", label);
    button.type = "button";
    button.disabled = busy;
    button.setAttribute("aria-label", `${item.name}：${label}`);
    button.addEventListener("click", () => onClick(button));
    return button;
  }

  function renderItem(item) {
    const row = element("li", "supply-row");
    const details = element("div");
    details.append(element("strong", "", item.name));
    if (!shoppingOnly) {
      details.append(element("span", "supply-state", item.needed ? "買う" : "いまは不要"));
    }

    const actions = element("div", "supply-actions");
    actions.append(itemButton(item.needed ? "購入済み" : "買う", item, (button) => {
      changeNeeded(item, button);
    }));
    if (!shoppingOnly) {
      actions.append(itemButton("編集", item, (button) => openEditor(item, button)));
    }
    row.append(details, actions);
    return row;
  }

  function renderList() {
    const groups = groupItems(items, shoppingOnly);
    const totalNeeded = items.filter((item) => item.needed).length;
    shopList.replaceChildren();
    if (groups.length === 0) {
      const message = shoppingOnly ? "買うものはありません。" : "日用品を追加してください。";
      shopList.append(element("p", "empty-message", message));
      return;
    }

    for (const group of groups) {
      const card = element("section", "panel shop-card");
      const heading = element("div", "shop-heading");
      heading.append(element("h2", "", group.name));
      if (totalNeeded > 0) {
        const complete = group.neededCount === totalNeeded;
        const count = `${group.neededCount}/${totalNeeded}品${complete ? " · 全品そろう" : ""}`;
        heading.append(element("span", complete ? "shop-count complete" : "shop-count", count));
      }

      const rows = element("ul", "supply-items");
      group.items.sort((first, second) =>
        Number(second.needed) - Number(first.needed) || byName(first.name, second.name),
      );
      rows.append(...group.items.map(renderItem));
      card.append(heading, rows);
      shopList.append(card);
    }
  }

  function changeView(onlyNeeded) {
    shoppingOnly = onlyNeeded;
    for (const [button, selected] of [[shoppingView, onlyNeeded], [allView, !onlyNeeded]]) {
      button.classList.toggle("active", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
    if (loaded) {
      renderList();
    }
  }

  async function load() {
    const success = await runOperation(listStatus, "読み込み中…", "一覧を読み込めませんでした。再読み込みしてください。", async () => {
      const { records } = await api("list");
      const nextItems = [];
      const nextShops = new Set();
      for (const record of records) {
        const data = readData(record);
        if (data?.type === SHOP_TYPE && typeof data.name === "string") {
          nextShops.add(data.name);
        }
        if (data?.type === ITEM_TYPE && typeof data.name === "string" &&
            typeof data.needed === "boolean" && Array.isArray(data.shops) &&
            data.shops.length > 0 && data.shops.every((shop) => typeof shop === "string")) {
          nextItems.push({ ...data, id: record.id });
          data.shops.forEach((shop) => nextShops.add(shop));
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

  async function changeNeeded(item, button) {
    const restoreFocus = document.activeElement === button;
    const success = await runOperation(listStatus, "状態を保存中…", "状態を保存できませんでした。再読み込みして確認してください。", async () => {
      const { record } = await api("read", { id: item.id });
      const data = readData(record);
      if (data?.type !== ITEM_TYPE) {
        throw new Error("品目が見つかりません。");
      }
      const updated = { ...data, needed: !item.needed };
      if (data.needed !== updated.needed) {
        await api("update", { id: item.id, rawData: updated });
      }
      Object.assign(item, updated);
      item.shops.forEach((shop) => shops.add(shop));
    });
    if (success) {
      renderList();
      listStatus.textContent = `${item.name}を「${item.needed ? "買う" : "いまは不要"}」にしました。`;
      if (restoreFocus && document.activeElement === document.body) {
        (shoppingOnly ? shoppingView : allView).focus();
      }
    } else if (restoreFocus && document.activeElement === document.body && button.isConnected) {
      button.focus();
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
    neededInput.checked = item?.needed ?? true;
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
    const rawData = { type: ITEM_TYPE, name, shops: selection, needed: neededInput.checked };
    const success = await runOperation(editorStatus, "品目を保存中…", "品目を保存できませんでした。再読み込みして確認してください。", async () => {
      if (editingItem) {
        await api("update", { id: editingItem.id, rawData });
        Object.assign(editingItem, rawData);
      } else {
        const { record } = await api("create", { rawData });
        items.push({ ...rawData, id: record.id });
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
    });
    if (success) {
      renderList();
      dialog.close();
      listStatus.textContent = `${name}を削除しました。`;
    }
  });

  shoppingView.addEventListener("click", () => changeView(true));
  allView.addEventListener("click", () => changeView(false));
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
    (editorTrigger?.isConnected ? editorTrigger : allView).focus();
  });
  setupLogout(logoutButton);
  load();
}

init();

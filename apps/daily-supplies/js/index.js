import { requestJson } from "../../../js/api.js";
import { handleUnauthorized } from "../../../js/auth.js";
import { setupLogout } from "../../../js/authenticated-page.js";
import { redirectToLogin } from "../../../js/navigation.js";
import { clearSessionToken, getSessionToken } from "../../../js/session.js";
import { fetchItems, ITEM_TYPE, loadSnapshot, saveSnapshot, STATE_TYPE } from "./store.js";

const collator = new Intl.Collator("ja");
const byName = (first, second) => collator.compare(first, second);
const stateLabel = (needed) => needed ? "必要" : "いまは不要";

function groupItems(items) {
  const groups = new Map();
  for (const item of items) {
    for (const name of new Set(item.shops)) {
      if (!groups.has(name)) {
        groups.set(name, { name, items: [] });
      }
      const group = groups.get(name);
      group.items.push(item);
    }
  }
  return [...groups.values()].sort(
    (first, second) => second.items.length - first.items.length || byName(first.name, second.name),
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
  const toolbar = document.querySelector(".supplies-toolbar");
  const footer = document.querySelector(".supplies-footer");
  const snapshotNotice = document.querySelector("#snapshot-notice");
  const snapshotMessage = document.querySelector("#snapshot-message");
  const loginButton = document.querySelector("#login-button");
  const modeButtons = document.querySelectorAll("[data-mode]");
  const addItemButton = document.querySelector("#add-item-button");
  const saveStatesButton = document.querySelector("#save-states-button");
  const listStatus = document.querySelector("#list-status");
  const shopList = document.querySelector("#shop-list");
  const dialog = document.querySelector("#item-dialog");
  const form = document.querySelector("#item-form");
  const itemHeading = document.querySelector("#item-heading");
  const itemFields = document.querySelector("#item-fields");
  const nameInput = document.querySelector("#item-name");
  const shopOptions = document.querySelector("#shop-options");
  const newShopInput = document.querySelector("#new-shop-name");
  const addShopButton = document.querySelector("#add-shop-button");
  const deleteItemButton = document.querySelector("#delete-item-button");
  const cancelEditButton = document.querySelector("#cancel-edit-button");
  const editorStatus = document.querySelector("#editor-status");
  const logoutButton = document.querySelector("#logout-button");

  let items = [];
  const pendingStates = new Map();
  const recentPurchases = new Set();
  let mode = "shopping";
  let loaded = false;
  let readOnly = false;
  let busy = false;
  let editingItem = null;
  let editorTrigger = null;

  function updateSaveButton() {
    saveStatesButton.disabled = busy || pendingStates.size === 0;
  }

  function setBusy(value) {
    busy = value;
    modeButtons.forEach((button) => { button.disabled = value; });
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

  function changeNeeded(item, needed) {
    if (needed) {
      recentPurchases.delete(item.id);
    }
    if (needed === item.needed) {
      pendingStates.delete(item.id);
    } else {
      pendingStates.set(item.id, needed);
    }
    listStatus.textContent = "";
    updateSaveButton();
  }

  function itemAction(text, item) {
    const button = element("button", "", text);
    button.type = "button";
    button.setAttribute("aria-label", `${item.name}：${text}`);
    return button;
  }

  function renderRegistrationItem(item) {
    const row = element("li", "supply-row");
    const label = element("label", "supply-check");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.value = item.id;
    checkbox.checked = isNeeded(item);
    checkbox.setAttribute("aria-label", `${item.name}：必要`);
    const details = element("div");
    checkbox.addEventListener("change", () => {
      const hadFocus = document.activeElement === checkbox;
      changeNeeded(item, checkbox.checked);
      renderList();
      if (hadFocus) {
        const updated = [...shopList.querySelectorAll("input")].find((input) => input.value === checkbox.value);
        updated?.focus({ preventScroll: true });
      }
    });
    details.append(
      element("strong", "", item.name),
      element("span", "supply-state", stateLabel(checkbox.checked)),
    );
    label.append(checkbox, details);
    row.append(label);
    return row;
  }

  function renderEditingItem(item) {
    const row = element("li", "supply-row");
    const details = element("div", "supply-details");
    details.append(
      element("strong", "", item.name),
      element("span", "supply-state", [...new Set(item.shops)].sort(byName).join("、")),
    );
    const actions = element("div", "supply-actions");
    const editButton = itemAction("編集", item);
    editButton.addEventListener("click", () => openEditor(item, editButton));
    actions.append(editButton);
    row.append(details, actions);
    return row;
  }

  function renderShoppingItem(item) {
    const needed = isNeeded(item);
    const row = element("li", "supply-row");
    row.classList.toggle("purchased", !needed);
    if (readOnly) {
      row.append(element("strong", "supply-details", item.name));
      return row;
    }
    const actions = element("div", "supply-actions");
    const button = itemAction(needed ? "購入済み" : "元に戻す", item);
    button.addEventListener("click", () => {
      const hadFocus = document.activeElement === button;
      const buttonIndex = [...shopList.querySelectorAll("button")].indexOf(button);
      if (needed) {
        recentPurchases.add(item.id);
      }
      changeNeeded(item, !needed);
      renderList();
      if (hadFocus) {
        shopList.querySelectorAll("button")[buttonIndex]?.focus({ preventScroll: true });
      }
    });
    actions.append(button);
    row.append(element("strong", "supply-details", item.name), actions);
    return row;
  }

  function renderShoppingList(visibleItems) {
    // Keep the shop and row order stable while purchases can still be undone.
    const groups = groupItems(visibleItems);
    const totalNeeded = visibleItems.filter(isNeeded).length;
    for (const group of groups) {
      const section = element("section", "shop-group");
      const heading = element("div", "shop-heading");
      heading.append(element("h2", "", group.name));
      const count = group.items.filter(isNeeded).length;
      const complete = totalNeeded > 0 && count === totalNeeded;
      const label = count === 0 ? "残りなし" : `${count}/${totalNeeded}品`;
      heading.append(element("span", complete ? "shop-count complete" : "shop-count", label));

      const rows = element("ul", "supply-items");
      rows.append(...group.items.map(renderShoppingItem));
      section.append(heading, rows);
      shopList.append(section);
    }
  }

  function renderList() {
    shopList.replaceChildren();
    const sortedItems = [...items].sort((first, second) => byName(first.name, second.name));
    if (mode === "shopping") {
      const visibleItems = sortedItems.filter((item) => isNeeded(item) || recentPurchases.has(item.id));
      if (visibleItems.length) {
        renderShoppingList(visibleItems);
      } else {
        shopList.append(element("p", "empty-message", "買うものはありません。"));
      }
    } else if (sortedItems.length) {
      const rows = element("ul", "supply-items");
      if (mode === "registration") {
        sortedItems.sort((first, second) => Number(isNeeded(second)) - Number(isNeeded(first)));
      }
      rows.append(...sortedItems.map(mode === "registration" ? renderRegistrationItem : renderEditingItem));
      shopList.append(rows);
    } else {
      shopList.append(element("p", "empty-message", "日用品を追加してください。"));
    }
  }

  function changeMode(nextMode) {
    if (mode === nextMode) {
      return;
    }
    mode = nextMode;
    for (const button of modeButtons) {
      const active = button.dataset.mode === mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    addItemButton.hidden = mode !== "editing";
    saveStatesButton.hidden = mode === "editing";
    if (loaded) {
      listStatus.textContent = "";
      renderList();
    }
  }

  function showSnapshot() {
    readOnly = true;
    toolbar.hidden = true;
    footer.hidden = true;
    snapshotNotice.hidden = false;
    const snapshot = loadSnapshot();
    if (!snapshot) {
      snapshotMessage.textContent = "このブラウザーには、まだ日用品データの複製がありません。一度ログインすると、次回からログインなしで表示できます。";
      return;
    }
    snapshotMessage.textContent = `未ログインのため、このブラウザーに保存された複製を表示しています（${snapshot.savedAt.toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" })} 時点）。最新の内容ではない可能性があります。変更するにはログインしてください。`;
    items = snapshot.items;
    renderList();
  }

  async function load() {
    let expired = false;
    const success = await runOperation(listStatus, "読み込み中…", "一覧を読み込めませんでした。再読み込みしてください。", async () => {
      const fetched = await fetchItems();
      if (fetched === null) {
        expired = true;
        return;
      }
      items = fetched;
      loaded = true;
    });
    if (expired) {
      clearSessionToken();
      showSnapshot();
    } else if (success) {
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
      recentPurchases.clear();
      saveSnapshot(items);
    });
    if (success) {
      renderList();
      listStatus.textContent = `${count}件の状態を登録しました。`;
    }
  }

  function selectedShops() {
    return [...shopOptions.querySelectorAll("input:checked")].map((checkbox) => checkbox.value);
  }

  function renderShopOptions(shops, selection = shops) {
    const options = [...new Set(shops)].sort(byName).map((shop) => {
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
    deleteItemButton.hidden = item === null;
    renderShopOptions(item?.shops ?? []);
    dialog.showModal();
  }

  function addShop() {
    const name = newShopInput.value.trim();
    if (!name) {
      editorStatus.textContent = "店名を入力してください。";
      newShopInput.focus();
      return;
    }
    const shops = Array.from(shopOptions.querySelectorAll("input"), (input) => input.value);
    renderShopOptions([...shops, name], [...selectedShops(), name]);
    newShopInput.value = "";
    editorStatus.textContent = "";
    newShopInput.focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = nameInput.value.trim();
    if (newShopInput.value.trim()) {
      addShop();
    }
    const selection = selectedShops();
    if (!name || selection.length === 0) {
      editorStatus.textContent = name ? "販売店を1つ以上指定してください。" : "品名を入力してください。";
      (name ? shopOptions.querySelector("input") ?? newShopInput : nameInput).focus();
      return;
    }
    const needed = editingItem?.initialNeeded ?? false;
    const rawData = { type: ITEM_TYPE, name, shops: selection, needed };
    const success = await runOperation(editorStatus, "品目を保存中…", "品目を保存できませんでした。再読み込みして確認してください。", async () => {
      if (editingItem) {
        await api("update", { id: editingItem.id, rawData });
        Object.assign(editingItem, { name, shops: selection });
      } else {
        const { record } = await api("create", { rawData });
        items.push({ ...rawData, initialNeeded: needed, id: record.id });
      }
      saveSnapshot(items);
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
      recentPurchases.delete(id);
      saveSnapshot(items);
    });
    if (success) {
      renderList();
      dialog.close();
      listStatus.textContent = `${name}を削除しました。`;
    }
  });

  modeButtons.forEach((button) => {
    button.addEventListener("click", () => changeMode(button.dataset.mode));
  });
  saveStatesButton.addEventListener("click", saveStates);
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
  loginButton.addEventListener("click", () => redirectToLogin({ returnAfterLogin: true }));
  setupLogout(logoutButton);
  if (getSessionToken()) {
    load();
  } else {
    showSnapshot();
  }
}

init();

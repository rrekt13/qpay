import {
  apiPost,
  headers as ownerHeaders,
  esc,
  notify,
  ask,
} from "./shared.js";
import { refreshSharedCatalog } from "./catalog.js";
let ownerData;
export async function loadOwnerData() {
  const response = await fetch("/api/admin/data", {
    headers: ownerHeaders(),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("owner_only");
  ownerData = await response.json();
  document.getElementById("admin-button").hidden = false;
  renderOwnerAdmin();
}
export const openAdmin = async function () {
  try {
    await loadOwnerData();
    await loadFoxReloadCategories();
    document.getElementById("owner-admin-dialog").showModal();
  } catch (error) {
    notify(
      "Панель доступна владельцу из Telegram. Открой Mini App через своего бота.",
    );
  }
};
function showOwnerTab(name, button) {
  ["orders", "products", "categories"].forEach(
    (key) =>
      (document.getElementById("owner-tab-" + key).hidden = key !== name),
  );
  document
    .querySelectorAll(".owner-tabs .filter")
    .forEach((item) => item.classList.remove("active"));
  button.classList.add("active");
}
function renderOwnerAdmin() {
  if (!ownerData) return;
  renderOwnerOrders();
  renderOwnerProducts();
  renderOwnerCategories();
}
function renderOwnerOrders() {
  const target = document.getElementById("owner-orders-list"),
    list = ownerData.orders || [];
  if (!list.length) {
    target.innerHTML = '<p class="digital-note">Заявок пока нет.</p>';
    return;
  }
  target.innerHTML = list
    .slice(0, 100)
    .map(
      (o) =>
        `<article class="owner-order"><h3><small>${o.type === "digital" ? "ЦИФРОВОЙ ТОВАР" : "ТЕХНИКА"}</small> · ${esc(o.id)} · ${esc(o.product_name || "Заявка")}</h3><p>${esc(o.client_message || o.wish || "")}<br><br>Клиент: ${esc(o.client_name || "—")} · ${esc(o.username || "—")}<br>Создана: ${esc((o.created_at || "").replace("T", " ").slice(0, 16))}</p>${o.notification_status === "sent" ? "" : '<p class="admin-note">Сообщение владельцу не доставлено. Заявка сохранена; проверь доступ бота к личным сообщениям.</p>'}<form data-owner-order="${esc(o.id)}"><div class="field"><label>Статус</label><select name="status">${(ownerData.statuses || []).map((s) => `<option ${s === o.status ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></div><div class="field"><label>Трек-номер</label><input name="tracking" maxlength="120" value="${esc(o.tracking || "")}" placeholder="Добавить после отправки"></div><div class="field"><label>Заметка только для меня</label><textarea name="note" maxlength="500">${esc(o.note || "")}</textarea></div><button class="action" type="submit">Сохранить и уведомить клиента</button></form></article>`,
    )
    .join("");
}
async function saveOwnerOrder(event, id) {
  event.preventDefault();
  const form = event.target;
  try {
    await apiPost("/api/admin/order", {
      id,
      status: form.elements.status.value,
      tracking: form.elements.tracking.value,
      note: form.elements.note.value,
    });
    await loadOwnerData();
    notify(
      "Заявка обновлена. Клиент получит сообщение, если изменился статус.",
    );
  } catch (error) {
    notify("Не удалось сохранить заявку: " + error.message);
  }
}
async function loadFoxReloadCategories() {
  const select = document.getElementById("foxreload-provider-category"),
    target = document.getElementById("foxreload-results");
  select.innerHTML = '<option value="">Загружаю категории…</option>';
  try {
    const response = await fetch("/api/admin/foxreload/categories", {
        headers: ownerHeaders(),
        cache: "no-store",
      }),
      data = await response.json();
    if (!response.ok) throw new Error(data.error || "foxreload_error");
    const categories = data.categories || [];
    select.innerHTML =
      '<option value="">Выбери категорию FoxReload</option>' +
      categories
        .map(
          (c) =>
            '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>",
        )
        .join("");
    if (!categories.length)
      target.innerHTML = "<small>FoxReload не вернул категории.</small>";
  } catch (error) {
    const messages = {
      foxreload_not_configured:
        "Добавь FOXRELOAD_API_KEY в секреты Bothost и перезапусти бота.",
      foxreload_auth_failed: "FoxReload отклонил ключ или IP Bothost.",
      foxreload_rate_limited: "FoxReload временно ограничил запросы.",
      foxreload_unavailable: "FoxReload сейчас не отвечает.",
    };
    select.innerHTML = '<option value="">Категории недоступны</option>';
    target.innerHTML =
      "<small>" +
      esc(
        messages[error.message] || "Не удалось загрузить категории FoxReload.",
      ) +
      "</small>";
  }
}
let foxReloadSearchResults = [];
async function searchFoxReload() {
  const query = document.getElementById("foxreload-query").value.trim(),
    target = document.getElementById("foxreload-results"),
    button = document.getElementById("foxreload-search-button"),
    category = document.getElementById("foxreload-provider-category").value;
  if (!category) {
    target.innerHTML = "<small>Сначала выбери категорию FoxReload.</small>";
    return;
  }
  if (query.length < 2) {
    target.innerHTML = "<small>Введи хотя бы 2 символа.</small>";
    return;
  }
  button.disabled = true;
  button.textContent = "Ищем…";
  target.innerHTML = "<small>Запрашиваю каталог FoxReload…</small>";
  try {
    const response = await fetch(
        "/api/admin/foxreload/search?q=" +
          encodeURIComponent(query) +
          "&category=" +
          encodeURIComponent(category),
        { headers: ownerHeaders(), cache: "no-store" },
      ),
      data = await response.json();
    if (!response.ok) throw new Error(data.error || "foxreload_error");
    foxReloadSearchResults = data.products || [];
    target.innerHTML = foxReloadSearchResults.length
      ? foxReloadSearchResults
          .map(
            (p, i) =>
              `<div class="admin-product"><span>${esc(p.name)}<small> · Закупка FoxReload: ${esc(p.price || "цена не указана")} ${esc(p.currency || "")} ${p.region ? "· " + esc(p.region) : ""} ${p.available === false ? "· Нет в наличии" : ""}</small></span><button type="button" data-foxreload-index="${i}">Импортировать скрытым</button></div>`,
          )
          .join("")
      : "<small>Ничего не найдено.</small>";
  } catch (error) {
    const messages = {
      foxreload_not_configured:
        "Добавь FOXRELOAD_API_KEY в секретные переменные Bothost и перезапусти бота.",
      foxreload_auth_failed:
        "FoxReload отклонил ключ или доступ с IP Bothost. Проверь ключ и IP-ограничение.",
      foxreload_rate_limited:
        "FoxReload временно ограничил запросы. Попробуй позже.",
      foxreload_unavailable: "FoxReload сейчас не отвечает. Попробуй позже.",
    };
    target.innerHTML = `<small>${esc(messages[error.message] || "Не удалось получить каталог FoxReload.")}</small>`;
  } finally {
    button.disabled = false;
    button.textContent = "Искать";
  }
}
document
  .getElementById("foxreload-search-button")
  .addEventListener("click", searchFoxReload);
document
  .getElementById("foxreload-query")
  .addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchFoxReload();
    }
  });
document
  .getElementById("foxreload-results")
  .addEventListener("click", async (event) => {
    const button = event.target.closest("[data-foxreload-index]");
    if (!button) return;
    const product =
        foxReloadSearchResults[Number(button.dataset.foxreloadIndex)],
      categoryId = document.getElementById("foxreload-category").value;
    if (!product || !categoryId) {
      notify("Сначала выбери категорию магазина.");
      return;
    }
    button.disabled = true;
    try {
      await apiPost("/api/admin/foxreload/import", {
        supplier_product_id: product.id,
        name: product.name,
        region: product.region,
        cost: product.price,
        currency: product.currency,
        categoryId,
      });
      await loadOwnerData();
      await refreshSharedCatalog();
      notify(
        "Товар импортирован скрытым. Проверь закупочную цену, укажи розничную цену и опубликуй его вручную.",
      );
    } catch (error) {
      const messages = {
        foxreload_product_exists: "Этот товар уже импортирован.",
        foxreload_not_configured:
          "Добавь FOXRELOAD_API_KEY в секреты Bothost и перезапусти бота.",
      };
      notify(messages[error.message] || "Не удалось импортировать товар.");
    } finally {
      button.disabled = false;
    }
  });
function ownerProductRows() {
  const consoleItems = (ownerData.consoleProducts || []).map((p) => ({
    ...p,
    type: "console",
    name: p.name || "",
    variant: p.meta || "",
    image: p.img || "",
  }));
  const digitalItems = (ownerData.digitalProducts || []).map((p) => ({
    ...p,
    type: "digital",
    name: p.title || "",
    categoryId: p.category_id || "",
    variant: p.variant || "",
    image: p.image || "",
  }));
  return [...consoleItems, ...digitalItems];
}
function renderOwnerProducts() {
  const items = ownerProductRows(),
    target = document.getElementById("owner-product-list");
  target.innerHTML =
    items
      .map(
        (p) =>
          `<div class="admin-product"><span>${esc(p.name)}<small> · ${p.type === "digital" ? "Цифровой товар" : "Техника"} · ${esc(p.price || "Уточняется")}${p.supplier === "foxreload" ? " · FoxReload закупка " + esc(p.supplier_cost || "—") + " " + esc(p.supplier_currency || "") : ""}</small></span><button type="button" data-edit-product="${esc(p.id)}">Изменить</button><button type="button" data-delete-product="${esc(p.id)}" data-type="${p.type}">Удалить</button></div>`,
      )
      .join("") || "<small>Товаров пока нет.</small>";
  const select = document.getElementById("owner-product-category"),
    current = select.value;
  select.innerHTML = (ownerData.categories || [])
    .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`)
    .join("");
  if ((ownerData.categories || []).some((c) => c.id === current))
    select.value = current;
  document.getElementById("foxreload-category").innerHTML = (
    ownerData.categories || []
  )
    .map(
      (c) => '<option value="' + esc(c.id) + '">' + esc(c.name) + "</option>",
    )
    .join("");
  document.getElementById("owner-console-brand-options").innerHTML = (
    ownerData.consoleCategories || []
  )
    .map((c) => `<option value="${esc(c.name)}"></option>`)
    .join("");
  toggleOwnerCategory();
}
function toggleOwnerCategory() {
  const digital =
    document.getElementById("owner-product-type").value === "digital";
  document.getElementById("owner-category-field").hidden = !digital;
  document.getElementById("owner-product-image-hint").textContent = digital
    ? "Для цифрового товара: квадрат 800×800 px, PNG/WebP/JPG, логотип или обложка по центру с полями. До 2 МБ. Для SVG — квадратный viewBox 1024×1024."
    : "Для приставки: квадрат 1000×1000 px, PNG/WebP/JPG, консоль целиком и по центру; прозрачный фон по возможности. До 2 МБ. Для SVG — квадратный viewBox 1024×1024.";
}
function editOwnerProduct(id) {
  const p = ownerProductRows().find((item) => item.id === id);
  if (!p) return;
  document.getElementById("owner-product-id").value = p.id;
  document.getElementById("owner-product-type").value = p.type;
  document.getElementById("owner-product-name").value = p.name;
  document.getElementById("owner-product-brand").value = p.brand || "";
  document.getElementById("owner-product-variant").value = p.variant || "";
  document.getElementById("owner-product-price").value = p.price || "";
  document.getElementById("owner-product-status").value =
    p.status || "Под заказ";
  document.getElementById("owner-product-description").value =
    p.description || "";
  document.getElementById("owner-product-image").value = (
    p.image || ""
  ).startsWith("https://")
    ? p.image
    : "";
  document.getElementById("owner-product-category").value = p.categoryId || "";
  document.getElementById("owner-product-file").value = "";
  toggleOwnerCategory();
  document
    .getElementById("owner-product-name")
    .scrollIntoView({ behavior: "smooth", block: "center" });
}
function resetOwnerProduct() {
  document.getElementById("owner-product-form").reset();
  document.getElementById("owner-product-id").value = "";
  toggleOwnerCategory();
}
async function deleteOwnerProduct(id, type) {
  if (!(await ask("Удалить эту позицию из общего каталога?"))) return;
  try {
    await apiPost("/api/admin/catalog", {
      entity: "product",
      action: "delete",
      id,
      type,
    });
    await loadOwnerData();
    await refreshSharedCatalog();
  } catch (error) {
    notify("Не удалось удалить товар: " + error.message);
  }
}
document
  .getElementById("owner-product-type")
  .addEventListener("change", toggleOwnerCategory);
document
  .getElementById("owner-product-form")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      let image = document.getElementById("owner-product-image").value.trim();
      const file = document.getElementById("owner-product-file").files?.[0];
      if (file) {
        if (file.size > 2 * 1024 * 1024) throw new Error("Фото больше 2 МБ");
        if (
          !["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(
            file.type,
          )
        )
          throw new Error("Можно загрузить PNG, JPG, WebP или безопасный SVG");
        if (
          !["image/png", "image/jpeg", "image/webp", "image/svg+xml"].includes(
            file.type,
          )
        )
          throw new Error("Можно загрузить PNG, JPG, WebP или безопасный SVG");
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const upload = await apiPost("/api/admin/upload", { data });
        image = upload.url;
      }
      await apiPost("/api/admin/catalog", {
        entity: "product",
        action: "save",
        id: document.getElementById("owner-product-id").value,
        type: document.getElementById("owner-product-type").value,
        name: document.getElementById("owner-product-name").value,
        brand: document.getElementById("owner-product-brand").value,
        variant: document.getElementById("owner-product-variant").value,
        price: document.getElementById("owner-product-price").value,
        status: document.getElementById("owner-product-status").value,
        description: document.getElementById("owner-product-description").value,
        image,
        categoryId: document.getElementById("owner-product-category").value,
      });
      resetOwnerProduct();
      await loadOwnerData();
      await refreshSharedCatalog();
      notify("Товар сохранён в общем каталоге.");
    } catch (error) {
      notify("Не удалось сохранить товар: " + error.message);
    }
  });
function renderOwnerCategories() {
  const target = document.getElementById("owner-category-list");
  const digital = (ownerData.categories || []).map((c) => ({
    ...c,
    type: "digital",
    count: (ownerData.digitalProducts || []).filter(
      (p) => p.category_id === c.id,
    ).length,
  }));
  const hardware = (ownerData.consoleCategories || []).map((c) => ({
    ...c,
    type: "console",
    count: (ownerData.consoleProducts || []).filter((p) => p.brand === c.name)
      .length,
  }));
  target.innerHTML =
    [...hardware, ...digital]
      .map(
        (c) =>
          `<div class="admin-product"><span>${esc(c.icon || "◇")} ${esc(c.name)}<small> · ${c.type === "console" ? "Бренд техники" : "Цифровая категория"} · ${c.count} товаров</small></span><button type="button" data-edit-category="${esc(c.id)}" data-type="${c.type}">Изменить</button><button type="button" data-delete-category="${esc(c.id)}" data-type="${c.type}">Удалить</button></div>`,
      )
      .join("") || "<small>Категорий пока нет.</small>";
}
function editOwnerCategory(id, type) {
  const list =
    type === "console"
      ? ownerData.consoleCategories || []
      : ownerData.categories || [];
  const item = list.find((c) => c.id === id);
  if (!item) return;
  document.getElementById("owner-category-id").value = item.id;
  document.getElementById("owner-category-type").value = type;
  document.getElementById("owner-category-name").value = item.name;
  document.getElementById("owner-category-icon").value = item.icon || "";
}
document
  .getElementById("owner-category-form")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await apiPost("/api/admin/catalog", {
        entity: "category",
        type: document.getElementById("owner-category-type").value,
        action: "save",
        id: document.getElementById("owner-category-id").value,
        name: document.getElementById("owner-category-name").value,
        icon: document.getElementById("owner-category-icon").value,
      });
      document.getElementById("owner-category-form").reset();
      document.getElementById("owner-category-id").value = "";
      await loadOwnerData();
      await refreshSharedCatalog();
    } catch (error) {
      notify("Не удалось сохранить категорию: " + error.message);
    }
  });
async function deleteOwnerCategory(id, type) {
  if (
    !(await ask(
      type === "console"
        ? "Удалить бренд техники? Если к нему привязаны товары, сначала перенеси их на другой бренд."
        : "Удалить цифровую категорию и товары в ней?",
    ))
  )
    return;
  try {
    await apiPost("/api/admin/catalog", {
      entity: "category",
      type,
      action: "delete",
      id,
    });
    await loadOwnerData();
    await refreshSharedCatalog();
  } catch (error) {
    notify(
      error.message === "category_in_use"
        ? "Сначала измени бренд у связанных товаров."
        : "Не удалось удалить категорию: " + error.message,
    );
  }
}
const ownerDialog = document.getElementById("owner-admin-dialog");
ownerDialog.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const {
    ownerTab,
    resetOwner,
    editProduct,
    deleteProduct,
    editCategory,
    deleteCategory,
    type,
  } = button.dataset;
  if (ownerTab) showOwnerTab(ownerTab, button);
  if (resetOwner !== undefined) resetOwnerProduct();
  if (editProduct) editOwnerProduct(editProduct);
  if (deleteProduct) deleteOwnerProduct(deleteProduct, type);
  if (editCategory) editOwnerCategory(editCategory, type);
  if (deleteCategory) deleteOwnerCategory(deleteCategory, type);
});
ownerDialog.addEventListener("submit", (event) => {
  const id = event.target.dataset.ownerOrder;
  if (id) saveOwnerOrder(event, id);
});

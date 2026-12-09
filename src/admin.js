import {
  apiPost,
  headers as ownerHeaders,
  esc,
  notify,
  ask,
} from "./shared.js";
import { photo, refreshSharedCatalog } from "./catalog.js";
import { storeMark } from "./store-marks.js";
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
    void loadFoxReloadCategories();
    document.getElementById("owner-admin-dialog").showModal();
  } catch (error) {
    notify(
      "Панель доступна владельцу из Telegram. Открой Mini App через своего бота.",
    );
  }
};
function showOwnerTab(name, button) {
  ["orders", "console", "digital"].forEach(
    (key) =>
      (document.getElementById("owner-tab-" + key).hidden = key !== name),
  );
  document
    .querySelectorAll(".owner-tabs .filter")
    .forEach((item) => {
      item.classList.toggle("active", item === button);
      item.setAttribute("aria-pressed", item === button);
    });
}
function renderOwnerAdmin() {
  if (!ownerData) return;
  renderOwnerOrders();
  workspaces.forEach(renderWorkspace);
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
const ownerDialog = document.getElementById("owner-admin-dialog");
const workspaces = new Map();
const preparedImages = new WeakMap();
const statuses = ["Под заказ", "В наличии", "Уточнить наличие", "Временно нет", "Скрыт"];
const option = (value, label) => '<option value="' + esc(value) + '">' + esc(label) + '</option>';

function createWorkspace(root) {
  const type = root.dataset.ownerWorkspace;
  const digital = type === "digital";
  const groupName = digital ? "категорию" : "бренд";
  root.innerHTML = '<div class="owner-subtabs"><button type="button" data-view="products" aria-pressed="true">Товары</button><button type="button" data-view="groups" aria-pressed="false">' +
    (digital ? "Категории" : "Бренды") + '</button></div>' +
    '<section data-owner-section="products"><div class="owner-toolbar"><label>' + (digital ? 'Категория' : 'Бренд') +
    '<select data-owner-filter></select></label><button type="button" class="action" data-action="new-product">Добавить товар</button></div>' +
    '<form data-editor="product" hidden><h3></h3><input name="id" type="hidden"><label>Название<input name="name" maxlength="100" required></label>' +
    (digital ? '<label>Категория<select name="categoryId" required></select></label><label>Бренд или сервис<input name="brand" maxlength="60"></label>' :
      '<label>Бренд<input name="brand" maxlength="60" list="owner-brand-options" required></label><datalist id="owner-brand-options"></datalist>') +
    '<label>' + (digital ? 'Регион / номинал' : 'Модель / версия') + '<input name="variant" maxlength="100"></label>' +
    '<div class="admin-grid"><label>Цена<input name="price" maxlength="60"></label><label>Наличие<select name="status">' +
    statuses.map(s => option(s,s)).join("") + '</select></label></div><label>Описание<textarea name="description" maxlength="500"></textarea></label>' +
    (!digital ? '<details><summary>Цены по состоянию, доставка и комплект</summary><div class="admin-grid"><label>Как новая<input name="priceNew" maxlength="60"></label><label>Хорошее<input name="priceGood" maxlength="60"></label><label>Рабочая<input name="priceBudget" maxlength="60"></label><label>Срок доставки<input name="delivery" maxlength="80" placeholder="7–14 дней"></label></div><label>В комплекте<input name="included" maxlength="200"></label></details>' : '') +
    '<div data-preview class="owner-preview" hidden></div><label>Источник и лицензия<input name="license" maxlength="500"></label><small data-image-weight role="status"></small>' +
    '<label>Или загрузить фото<input name="file" type="file" accept="image/png,image/jpeg,image/webp"></label>' +
    '<div class="owner-editor-actions"><button class="action" type="submit">Сохранить товар</button><button type="button" data-action="cancel-product">Отмена</button></div></form>' +
    '<div data-owner-products></div></section><section data-owner-section="groups" hidden>' +
    '<button type="button" class="action" data-action="new-group">Добавить ' + groupName + '</button>' +
    '<form data-editor="group" hidden><h3></h3><input name="id" type="hidden"><label>Название<input name="name" maxlength="60" required></label>' +
    '<div data-preview class="owner-preview" hidden></div><label>Источник и лицензия<input name="license" maxlength="500"></label><small data-image-weight role="status"></small>' +
    '<label>Или загрузить логотип<input name="file" type="file" accept="image/png,image/jpeg,image/webp"></label>' +
    '<label data-remove-label class="owner-check" hidden><input name="removeImage" type="checkbox"> Вернуть автоматический значок</label>' +
    '<div class="owner-editor-actions"><button class="action" type="submit">Сохранить</button><button type="button" data-action="cancel-group">Отмена</button></div></form>' +
    '<div data-owner-groups></div></section>';
  if (digital) {
    root.querySelector('[data-owner-section="products"]').append(document.getElementById("owner-foxreload-template").content.cloneNode(true));
  }
  const find = selector => root.querySelector(selector);
  workspaces.set(type, {root, type, digital, groupName, filter:find('[data-owner-filter]'),
    product:find('[data-editor="product"]'), group:find('[data-editor="group"]')});
}
ownerDialog.querySelectorAll("[data-owner-workspace]").forEach(createWorkspace);

const groupsFor = w => (w.digital ? ownerData.categories : ownerData.consoleCategories) || [];
const productsFor = w => (w.digital ? ownerData.digitalProducts : ownerData.consoleProducts) || [];
const productName = (p,w) => (w.digital ? p.title : p.name) || "";
const productGroup = (p,w) => (w.digital ? p.category_id : p.brand) || "";
const groupValue = (g,w) => w.digital ? g.id : g.name;
const groupMark = (g,w) => storeMark(w.digital ? "category" : "brand", g.name, g.id, g.image);
const productPhoto = (p,w) => photo({...p,name:productName(p,w),categoryId:p.category_id},w.type);
const actionButton = (action, id, label) => '<button type="button" data-action="' + action + '" data-id="' + esc(id) + '">' + label + '</button>';

function row(visual, name, description, actions) {
  return '<article class="owner-list-row"><div class="owner-thumb">' + visual +
    '</div><div class="owner-row-text"><strong>' + esc(name) + '</strong><small>' + esc(description) +
    '</small></div><div class="owner-row-actions">' + actions + '</div></article>';
}
function renderProductList(w) {
  const groups = groupsFor(w);
  const products = productsFor(w).filter(p => !w.filter.value || productGroup(p,w) === w.filter.value);
  w.root.querySelector("[data-owner-products]").innerHTML = products.map(p => {
    const group = groups.find(g => groupValue(g,w) === productGroup(p,w));
    return row(productPhoto(p,w),productName(p,w),[group?.name || p.brand,p.price,p.status].filter(Boolean).join(", "),
      actionButton("edit-product",p.id,"Изменить") + actionButton("delete-product",p.id,"Удалить"));
  }).join("") || '<p class="digital-note">В этом списке пока нет товаров.</p>';
}
function renderWorkspace(w) {
  const groups = groupsFor(w);
  const products = productsFor(w);
  const before = w.filter.value;
  const options = new Map(groups.map(g => [groupValue(g,w),g.name]));
  if (!w.digital) for (const p of products) if (p.brand && !options.has(p.brand)) options.set(p.brand,p.brand);
  const markup = [...options].map(([value,label]) => option(value,label)).join("");
  w.filter.innerHTML = option("","Все") + markup;
  if (options.has(before)) w.filter.value = before;
  if (w.digital) {
    for (const select of [w.product.elements.categoryId,document.getElementById("foxreload-category")]) {
      const current = select.value;
      select.innerHTML = option("","Выбери категорию") + markup;
      if (options.has(current)) select.value = current;
    }
  } else w.root.querySelector("datalist").innerHTML = markup;
  renderProductList(w);
  w.root.querySelector("[data-owner-groups]").innerHTML = groups.map(g => {
    const count = products.filter(p => productGroup(p,w) === groupValue(g,w)).length;
    return row(groupMark(g,w),g.name,"Товаров: " + count,
      actionButton("filter-group",groupValue(g,w),"Товары") + actionButton("edit-group",g.id,"Изменить") + actionButton("delete-group",g.id,"Удалить"));
  }).join("") || '<p class="digital-note">Список пока пуст.</p>';
}
function showView(w, view) {
  w.root.querySelectorAll("[data-owner-section]").forEach(section => section.hidden = section.dataset.ownerSection !== view);
  w.root.querySelectorAll("[data-view]").forEach(button => button.setAttribute("aria-pressed",button.dataset.view === view));
}
function showEditor(form, title, content) {
  form.querySelector("h3").textContent = title;
  const preview = form.querySelector("[data-preview]");
  preview.innerHTML = content;
  preview.hidden = !content;
  form.hidden = false;
  form.elements.name.focus();
}
function editProduct(w,p) {
  const form = w.product;
  form.reset();
  preparedImages.delete(form);
  form.querySelector("[data-image-weight]").textContent = "";
  form.elements.license.required = false;
  const f = form.elements;
  f.id.value = p?.id || "";
  f.name.value = p ? productName(p,w) : "";
  f.brand.value = p?.brand || (!w.digital ? w.filter.value : "");
  f.variant.value = (w.digital ? p?.variant : p?.meta) || "";
  f.price.value = p?.price || "";
  f.status.value = p?.status || "Под заказ";
  f.description.value = p?.description || "";
  const url = (w.digital ? p?.image : p?.img) || "";
  f.license.value = p?.image_license || "";
  if (w.digital) f.categoryId.value = p?.category_id || w.filter.value;
  else {
    f.priceNew.value = p?.condition_prices?.["Как новая"] || "";
    f.priceGood.value = p?.condition_prices?.["Хорошее"] || "";
    f.priceBudget.value = p?.condition_prices?.["Рабочая / бюджет"] || "";
    f.delivery.value = Array.isArray(p?.delivery_days) ? p.delivery_days.join("–") + " дней" : p?.delivery_days || "";
    f.included.value = Array.isArray(p?.included) ? p.included.join(", ") : p?.included || "";
  }
  showEditor(form,p ? "Редактировать товар" : "Новый товар",p ? productPhoto(p,w) : "");
}
function editGroup(w,g) {
  const form = w.group;
  form.reset();
  preparedImages.delete(form);
  form.querySelector("[data-image-weight]").textContent = "";
  form.elements.license.required = false;
  form.elements.id.value = g?.id || "";
  form.elements.name.value = g?.name || "";
  form.elements.license.value = g?.image_license || "";
  form.querySelector("[data-remove-label]").hidden = !g?.image;
  showEditor(form,(g ? "Редактировать " : "Добавить ") + w.groupName,g ? groupMark(g,w) : "");
}
async function prepareImage(form, file, digital) {
  const info = form.querySelector("[data-image-weight]");
  const preview = form.querySelector("[data-preview]");
  if (!file) { preparedImages.delete(form); info.textContent = ""; return; }
  const task = (async () => {
    if (file.size > 15 * 1024 * 1024) throw new Error("Выбери изображение до 15 МБ.");
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = digital ? 500 : 800;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      const scale = Math.min(canvas.width / bitmap.width, canvas.height / bitmap.height);
      const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
      ctx.drawImage(bitmap,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
      for (const quality of [0.86,0.7,0.55,0.4,0.25]) {
        const data = canvas.toDataURL("image/webp",quality);
        if (data.startsWith("data:image/webp") && data.split(",")[1].length * 0.75 <= 60000) return data;
      }
      throw new Error("Не получилось сжать изображение до 60 КБ.");
    } finally { bitmap.close(); }
  })();
  preparedImages.set(form,task);
  form.elements.license.required = true;
  info.textContent = "Сжимаю изображение…";
  try {
    const data = await task;
    if (preparedImages.get(form) !== task) return;
    const image = document.createElement("img");
    image.src = data;
    image.alt = "Предпросмотр загружаемого изображения";
    preview.replaceChildren(image);
    preview.hidden = false;
    info.textContent = (data.split(",")[1].length * 0.75 / 1024).toFixed(1) + " КБ, WebP";
  } catch (error) {
    if (preparedImages.get(form) !== task) return;
    preparedImages.delete(form);
    form.elements.file.value = "";
    form.elements.license.required = false;
    info.textContent = error.message;
  }
}
function adminError(error) {
  return ({
    category_in_use:"Сначала перенеси товары в другой бренд.", category_exists:"Такое название уже есть.",
    category_required:"Выбери категорию цифрового товара.", invalid_image_url:"Загрузи файл через форму.", image_license_required:"Укажи источник и лицензию."
  })[error.message] || error.message;
}
async function submitEditor(w,form) {
  const group = form === w.group;
  const fields = form.elements;
  const value = name => fields[name].value.trim();
  const submit = form.querySelector("[type=submit]");
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    const file = fields.file.files[0];
    const payload = {entity:group ? "category" : "product",type:w.type,action:"save",id:value("id"),name:value("name")};
    if (file) {
      const data = await preparedImages.get(form);
      if (!data || !value("license")) throw new Error("Укажи источник и лицензию изображения.");
      payload.image = (await apiPost("/api/admin/upload",{data})).url;
      payload.image_license = value("license");
    } else if (group && fields.removeImage.checked) payload.image = "";
    if (!group) {
      for (const name of ["brand","variant","price","status","description"]) payload[name] = value(name);
      if (w.digital) payload.categoryId = value("categoryId");
      else {
        payload.condition_prices = {"Как новая":value("priceNew"),"Хорошее":value("priceGood"),"Рабочая / бюджет":value("priceBudget")};
        payload.delivery_days = value("delivery");
        payload.included = value("included");
      }
    }
    await apiPost("/api/admin/catalog",payload);
    form.hidden = true;
    await loadOwnerData();
    await refreshSharedCatalog();
    notify(group ? "Сохранено." : "Товар сохранён.");
  } catch (error) { notify("Не удалось сохранить. " + adminError(error)); }
  finally { submit.disabled = false; }
}
async function deleteEntry(w,id,group) {
  const prompt = group ? (w.digital ? "Удалить цифровую категорию и все товары в ней?" : "Удалить бренд техники?") : "Удалить товар из каталога?";
  if (!await ask(prompt)) return;
  try {
    await apiPost("/api/admin/catalog",{entity:group ? "category" : "product",type:w.type,action:"delete",id});
    const form = group ? w.group : w.product;
    if (form.elements.id.value === id) form.hidden = true;
    await loadOwnerData();
    await refreshSharedCatalog();
  } catch (error) { notify("Не удалось удалить. " + adminError(error)); }
}
const workspaceFor = target => workspaces.get(target.closest("[data-owner-workspace]")?.dataset.ownerWorkspace);
ownerDialog.addEventListener("click",event => {
  const button = event.target.closest("button");
  if (!button) return;
  const {ownerTab,view,action,id} = button.dataset;
  if (ownerTab) showOwnerTab(ownerTab,button);
  const w = workspaceFor(button);
  if (!w) return;
  if (view) showView(w,view);
  switch (action) {
    case "new-product": editProduct(w); break;
    case "new-group": editGroup(w); break;
    case "cancel-product": w.product.hidden = true; break;
    case "cancel-group": w.group.hidden = true; break;
    case "edit-product": editProduct(w,productsFor(w).find(p=>p.id===id)); break;
    case "edit-group": editGroup(w,groupsFor(w).find(g=>g.id===id)); break;
    case "delete-product": void deleteEntry(w,id,false); break;
    case "delete-group": void deleteEntry(w,id,true); break;
    case "filter-group": w.filter.value=id; showView(w,"products"); renderProductList(w); break;
  }
});
ownerDialog.addEventListener("change",event => {
  if (event.target.matches("[data-owner-filter]")) renderProductList(workspaceFor(event.target));
  const file = event.target.closest('input[type="file"]');
  if (file) {
    file.form.elements.license.required = Boolean(file.files[0]);
    void prepareImage(file.form,file.files[0],workspaceFor(file).digital);
  }
});
ownerDialog.addEventListener("submit",event => {
  const form = event.target;
  if (form.dataset.ownerOrder) return saveOwnerOrder(event,form.dataset.ownerOrder);
  const w = workspaceFor(form);
  if (!w) return;
  event.preventDefault();
  void submitEditor(w,form);
});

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

import {$, tg, apiGet, apiPost, esc, tr, cloudGet, cloudSet, icon, notify} from './shared.js';
import digitalAssets from './digital-assets.json';
import {storeMark} from './store-marks.js';
import {defaultProducts, defaultDigitalCategories, defaultDigitalProducts} from './fallback.js';

let products = defaultProducts;
let categories = defaultDigitalCategories;
let consoleCategories = [];
let digital = defaultDigitalProducts;
let brand = '';
let category = '';
let favoritesOnly = false;
const saved = new Set();
let availability = new Set();
export const getProduct = (type, id) => (type === 'digital' ? digital : products).find(p => String(p.id) === id);
const consoleIcon = icon('<rect x="4" y="3" width="16" height="9" rx="2"/><path d="M4 12h16l2 6a2 2 0 0 1-2 3H4a2 2 0 0 1-2-3zM6 16h4m-2-2v4m8-2h2"/>');
const poster = '/assets/hero-preview.webp';
const localConsoles = new Set(['2dsxl', '3dsxl', 'dslite', 'gbasp', 'psp1000']);

export function imageUrl(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const url = new URL(raw, location.href);
    if (url.origin === location.origin && /^\/(assets|uploads|public\/assets)\//.test(url.pathname)) return url.pathname;
  } catch {}
  return '';
}
const serviceTokens = {
  psn:'playstation', playstation:'playstation', xbox:'xbox', gamepass:'xbox',
  nso:'nintendo', nintendo:'nintendo', steam:'steam', apple:'apple', 'google-play':'google-play',
  telegram:'telegram', spotify:'spotify', youtube:'youtube', discord:'discord', netflix:'netflix',
  robux:'roblox', roblox:'roblox', fortnite:'fortnite', pubg:'pubg', genshin:'genshin', valorant:'valorant',
  chatgpt:'chatgpt', openai:'chatgpt', geforce:'nvidia', nvidia:'nvidia', battlenet:'battlenet',
  razer:'razer', tiktok:'tiktok', 'mobile-legends':'mobile-legends', fc:'ea-sports', 'ea-sports':'ea-sports',
  crunchyroll:'crunchyroll', exitlag:'exitlag'
};
function digitalArtwork(p) {
  const normalize = v => String(v || '').toLowerCase().replace(/\./g,'').replace(/[^a-z0-9]+/g,'-');
  for (const label of [p.id,p.brand,p.name]) {
    const key = normalize(label);
    const match = Object.keys(serviceTokens).find(token => key === token || key.startsWith(token + '-'));
    if (match) return digitalAssets[serviceTokens[match]];
  }
  return null;
}
function digitalPicture(p, detail, priority) {
  const own = digitalArtwork(p);
  const custom = imageUrl(p.image);
  const fallback = '<span class="photo-placeholder digital-card-fallback"' + (custom || own ? ' hidden' : '') +
    ' aria-hidden="true"><strong>' + esc(own?.name || p.brand || p.name) + '</strong></span>';
  if (!custom && !own) return fallback;
  const loading = priority ? 'fetchpriority="high"' : detail ? '' : 'loading="lazy"';
  const alt = esc('Иллюстрация цифрового товара «' + p.name + '»');
  const image = (url,srcset='') => '<img src="' + esc(url) + '"' + srcset + ' alt="' + alt +
    '" width="800" height="500" decoding="async" ' + loading + '>';
  if (custom) return '<picture class="digital-art">' + image(custom) + '</picture>' + fallback;
  return '<picture class="digital-art" style="--preview:url(' + own.placeholder + ')"><source type="image/avif" srcset="' +
    own.avif400 + ' 400w, ' + own.avif800 + ' 800w" sizes="(max-width:650px) 50vw, 280px">' +
    image(own.webp400,' srcset="' + own.webp400 + ' 400w, ' + own.webp800 + ' 800w" sizes="(max-width:650px) 50vw, 280px"') + '</picture>' + fallback;
}
export function photo(p, type, detail = false, priority = false) {
  if (type === 'digital') return digitalPicture(p, detail, priority);
  const fallback = localConsoles.has(p.id) ? '/assets/console-' + p.id + '.webp' : p.id === 'new3dsxl' ? poster : '';
  const source = imageUrl(p.img) || fallback;
  const placeholder = p.brand ? storeMark('brand',p.brand) : consoleIcon;
  const img = source ? '<img src="' + esc(source) + '" alt="' + esc(p.name) + '" width="360" height="250" ' +
    (detail ? '' : 'loading="lazy" ') + 'decoding="async">' : '';
  const optimized = /^\/assets\/console-[a-z0-9]+\.webp$/.test(source);
  return (optimized ? '<picture><source srcset="' + source.replace('.webp','.avif') + '" type="image/avif">' + img + '</picture>' : img) +
    '<span class="photo-placeholder"' + (source ? ' hidden' : '') + '>' + placeholder + '</span>';
}

export function priceText(price) {
  return !price || /уточняется|цена после подбора/i.test(price) ?
    tr('Цена по запросу', 'Ask for price') : price;
}
function metadata(value) { return esc(String(value ?? '').replaceAll(' · ', ', ')); }
function priceLabel(price) {
  return esc(priceText(price)).replace(/\d+/g, digits => '<span class="lcd-digits">' + digits + '</span>');
}
const keyFor = (type,id) => type + ':' + id;
export async function setupFavorites() {
  const raw = await cloudGet('qhead_favorites_v1');
  if (tg?.initData) {
    try {
      const {items} = await apiGet('/api/availability');
      setAvailability(items);
    } catch {
      try { availability = new Set(JSON.parse(await cloudGet('qhead_availability_v1') || '[]')); } catch {}
    }
  }
  try { for (const key of JSON.parse(raw || '[]')) saved.add(key); } catch {}
  renderCatalog();
}
function setAvailability(items) {
  availability = new Set(items.map(item => keyFor(item.type,item.id)));
  cloudSet('qhead_availability_v1',JSON.stringify([...availability]));
}
function alertLabel(watching) {
  return watching ? tr('Отменить уведомление','Cancel alert') : tr('Сообщить, когда появится','Notify me when available');
}
export async function toggleAvailability(p,type,button) {
  if (!tg?.initData) {
    notify(tr('Открой магазин в Telegram, чтобы включить уведомление.','Open the shop in Telegram to enable alerts.'));
    return;
  }
  const key = keyFor(type,p.id);
  button.disabled = true;
  try {
    const {items} = await apiPost('/api/availability',{type,id:p.id,action:availability.has(key) ? 'remove' : 'add'});
    setAvailability(items);
    button.textContent = alertLabel(availability.has(key));
    button.setAttribute('aria-pressed',availability.has(key));
  } catch (error) {
    const message = error.message === 'captcha_required' ? tr('Сначала открой бота и пройди проверку.','Complete verification in the bot first.') :
      error.message === 'already_available' ? tr('Товар уже в наличии. Обнови каталог.','The item is now available. Refresh the catalog.') :
      tr('Не получилось обновить уведомление. Попробуй ещё раз.','Couldn’t update the alert. Try again.');
    notify(message);
  } finally { button.disabled = false; }
}
function toggleFavorite(type,id) {
  const key = keyFor(type,id);
  if (saved.has(key)) saved.delete(key);
  else saved.add(key);
  cloudSet('qhead_favorites_v1', JSON.stringify([...saved]));
  renderCatalog();
}

function tile(p,type,index) {
  const sub = type === 'digital' ? p.variant : p.meta || p.brand;
  return '<article class="product' + (type === 'digital' ? ' digital-product' : '') + '"><figure>' + photo(p,type,false,type === 'digital' && index === 0 && location.hash === '#digital') + '</figure><div class="tag"><h3>' + esc(p.name) + '</h3>' +
    (sub ? '<small>' + metadata(sub) + '</small>' : '') +
    '<span class="lcd">' + priceLabel(p.price) + '</span>' +
    '<button class="text-button" data-item="' + esc(p.id) + '" data-type="' + type + '">' + tr('Подробнее','Details') + '</button></div></article>';
}
function filter(value, label, data, selected, mark = "") {
  return '<button class="filter' + (selected ? ' active' : '') + '" aria-pressed="' + selected + '" data-' + data + '="' + esc(value) + '">' + mark + esc(label) + '</button>';
}
export function renderCatalog({controls = true} = {}) {
  const query = $('store-search').value.trim().toLocaleLowerCase();
  const matches = p => [p.name,p.brand,p.meta,p.variant].some(value => String(value || '').toLocaleLowerCase().includes(query));
  const keep = (p,type) => matches(p) && (!favoritesOnly || saved.has(keyFor(type,p.id)));
  const cons = products.filter(p => keep(p,'console') && (!brand || p.brand === brand));
  const goods = digital.filter(p => keep(p,'digital') && (!category || (p.categoryId ?? p.category_id) === category));
  if (controls) {
    const all = tr('Все','All');
    const brands = [...new Set(products.map(p => p.brand).filter(Boolean))];
    $('filters').innerHTML = filter('', all, 'brand', !brand) + brands.map(b => filter(b,b,'brand',brand === b,storeMark('brand',b,'',consoleCategories.find(c=>c.name === b)?.image))).join('') +
      filter('yes', tr('Избранное','Favorites'), 'favorites', favoritesOnly);
    $('digital-filters').innerHTML = filter('',all,'category',!category) +
      categories.map(c => filter(c.id,c.name,'category',category === c.id,storeMark('category',c.name,c.id,c.image))).join('');
  }
  $('products').innerHTML = cons.map(p => tile(p,'console')).join('');
  $('digital-products').innerHTML = goods.map((p,i) => tile(p,'digital',i)).join('');
  $('empty').hidden = Boolean(cons.length || goods.length || !query);
  const featured = products.find(p => p.id === 'new3dsxl');
  $('hero-price').innerHTML = featured ? priceLabel(featured.price) : 'New Nintendo 3DS XL';
}
export async function refreshSharedCatalog() {
  try {
    const data = await apiGet('/api/catalog');
    products = data.consoleProducts || products;
    categories = data.categories || categories;
    consoleCategories = data.consoleCategories || consoleCategories;
    digital = (data.digitalProducts || digital).map(p => ({...p, name:p.name || p.title}));
    if (!products.some(p => p.brand === brand)) brand = '';
    if (!categories.some(c => c.id === category)) category = '';
    renderCatalog();
  } catch { renderCatalog(); }
}

const conditions = ['Как новая','Хорошее','Рабочая / бюджет'];
const conditionLabels = () => [tr('Как новая','Like new'),tr('Хорошее','Good'),tr('Рабочая','Working')];

export function renderItem(p,type,conditionIndex = 1) {
  const isConsole = type === 'console';
  const price = p.condition_prices?.[conditions[conditionIndex]] ?? p.price;
  const duration = p.delivery_days;
  const estimate = Array.isArray(duration) && duration.length === 2 ? duration.join('–') + tr(' дней',' days') : duration;
  const button = (condition,i) => '<button type="button" data-condition="' + i + '" aria-pressed="' + (conditionIndex === i) + '">' + esc(conditionLabels()[i]) + '</button>';
  const favorite = saved.has(keyFor(type,p.id));
  const showModel = isConsole && p.id === 'new3dsxl';
  const watching = availability.has(keyFor(type,p.id));
  const attribution = isConsole && p.id === '2dsxl' && (!imageUrl(p.img) || imageUrl(p.img) === '/assets/console-2dsxl.webp');
  $('item-content').innerHTML = '<div class="detail-media" id="detail-media">' + photo(p,type,true) + '</div>' +
    (attribution ? '<small class="attribution"><a href="https://commons.wikimedia.org/wiki/File:New_Nintendo_2DS_XL_open.jpg">User5886</a>, <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a></small>' : '') +
    (showModel ? '<button class="text-button" data-3d>' + tr('Покрутить в 3D','Rotate in 3D') + '</button>' : '') +
    '<h2 id="item-title">' + esc(p.name) + '</h2><p id="detail-price" class="lcd">' + priceLabel(price) + '</p>' +
    (p.rate_updated_at ? '<p>' + tr('Курс обновлён ','Rate updated ') + esc(p.rate_updated_at) + '</p>' : '') +
    (estimate ? '<p>' + tr('Доставка: ','Delivery: ') + esc(estimate) + '</p>' : '') +
    (p.included ? '<p>' + tr('В комплекте: ','Includes: ') + esc(Array.isArray(p.included) ? p.included.join(', ') : p.included) + '</p>' : '') +
    (p.variant ? '<p>' + metadata(p.variant) + '</p>' : '') +
    (p.description ? '<p>' + esc(p.description) + '</p>' : '') +
    (isConsole ? '<div class="states" role="group" aria-label="' + tr('Состояние','Condition') + '">' + conditions.map(button).join('') + '</div>' : '') +
    '<button class="text-button" data-favorite-item aria-pressed="' + favorite + '">' + (favorite ? tr('Убрать из избранного','Remove from favorites') : tr('В избранное','Add to favorites')) + '</button>' +
    (p.status !== 'В наличии' ? '<button class="text-button" data-availability aria-pressed="' + watching + '">' + alertLabel(watching) + '</button>' : '') +
    '<button type="button" class="action" data-prepare>' + tr('Заказать','Order') + '</button>';
}
export function updateCondition(p,index) {
  document.querySelectorAll('[data-condition]').forEach(b => b.setAttribute('aria-pressed', Number(b.dataset.condition) === index));
  $('detail-price').innerHTML = priceLabel(p.condition_prices?.[conditions[index]] ?? p.price);
}
export const conditionAt = index => conditions[index];
export function favoriteItem(p,type,button) {
  toggleFavorite(type,p.id);
  const favorite = saved.has(keyFor(type,p.id));
  button.setAttribute('aria-pressed',favorite);
  button.textContent = favorite ? tr('Убрать из избранного','Remove from favorites') : tr('В избранное','Add to favorites');
}

$('store-search').addEventListener('input', () => {
  brand = '';
  category = '';
  favoritesOnly = false;
  renderCatalog();
});
document.addEventListener('click', event => {
  const button = event.target.closest('[data-brand],[data-category],[data-favorites]');
  if (!button) return;
  const control = Object.keys(button.dataset)[0];
  const value = button.dataset[control];
  if (control === 'brand') brand = value;
  if (control === 'category') category = value;
  if (control === 'favorites') favoritesOnly = !favoritesOnly;
  renderCatalog();
  const replacement = [...document.querySelectorAll('[data-' + control + ']')].find(b => b.dataset[control] === value);
  replacement?.focus({preventScroll:true});
});
document.addEventListener('error', event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;
  const media = image.closest('picture') || image;
  const placeholder = media.parentElement.querySelector('.photo-placeholder');
  if (placeholder) { media.hidden = true; placeholder.hidden = false; }
}, true);




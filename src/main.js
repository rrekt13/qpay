import {$, tg, tr, notify} from './shared.js';
import {renderCatalog, refreshSharedCatalog, getProduct, renderItem, updateCondition, favoriteItem, setupFavorites, toggleAvailability} from './catalog.js';
import {openOrder, showOrders, closeActive, loadDraft, updateMainButton, advanceOrder} from './order.js';
import {labelHero, selectSlide, mountDetail} from './hero3d.js';
import {labelSnake} from './snake.js';
import {openAdmin, loadOwnerData} from './admin.js';

let item;
let type;
let conditionIndex = 1;
function applyTheme() {
  const background = tg?.themeParams?.bg_color;
  const isDark = /^#[0-9a-f]{6}$/i.test(background || '') ?
    (.2126*parseInt(background.slice(1,3),16)+.7152*parseInt(background.slice(3,5),16)+.0722*parseInt(background.slice(5,7),16))<135 :
    tg?.colorScheme === 'dark' || (!tg?.initData && matchMedia('(prefers-color-scheme:dark)').matches);
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  tg?.setHeaderColor?.(isDark ? '#1e2026' : '#ffffff');
  tg?.setBackgroundColor?.(isDark ? '#1e2026' : '#ffffff');
  tg?.setBottomBarColor?.(isDark ? '#1e2026' : '#ffffff');
}
const rtl = new Map(Array.from(document.querySelectorAll('[data-en]'), node => [node,node.textContent]));
function setLocale(locale) {
  document.documentElement.lang = locale;
  for (const [node,ru] of rtl) node.textContent = tr(ru,node.dataset.en);
  $('locale').textContent = tr('EN','RU');
  $('locale').setAttribute('aria-label',tr('EN, English','RU, Русский'));
  $('dock-digital').setAttribute('aria-label',tr('Цифра, цифровые товары','Digital goods'));
  $('store-search').placeholder = tr('Приставка, карта, подписка','Console, card, subscription');
  $('store-search').setAttribute('aria-label',tr('Поиск по магазину','Search the shop'));
  labelHero();
  labelSnake();
  renderCatalog();
  syncButtons();
}
let heroVisible = true;
function syncButtons() {
  const modal = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (modal) tg?.BackButton?.show();
  else tg?.BackButton?.hide();
  if (modal?.id === 'order-dialog') {
    updateMainButton();
    return;
  }
  const main = tg?.MainButton;
  if (!main) return;
  const button = modal?.id === 'item-dialog' ? modal.querySelector('[data-prepare]') : !modal && heroVisible ? $('hero-action') : null;
  if (button) {
    main.hideProgress?.();
    main.setText(button.textContent.trim());
    main.setParams?.({color:'#FF5A1F',text_color:'#23262D',is_active:true});
    main.show();
  } else main.hide();
}
document.addEventListener('qhead-hero-slide',syncButtons);
new MutationObserver(syncButtons).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
new IntersectionObserver(([entry]) => { heroVisible = entry.isIntersecting; syncButtons(); }).observe($('hero-action'));
tg?.BackButton?.onClick(closeActive);
tg?.MainButton?.onClick(() => {
  const modal = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (modal?.id === 'order-dialog') advanceOrder();
  else if (modal?.id === 'item-dialog') modal.querySelector('[data-prepare]')?.click();
  else if (!modal && heroVisible) $('hero-action').click();
});
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  const anchor = event.target.closest('a');
  if ((button && !button.closest('#boot')) || anchor?.matches('.action,.secondary')) tg?.HapticFeedback?.impactOccurred('light');
  if (anchor && new URL(anchor.href).hostname === 't.me' && tg?.initData && tg?.openTelegramLink) {
    event.preventDefault();
    tg.openTelegramLink(anchor.href);
  }
  if (!button) return;
  const data = button.dataset;
  if ('close' in data) button.closest('dialog')?.close();
  if ('slide' in data) { selectSlide(Number(data.slide)); syncButtons(); }
  if ('admin' in data) void openAdmin();
  if ('orders' in data) void showOrders();
  if ('custom' in data) openOrder('custom',null,1,'searchOrder' in data ? $('store-search').value.trim() : '');
  if ('item' in data) {
    type = data.type;
    item = getProduct(type,data.item);
    conditionIndex = 1;
    if (!item) return;
    renderItem(item,type);
    $('item-dialog').showModal();
  }
  if ('condition' in data && item) {
    conditionIndex = Number(data.condition);
    updateCondition(item,conditionIndex);
  }
  if ('favoriteItem' in data && item) favoriteItem(item,type,button);
  if ('availability' in data && item) void toggleAvailability(item,type,button);
  if ('3d' in data) void mountDetail(button);
  if ('prepare' in data && item) {
    $('item-dialog').close();
    openOrder(type,item,conditionIndex);
  }
  if (button === $('locale')) {
    const locale = tr('en','ru');
    setLocale(locale);
    try { localStorage.setItem('qhead_locale',locale); } catch {}
  }
});
function boot() {
  try {
    if (sessionStorage.getItem('qhead_boot')) return;
    sessionStorage.setItem('qhead_boot','1');
  } catch { return; }
  const dialog = $('boot');
  dialog.showModal();
  const close = () => { if (dialog.open) dialog.close(); };
  $('boot-skip').addEventListener('click',close,{once:true});
  setTimeout(close,950);
}
function markDock() {
  const section = location.hash === '#digital' ? '#digital' : '#catalog';
  for (const link of document.querySelectorAll('.dock a')) {
    if (link.getAttribute('href') === section) link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange',markDock);
markDock();
applyTheme();
tg?.onEvent?.('themeChanged',applyTheme);
try { if (localStorage.getItem('qhead_locale') === 'en') setLocale('en'); } catch {}
tg?.ready?.();
tg?.expand?.();
renderCatalog();
void refreshSharedCatalog();
void setupFavorites();
void loadDraft();
if (tg?.initData) void loadOwnerData().catch(() => {});
boot();



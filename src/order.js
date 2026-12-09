import {$, tg, apiGet, apiPost, cloudGet, cloudSet, esc, tr, notify} from './shared.js';
import {conditionAt} from './catalog.js';

const dialog = $('order-dialog');
const form = $('order-form');
const submit = form.querySelector('[type=submit]');
const draftKey = 'qhead_order_draft_v1';
let order = null;
let step = 0;
let sending = false;
let draft = {};
const fieldIds = ['wish','region','customer-name'];
const uuid = () => crypto.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);

export async function loadDraft() {
  const raw = await cloudGet(draftKey);
  try { if (raw && !order) draft = JSON.parse(raw) || {}; } catch {}
}
function snapshot() {
  return Object.fromEntries(fieldIds.map(id => [id, $(id).value]));
}
function budgetValue() {
  return form.querySelector('[name=budget]:checked')?.value || '';
}
function saveDraft() {
  if (!order || !($('complete').hidden)) return;
  const fields = snapshot();
  if (JSON.stringify(fields).length > 2550) return;
  draft = {...fields, budget:budgetValue(), id:order.id, product:order.product?.id, type:order.type, condition:order.condition};
  cloudSet(draftKey,JSON.stringify(draft));
}
let draftTimer;
form.addEventListener('input', () => {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft,300);
});

function showStep(index) {
  step = index;
  $('order-first').hidden = step !== 0;
  $('order-second').hidden = step !== 1;
  if (dialog.open) $(step ? 'region' : 'wish').focus();
  updateMainButton();
}
export function updateMainButton() {
  const main = tg?.MainButton;
  if (!main) return;
  const active = document.querySelector('dialog[open]:last-of-type');
  const openDialogs = [...document.querySelectorAll('dialog[open]')];
  const onOrder = dialog.open && (!active || openDialogs.at(-1) === dialog) && $('complete').hidden;
  if (!onOrder) { main.hide(); return; }
  main.setText(sending ? tr('Отправляем','Sending') : step ? tr('Отправить заказ','Send order') : tr('Продолжить','Continue'));
  main.setParams?.({color:'#FF5A1F',text_color:'#23262D',is_active:!sending});
  if (sending) main.showProgress?.(false); else main.hideProgress?.();
  main.show();
}
export function advanceOrder() {
  if (!dialog.open || sending || !$('complete').hidden) return;
  if (step) form.requestSubmit();
  else showStep(1);
}
dialog.addEventListener('close', () => { clearTimeout(draftTimer); saveDraft(); updateMainButton(); });
dialog.addEventListener('cancel', event => { if (sending) event.preventDefault(); });

export function openOrder(type = 'custom', product = null, index = 1, query = '') {
  if (sending) return;
  const condition = conditionAt(index);
  const reusable = !query && draft.type === type && draft.product === product?.id && draft.condition === condition;
  order = {type, product, condition, id:reusable && draft.id ? draft.id : uuid()};
  $('order-summary').textContent = product?.name || tr('Напиши, какую технику ищешь.','Tell us which hardware you are looking for.');
  $('wish').value = query || (reusable ? draft.wish || '' : '');
  $('region').value = reusable ? draft.region || '' : '';
  $('customer-name').value = reusable ? draft['customer-name'] || '' : tg?.initDataUnsafe?.user?.first_name || '';
  form.querySelectorAll('[name=budget]').forEach(input => input.checked = reusable && input.value === draft.budget);
  $('budget').hidden = type === 'digital';
  $('order-error').textContent = '';
  form.hidden = false;
  $('complete').hidden = true;
  $('snake').open = false;
  if (!dialog.open) dialog.showModal();
  showStep(0);
}
dialog.addEventListener('click', event => {
  if (event.target.closest('[data-next]')) showStep(1);
  if (event.target.closest('[data-prev]')) showStep(0);
  if (event.target.closest('[data-close]') && sending) event.stopPropagation();
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (sending || !order) return;
  if (!step) { showStep(1); return; }
  const {type, product, condition, id} = order;
  const budget = budgetValue();
  const region = $('region').value.trim();
  const wish = [product?.variant, $('wish').value.trim(), budget && 'Бюджет: ' + budget, region && 'Цвет / регион: ' + region].filter(Boolean).join('\n');
  if (!product && !wish) {
    showStep(0);
    notify(tr('Напиши, что ищешь.','Tell us what you are looking for.'));
    return;
  }
  saveDraft();
  sending = true;
  submit.disabled = true;
  submit.classList.add('sending');
  submit.textContent = tr('Отправляем','Sending');
  $('order-error').textContent = '';
  updateMainButton();
  try {
    const result = await apiPost('/api/order', {
      request_id:id,
      kind:type === 'digital' ? 'цифровой товар' : type === 'console' ? 'приставка из каталога' : 'техника под заказ',
      product_type:type,product_id:product?.id || '',product_name:product?.name || '',
      condition,wish,name:$('customer-name').value.trim()
    });
    $('receipt').textContent = tr('Номер заказа: ','Order number: ') + (result.order_id || '');
    form.hidden = true;
    $('complete').hidden = false;
    clearTimeout(draftTimer);
    draft = {};
    cloudSet(draftKey,'{}');
    tg?.HapticFeedback?.notificationOccurred('success');
  } catch (error) {
    const errors = {
      telegram_auth_failed:tr('Открой Mini App через кнопку в Telegram.','Open the Mini App from Telegram.'),
      captcha_required:tr('Сначала открой бота и пройди проверку кнопками.','Open the bot and complete its verification first.'),
      rate_limited:tr('Подожди 30 секунд и попробуй ещё раз.','Wait 30 seconds and try again.'),
      product_not_found:tr('Этот товар больше недоступен. Обнови каталог.','This item is no longer available. Refresh the catalog.'),
      empty_request:tr('Напиши, что ищешь, и попробуй снова.','Tell us what you want and try again.')
    };
    $('order-error').textContent = errors[error.message] || tr('Не получилось отправить. Проверь интернет и нажми ещё раз.','Couldn’t send the order. Check your connection and try again.');
  } finally {
    sending = false;
    submit.disabled = false;
    submit.classList.remove('sending');
    submit.textContent = tr('Отправить заказ','Send order');
    updateMainButton();
  }
});

const stages = [
  ['Новая','Получили заказ','Order received'],['Ищем вариант','Ищем товар','Looking for your item'],
  ['Цена согласована','Согласовали цену','Price agreed'],['Заказан','Товар заказан','Item ordered'],
  ['В пути','В пути','In transit'],['Прибыл','Прибыл','Arrived'],['Выдан','У тебя','Delivered']
];
export async function showOrders() {
  if (sending) return;
  const target = $('my-orders-list');
  if (dialog.open) dialog.close();
  $('my-orders-dialog').showModal();
  target.textContent = tr('Загружаем…','Loading…');
  try {
    const {orders} = await apiGet('/api/my/orders');
    target.innerHTML = orders.map(order => {
      const index = stages.findIndex(([status]) => status === order.status);
      const current = index < 0 ? (order.status === 'Отменён' ? tr('Отменён','Cancelled') : order.status) : tr(stages[index][1],stages[index][2]);
      const timeline = index < 0 ? '' : '<ol class="timeline">' + stages.map(([,ru,en],i) =>
        '<li' + (i === index ? ' aria-current="step"' : '') + '>' + tr(ru,en) + '</li>').join('') + '</ol>';
      return '<article class="owner-order"><h3>' + esc(order.product_name || order.id) + '</h3><p><span class="lcd">' + esc(current) + '</span></p>' +
        timeline + (order.tracking ? '<p>' + tr('Трек-номер: ','Tracking: ') + esc(order.tracking) + '</p>' : '') + '</article>';
    }).join('') || '<p>' + tr('Заказов пока нет.','You don’t have any orders yet.') + '</p>';
  } catch (error) {
    target.textContent = ['telegram_auth_failed','captcha_required'].includes(error.message) ?
      tr('Открой бота, пройди проверку и вернись в магазин.','Open the bot, complete verification, and return to the shop.') :
      tr('Не получилось загрузить заказы. Попробуй ещё раз.','Couldn’t load your orders. Try again.');
  }
}
export function closeActive() {
  const top = [...document.querySelectorAll('dialog[open]')].at(-1);
  if (top && !(top === dialog && sending)) top.close();
}

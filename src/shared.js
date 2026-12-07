export const tg = window.Telegram?.WebApp;
export const $ = id => document.getElementById(id);
export const headers = () => ({'X-Telegram-Init-Data': tg?.initData || ''});
export const esc = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));
export const tr = (ru, en) => document.documentElement.lang === 'en' ? en : ru;

export async function apiPost(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'request_failed');
  return data;
}

export async function apiGet(path) {
  const response = await fetch(path, {headers: headers(), cache: 'no-store'});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'request_failed');
  return data;
}

let toastTimer;
export function notify(message) {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
  let toast = $('toast');
  if (dialog) {
    toast = dialog.querySelector('.dialog-toast') || document.createElement('p');
    toast.className = 'dialog-toast';
    toast.setAttribute('role', 'status');
    if (!toast.isConnected) dialog.prepend(toast);
  }
  clearTimeout(toastTimer);
  document.querySelectorAll('.dialog-toast,#toast').forEach(node => node.hidden = true);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => toast.hidden = true, 5000);
}

export function ask(message) {
  const dialog = $('confirm-dialog');
  $('confirm-message').textContent = message;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'accept'), {once: true});
  });
}

export function cloudGet(key) {
  return new Promise(resolve => {
    if (!tg?.CloudStorage) return resolve(null);
    try { tg.CloudStorage.getItem(key, (error, value) => resolve(error ? null : value)); }
    catch { resolve(null); }
  });
}
export function cloudSet(key, value) {
  try { tg?.CloudStorage?.setItem(key, value); } catch {}
}

export const icon = path => '<svg viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg>';

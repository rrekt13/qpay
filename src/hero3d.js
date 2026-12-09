import {$, tg, tr} from './shared.js';

const stage = $('hero-stage');
const slot = $('hero-model');
const posters = [$('console-poster'),$('cards-poster')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const lightweight = () => reduced.matches || navigator.connection?.saveData || (navigator.deviceMemory || 4) <= 2;
let slide = 0;
let scene, pending;
let visible = false;
let active = true;
let detail = null;
let touched = false;
let loadEpoch = 0;
let initialLoad = true;
let rotateTimer;
let pointerActive = false;
function afterPoster() {
  const run = () => {
    initialLoad = false;
    void mountHero();
  };
  const idle = () => {
    if ('requestIdleCallback' in window) requestIdleCallback(run,{timeout:1500});
    else setTimeout(run,300);
  };
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load',idle,{once:true});
}
const start = $('start-hero');
if (tg?.initData) afterPoster();
else {
  start.hidden = lightweight();
  start.addEventListener('click', () => {
    start.hidden = true;
    initialLoad = false;
    void mountHero();
  }, {once:true});
}

const copy = () => [
  [tr('Найдём консоль в Японии и привезём','We’ll find your console in Japan and bring it to you'),
   tr('Называем цену до оплаты. Можно заказать и технику из Китая.','Get a price before you pay. You can also order hardware from China.'),
   tr('Открыть каталог','Open catalog'),'#catalog'],
  [tr('Карты, пополнения и подписки','Gift cards, top-ups and subscriptions'),
   tr('Выбери сервис, регион и номинал.','Choose the service, region and amount.'),
   tr('Открыть каталог','Open catalog'),'#digital']
];
function markTouched() { touched = true; $('drag-hint').hidden = true; }
export function labelHero() {
  const [title,description,action,href] = copy()[slide];
  $('hero-title').textContent = title;
  $('hero-description').textContent = description;
  $('hero-action').textContent = action;
  $('hero-action').href = href;
  document.dispatchEvent(new Event('qhead-hero-slide'));
}
function scheduleSlide() {
  clearTimeout(rotateTimer);
  if (reduced.matches || pointerActive || !visible || !active || document.hidden || document.querySelector('dialog[open]')) return;
  rotateTimer = setTimeout(() => selectSlide((slide + 1) % copy().length, true), 4000);
}
stage.addEventListener('pointerdown', () => { pointerActive = true; scheduleSlide(); });
for (const name of ['pointerup','pointercancel']) {
  window.addEventListener(name, () => { if (pointerActive) { pointerActive = false; scheduleSlide(); } });
}
new MutationObserver(scheduleSlide).observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});

export function selectSlide(index, automatic = false) {
  scheduleSlide();
  if (index === slide) return;
  if (!automatic) { start.hidden = true; initialLoad = false; }
  slide = index;
  $('shipping').hidden = slide !== 0;
  $('hero-price').hidden = slide !== 0;
  labelHero();
  for (const button of document.querySelectorAll('[data-slide]')) {
    button.setAttribute('aria-pressed',Number(button.dataset.slide) === slide);
  }
  showPoster();
  void mountHero();
}

function showPoster() {
  posters.forEach((poster,i) => poster.hidden = i !== slide);
  $('drag-hint').hidden = true;
}
function engine() {
  if (!pending) pending = import('./hero-engine.js').then(({createEngine}) => (scene = createEngine(markTouched))).catch(() => null);
  return pending;
}
async function mountHero() {
  if (initialLoad || lightweight() || !visible || detail || !active) return;
  const n = ++loadEpoch;
  const instance = await engine();
  if (!instance || n !== loadEpoch || !visible || detail || !active) return;
  try {
    if (await instance.mount(slot,slide ? 'cards' : 'console', () => visible && active && !detail) && n === loadEpoch) {
      posters[slide].classList.add('under-model');
      $('drag-hint').hidden = touched;
    }
  } catch { showPoster(); }
}
export async function mountDetail(button) {
  if (lightweight()) {
    button.textContent = tr('Доступно фото','Photo available');
    button.disabled = true;
    return;
  }
  button.disabled = true;
  const holder = $('detail-media');
  detail = holder;
  const n = ++loadEpoch;
  try {
    const instance = await engine();
    if (!instance || n !== loadEpoch) throw new Error('missing WebGL');
    showPoster();
    if (await instance.mount(holder,'console', () => active && !!detail) && n === loadEpoch) {
      holder.classList.add('has-model');
      button.hidden = true;
      return;
    }
  } catch {}
  if (n === loadEpoch) {
    detail = null;
    button.textContent = tr('Доступно фото','Photo available');
    void mountHero();
  }
}
$('item-dialog').addEventListener('close', () => {
  if (!detail) return;
  detail = null;
  loadEpoch++;
  scene?.clear();
  showPoster();
  void mountHero();
});
const intersection = new IntersectionObserver(([entry]) => {
  const previouslyVisible = visible;
  visible = entry.isIntersecting;
  scheduleSlide();
  if (!detail && visible) {
    if (!slot.querySelector('canvas') && !previouslyVisible) void mountHero();
    else scene?.redraw();
    scheduleParallax();
  }
}, {threshold:.02});
intersection.observe(stage);
function pause(flag) {
  active = !flag;
  scheduleSlide();
  scene?.setActive(active);
  if (active && !slot.querySelector('canvas') && !detail) void mountHero();
  if (active) scheduleParallax();
}
tg?.onEvent?.('deactivated', () => pause(true));
tg?.onEvent?.('activated', () => pause(document.hidden));
document.addEventListener('visibilitychange', () => pause(document.hidden || tg?.isActive === false));
reduced.addEventListener('change', () => {
  scheduleSlide();
  if (reduced.matches) {
    start.hidden = true;
    loadEpoch++;
    detail?.classList.remove('has-model');
    detail = null;
    scene?.clear();
    showPoster();
    stage.removeAttribute('style');
  } else if (!tg?.initData && initialLoad) start.hidden = lightweight();
  else void mountHero();
});

let targetX = 0, targetY = 0, x = 0, y = 0, frame = 0;
let hasTilt = false;
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
function tilt(beta,gamma) {
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
  hasTilt = true;
  const scale = value => Math.abs(value) < 2 ? 0 : clamp(value*.42,-16,16);
  targetX = scale(gamma);
  targetY = scale(beta-45);
  scheduleParallax();
}
function scheduleParallax() {
  if (!frame && visible && active && !reduced.matches) frame = requestAnimationFrame(parallax);
}
function parallax() {
  frame = 0;
  if (!visible || !active || reduced.matches) return;
  x += (targetX-x)*.08;
  y += (targetY-y)*.08;
  const scroll = clamp(-stage.getBoundingClientRect().top*.10,-14,30);
  for (const [layer,factor] of [['far',.15],['mid',.4],['near',.8]]) {
    stage.style.setProperty('--'+layer+'-x',(x*factor).toFixed(2)+'px');
    stage.style.setProperty('--'+layer+'-y',((y+scroll)*factor).toFixed(2)+'px');
  }
  if (Math.abs(targetX-x)+Math.abs(targetY-y)>.13) scheduleParallax();
}
window.addEventListener('scroll',scheduleParallax,{passive:true});
stage.addEventListener('pointermove',event => {
  if (hasTilt || event.pointerType !== 'mouse') return;
  const rect = stage.getBoundingClientRect();
  targetX = ((event.clientX-rect.left)/rect.width-.5)*20;
  targetY = ((event.clientY-rect.top)/rect.height-.5)*20;
  scheduleParallax();
});
stage.addEventListener('pointerleave',() => {
  if (!hasTilt) { targetX = targetY = 0; scheduleParallax(); }
});
const sensor = tg?.DeviceOrientation;
function nativeTilt() {
  const deviceOrientation = window.DeviceOrientationEvent;
  if (!deviceOrientation) return;
  const listen = () => window.addEventListener('deviceorientation',event => tilt(event.beta,event.gamma),{passive:true});
  if (typeof deviceOrientation.requestPermission === 'function') {
    stage.addEventListener('click',async () => {
      try { if (await deviceOrientation.requestPermission() === 'granted') listen(); } catch {}
    },{once:true});
  } else listen();
}
if (sensor && tg.isVersionAtLeast?.('8.0') && !lightweight()) {
  tg.onEvent('deviceOrientationChanged',() => tilt(sensor.beta*180/Math.PI,sensor.gamma*180/Math.PI));
  sensor.start({refresh_rate:50},success => { if (!success) nativeTilt(); });
} else if (!lightweight()) nativeTilt();



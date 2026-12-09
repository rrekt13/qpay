import {$, icon, tr} from './shared.js';
const details = $('snake');
const canvas = details.querySelector('canvas');
const ctx = canvas.getContext('2d');
const grid = 20;
const tile = canvas.width / grid;
let body, direction, queued, food, timer;
const vectors = [[0,-1],[-1,0],[0,1],[1,0]];
const paths = ['m6 14 6-6 6 6','m14 6-6 6 6 6','m6 10 6 6 6-6','m10 6 6 6-6 6'];
const equal = (a,b) => a[0] === b[0] && a[1] === b[1];
function draw() {
  ctx.fillStyle = '#23262d';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  for (let x = 0; x < grid; x++) for (let y = 0; y < grid; y++) {
    ctx.fillStyle = '#353840';
    ctx.fillRect(x*tile+2,y*tile+2,tile-4,tile-4);
  }
  ctx.fillStyle = '#f2f3f5';
  for (const [x,y] of body) ctx.fillRect(x*tile+1,y*tile+1,tile-2,tile-2);
  if (food) {
    ctx.fillStyle = '#ff5a1f';
    ctx.fillRect(food[0]*tile+2,food[1]*tile+2,tile-4,tile-4);
  }
}
function placeFood() {
  const free = Array.from({length:grid*grid},(_,i) => [i % grid,Math.floor(i/grid)]).filter(p => !body.some(b => equal(b,p)));
  return free[Math.floor(Math.random()*free.length)];
}
function reset() {
  clearInterval(timer);
  timer = null;
  body = [[5,10],[4,10],[3,10]];
  direction = queued = 3;
  food = placeFood();
  draw();
}
function tick() {
  direction = queued;
  const head = body[0].map((v,i) => v + vectors[direction][i]);
  const eating = food && equal(head,food);
  if (head.some(v => v < 0 || v >= grid) || (eating ? body : body.slice(0,-1)).some(p => equal(p,head))) { reset(); return; }
  body.unshift(head);
  if (eating) food = placeFood();
  else body.pop();
  draw();
  if (!food) { clearInterval(timer); timer = null; }
}
export function labelSnake() {
  const labels = [tr('Вверх','Up'),tr('Влево','Left'),tr('Вниз','Down'),tr('Вправо','Right')];
  details.querySelectorAll('button').forEach((button,i) => button.setAttribute('aria-label',labels[i]));
}
details.querySelector('.snake-buttons').innerHTML = paths.map((path,i) => '<button type="button" data-move="' + i + '">' + icon('<path d="' + path + '"/>') + '</button>').join('');
labelSnake();
details.addEventListener('click', event => {
  const button = event.target.closest('[data-move]');
  if (!button) return;
  const next = Number(button.dataset.move);
  if (Math.abs(next-direction) !== 2) queued = next;
  if (!timer) timer = setInterval(tick,135);
});
details.addEventListener('toggle', reset);
$('order-dialog').addEventListener('close', reset);
document.addEventListener('visibilitychange', () => { if (document.hidden) reset(); });

import digitalAssets from './digital-assets.json';
import {
  ACESFilmicToneMapping, BoxGeometry, CanvasTexture, DirectionalLight, Group, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PMREMGenerator, Scene,
  SRGBColorSpace, TextureLoader, WebGLRenderer
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'meshoptimizer/decoder';

export function createEngine(onDrag) {
  const renderer = new WebGLRenderer({alpha:true,antialias:true,failIfMajorPerformanceCaveat:true});
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
  if (rendererName && /swiftshader|llvmpipe|software rasterizer|basic render driver/i.test(rendererName)) {
    renderer.dispose();
    renderer.forceContextLoss();
    throw new Error('Software WebGL');
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, navigator.deviceMemory <= 4 ? 1.5 : 2));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  const scene = new Scene();
  const environment = new RoomEnvironment();
  const pmrem = new PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(environment);
  scene.environment = envMap.texture;
  environment.dispose();
  pmrem.dispose();

  const camera = new PerspectiveCamera(34,1,.1,100);
  camera.position.set(.15,3.1,8.7);
  camera.lookAt(0,.6,0);
  const light = new DirectionalLight(0xffffff,2.4);
  light.position.set(-3,6,4);
  scene.add(light);

  const pivot = new Group();
  scene.add(pivot);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden','true');
  let target, object, observer, screen, frame, previousScreen = -1;
  let observerSetting = true;
  let canRender = () => true;
  let rotationX = 0, rotationY = 0, desiredX = 0, desiredY = 0;
  const idleAngle = -0.30;
  let pointer, lastTap = 0, timer, serial = 0;


  function disposeObject(node) {
    const textures = new Set();
    const materials = new Set();
    const geometries = new Set();
    node.traverse(part => {
      if (!part.isMesh) return;
      geometries.add(part.geometry);
      for (const mat of Array.isArray(part.material) ? part.material : [part.material]) {
        materials.add(mat);
        for (const value of Object.values(mat)) if (value?.isTexture) textures.add(value);
      }
    });
    geometries.forEach(geometry => geometry.dispose());
    materials.forEach(material => material.dispose());
    textures.forEach(texture => texture.dispose());
  }

  function screenMaterial(display) {
    const bitmap = document.createElement('canvas');
    bitmap.width = 512;
    bitmap.height = 256;
    const ctx = bitmap.getContext('2d');
    const texture = new CanvasTexture(bitmap);
    texture.colorSpace = SRGBColorSpace;
    const original = display.material;
    // The display shares a material with the lower screen in the GLB.
    display.material = new MeshBasicMaterial({map:texture,toneMapped:false});
    return {ctx,texture,original};
  }
  function drawScreen(timestamp) {
    if (!screen) return;
    const tick = Math.floor(timestamp / 160) % 90;
    if (tick === previousScreen) return;
    previousScreen = tick;
    const {ctx,texture} = screen;
    ctx.fillStyle = '#23262d';
    ctx.fillRect(0,0,512,256);
    for (let y=12;y<256;y+=12) for (let x=12;x<512;x+=12) {
      ctx.fillStyle = (x/12+y/12+tick)%25 === 0 ? '#ff5a1f' : '#3e424a';
      ctx.fillRect(x,y,3,3);
    }
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 85px sans-serif';
    ctx.fillText('Qhead',256,144);
    ctx.fillStyle = '#f2f3f5';
    ctx.fillRect(136,172,240,3);
    ctx.fillStyle = '#f2f3f5';
    ctx.fillRect(136+tick*2.4,170,14,7);
    texture.needsUpdate = true;
  }

  const canDraw = () => observerSetting && canRender() && target && object && !document.hidden;
  function schedule() {
    if (!frame && canDraw()) frame = requestAnimationFrame(render);
  }
  function render(ts) {
    frame = 0;
    if (!canDraw()) return;
    rotationX += (desiredX-rotationX)*.14;
    rotationY += (desiredY-rotationY)*.14;
    pivot.rotation.set(rotationX,idleAngle+rotationY,0);
    drawScreen(ts);
    renderer.render(scene,camera);
    if (Math.abs(desiredX-rotationX) + Math.abs(desiredY-rotationY) > .001) schedule();
  }
  function size() {
    if (!target) return;
    const {width,height} = target.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width,height,false);
    camera.aspect = width/height;
    camera.fov = 34;
    const compact = width < 500;
    camera.zoom = compact ? 1.0 : 1.16;
    camera.lookAt(0,compact ? .35 : .6,0);
    camera.updateProjectionMatrix();
    schedule();
  }

  function clear() {
    serial++;
    clearInterval(timer);
    observer?.disconnect();
    canvas.remove();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    screen = null;
    if (object) { pivot.remove(object); disposeObject(object); }
    object = null;
    target = null;
    pointer = null;
  }
  async function cardScene() {
    const group = new Group();
    const assets = [digitalAssets.xbox.webp800,digitalAssets.playstation.webp800,digitalAssets.steam.webp800];
    const textures = await Promise.all(assets.map(file => new TextureLoader().loadAsync(file).catch(() => null)));
    textures.forEach((texture,i) => {
      if (texture) texture.colorSpace = SRGBColorSpace;
      const edge = new MeshStandardMaterial({color:0x23262d,roughness:.6});
      const front = new MeshBasicMaterial({map:texture,color:texture ? 0xffffff : 0xf2f3f5,toneMapped:false});
      const card = new Mesh(new BoxGeometry(1.65,1.03,.05),[edge,edge,edge,edge,front,edge]);
      card.position.set((i-1)*1.14,.72 + (i === 1 ? .13 : 0),i === 1 ? .32 : 0);
      card.rotation.z = (1-i)*.17;
      group.add(card);
    });
    return group;
  }
  async function mount(node,type,active) {
    clear();
    const id = serial;
    let model;
    if (type === 'console') model = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/assets/console.glb')).scene;
    else model = await cardScene();
    if (serial !== id) { disposeObject(model); return false; }
    target = node;
    canRender = active;

    object = model;
    desiredX = rotationX = 0;
    desiredY = rotationY = 0;
    previousScreen = -1;
    pivot.add(model);
    if (type === 'console') {
      const display = model.getObjectByName('QheadDisplay');
      if (display) screen = screenMaterial(display);
    }
    target.append(canvas);
    observer = new ResizeObserver(size);
    observer.observe(target);
    size();
    timer = setInterval(() => { if (screen) schedule(); },160);
    return true;
  }

  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary) return;
    pointer = {x:event.clientX,y:event.clientY, moved:false, vx:0,vy:0};
    onDrag();
  });
  canvas.addEventListener('pointermove', event => {
    if (!pointer || !event.isPrimary) return;
    const dx = event.clientX-pointer.x, dy = event.clientY-pointer.y;
    if (!pointer.moved && Math.abs(dx)+Math.abs(dy)<4) return;
    if (!pointer.moved) canvas.setPointerCapture(event.pointerId);
    pointer.moved = true;
    desiredY += dx*.012;
    desiredX = Math.max(-.75,Math.min(.75,desiredX+dy*.009));
    pointer = {x:event.clientX,y:event.clientY,moved:true,vx:dx,vy:dy};
    schedule();
  });
  canvas.addEventListener('pointerup', () => {
    if (!pointer) return;
    const now = performance.now();
    if (!pointer.moved) {
      if (now-lastTap < 320) desiredX = desiredY = 0;
      lastTap = now;
    } else {
      desiredY += pointer.vx*.025;
      desiredX = Math.max(-.75,Math.min(.75,desiredX+pointer.vy*.015));
    }
    pointer = null;
    schedule();
  });
  canvas.addEventListener('pointercancel', () => {pointer = null;});
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    clear();
  });
  return {mount, clear, redraw:schedule, setActive(flag) {observerSetting = flag; schedule();}};
}






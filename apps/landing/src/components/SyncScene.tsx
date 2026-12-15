import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SyncStory } from './SyncStory.js';

const { smoothstep, lerp } = THREE.MathUtils;

/** 一个镜头从手机退到两台设备，再推近电脑。任务卡沿弧线从手机飞到电脑。 */
function mountScene(canvas: HTMLCanvasElement, onFailure: () => void) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-5, 5, 4, -4, 0.1, 60);
  camera.position.set(0, 2.4, 18);
  camera.lookAt(0, 0, 0);
  const ink = new THREE.MeshStandardMaterial();
  const paper = new THREE.MeshStandardMaterial();
  const accent = new THREE.MeshStandardMaterial();
  const soft = new THREE.MeshStandardMaterial();
  const line = new THREE.MeshBasicMaterial();
  const materials = [ink, paper, accent, soft, line];
  const palette = () => {
    const styles = getComputedStyle(canvas);
    const read = (name: string) => new THREE.Color(styles.getPropertyValue(name).trim());
    ink.color.copy(read('--ht-color-foreground'));
    paper.color.copy(read('--ht-color-surface'));
    accent.color.copy(read('--ht-color-primary'));
    soft.color.copy(paper.color).lerp(accent.color, 0.16);
    line.color.copy(accent.color);
  };
  palette();
  const key = new THREE.DirectionalLight(undefined, 2.1);
  key.position.set(-3, 6, 6);
  scene.add(new THREE.AmbientLight(undefined, 1.65), key);
  const world = new THREE.Group();
  scene.add(world);

  function mesh(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material,
    x = 0, y = 0, z = 0) {
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x, y, z);
    parent.add(item);
    return item;
  }
  function box(parent: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number,
    x: number, y: number, z: number, r = 0.06) {
    return mesh(parent, new RoundedBoxGeometry(w, h, d, 3, r), material, x, y, z);
  }

  const phone = new THREE.Group();
  const laptop = new THREE.Group();
  world.add(phone, laptop);
  phone.position.set(-2.85, 0.2, 0);
  laptop.position.set(1.85, -0.12, 0);
  box(phone, ink, 2.05, 3.95, 0.32, 0, 0, 0, 0.19);
  box(phone, paper, 1.92, 3.8, 0.2, 0, 0, 0.09, 0.12);
  box(phone, ink, 0.62, 0.12, 0.04, 0, 1.73, 0.2);
  box(phone, accent, 0.8, 0.14, 0.04, -0.33, 1.28, 0.2);
  box(phone, ink, 0.66, 0.055, 0.03, 0, -1.7, 0.2);
  box(laptop, ink, 4.78, 3.1, 0.21, 0, 0, 0, 0.13);
  box(laptop, paper, 4.6, 2.92, 0.1, 0, 0, 0.09);
  box(laptop, soft, 1.06, 2.83, 0.06, -1.72, 0, 0.14);
  for (let i = 0; i < 6; i++) {
    box(laptop, i === 0 ? accent : paper, 0.7, 0.115, 0.05, -1.74, 1.1 - i * 0.32, 0.18);
  }
  box(laptop, accent, 1.14, 0.16, 0.05, -0.37, 1.12, 0.16);
  box(laptop, ink, 4.86, 0.16, 2.4, 0, -1.55, 1.09);
  box(laptop, soft, 4.78, 0.09, 2.36, 0, -1.46, 1.09);
  box(laptop, paper, 1.4, 0.03, 0.64, 0, -1.4, 1.81);
  for (let i = 0; i < 3; i++) {
    box(laptop, ink, 4.18, 0.03, 0.22, 0, -1.4, 0.42 + i * 0.32);
  }
  for (const device of [phone, laptop]) {
    const left = device === phone ? -0.66 : -0.83;
    for (let i = 0; i < 4; i++) {
      const y = 0.28 - i * 0.43;
      mesh(device, new THREE.TorusGeometry(0.08, 0.023, 6, 24), soft, left, y, 0.23);
      const w = (device === phone ? 1.04 : 2.4) * (1 - (i % 3) * 0.14);
      box(device, soft, w, 0.1, 0.05, left + 0.23 + w / 2, y, 0.22);
    }
  }

  const path = new THREE.CubicBezierCurve3(
    new THREE.Vector3(-2.8, 0.88, 0.6), new THREE.Vector3(-1.8, 3.3, 1.4),
    new THREE.Vector3(0.25, 3.45, 1.6), new THREE.Vector3(2.22, 0.81, 0.65),
  );
  const arc = mesh(world, new THREE.TubeGeometry(path, 80, 0.026, 8, false), line);
  const ticket = new THREE.Group();
  world.add(ticket);
  box(ticket, accent, 2.78, 0.62, 0.17, 0, 0, 0, 0.1);
  mesh(ticket, new THREE.TorusGeometry(0.145, 0.02, 8, 32), paper, -1.05, 0, 0.1);
  box(ticket, paper, 1.7, 0.1, 0.03, 0.18, 0.03, 0.1);
  const check = new THREE.Group();
  ticket.add(check);
  check.position.set(-1.05, 0, 0.15);
  box(check, paper, 0.09, 0.04, 0.03, -0.047, -0.02, 0).rotation.z = -0.8;
  box(check, paper, 0.15, 0.04, 0.03, 0.025, 0, 0).rotation.z = 0.89;
  for (const radius of [4.3, 4.65]) {
    const ring = mesh(world, new THREE.TorusGeometry(radius, 0.024, 8, 128), soft, 0, -2.06);
    ring.rotation.x = Math.PI / 2;
  }

  // 一圈三幕。前景任务穿过设备间的弧线，背景点阵随镜头缓慢转动。
  const dust = new THREE.BufferGeometry();
  const stars = [];
  for (let i = 0; i < 220; i++) {
    const a = i * 2.39996;
    const radius = 2.1 + 3.1 * ((i * 37) % 101) / 100;
    stars.push(radius * Math.cos(a), 0.67 * radius * Math.sin(a), -2 - Math.cos(a * 4));
  }
  dust.setAttribute('position', new THREE.Float32BufferAttribute(stars, 3));
  const dots = new THREE.PointsMaterial({ transparent: true, opacity: 0.42, size: 1.7, sizeAttenuation: false });
  const particles = new THREE.Points(dust, dots);
  scene.add(particles);
  const point = new THREE.Vector3();
  const sparks = Array.from({ length: 14 }, () => mesh(world, new THREE.SphereGeometry(0.045, 8, 6), line));
  const echo = new THREE.Group();
  phone.add(echo);
  echo.position.set(0, 0.84, 0.25);
  box(echo, accent, 1.51, 0.31, 0.04, 0, 0, 0);
  box(echo, paper, 0.88, 0.045, 0.02, 0.13, 0, 0.04);
  const mark = check.clone();
  mark.position.set(-0.53, 0, 0.05);
  echo.add(mark);

  let progress = -1;
  function draw(value: number, force = false) {
    if (!force && value === progress) return;
    progress = value;
    const phase = value * Math.PI * 2 / 3;
    const returning = smoothstep(value, 2.72, 3);
    const travel = smoothstep(value, 0.91, 1.91);
    const complete = smoothstep(value, 2, 2.12);
    const closeUp = 1 - smoothstep(value, 0.25, 1.22) + returning;
    const finish = smoothstep(value, 1.6, 2.36) - returning;
    const zoom = 1 + 0.1 * closeUp + 0.055 * finish;
    world.scale.setScalar(zoom);
    world.position.x = 0.38 * closeUp - 0.43 * finish;
    world.position.y = 0.22 + 0.055 * Math.sin(phase);
    phone.position.x = -2.85 + closeUp * 1.54;
    phone.scale.setScalar(1 + 0.21 * closeUp - 0.08 * finish);
    phone.rotation.set(-0.12, 0.28 + 0.19 * Math.sin(phase), -0.09 + 0.08 * Math.cos(phase));
    laptop.position.x = 1.85 + 0.66 * closeUp - 0.08 * finish;
    laptop.scale.setScalar(1 - 0.37 * closeUp);
    laptop.rotation.y = -0.32 - 0.27 * closeUp + 0.16 * finish;
    path.getPoint(travel, point);
    ticket.position.copy(point);
    ticket.position.x += 1.54 * closeUp;
    ticket.position.y += 0.16 * closeUp;
    ticket.rotation.set(0, lerp(0.21, -0.13, travel), 0.14 * Math.sin(travel * Math.PI * 2));
    const reveal = smoothstep(value, 0, 0.16) * (1 - smoothstep(value, 2.66, 2.87));
    ticket.scale.setScalar(reveal * (0.9 + 0.21 * Math.sin(travel * Math.PI)));
    check.scale.setScalar(complete);
    echo.scale.setScalar(smoothstep(value, 1, 1.21) * (1 - returning));
    mark.scale.setScalar(smoothstep(value, 2.14, 2.29));
    const tail = smoothstep(value, 1.43, 2.19);
    const first = Math.floor(tail * 80);
    arc.geometry.setDrawRange(first * 48, Math.max(0, Math.ceil(travel * 80) - first) * 48);
    for (const [i, spark] of sparks.entries()) {
      const t = travel - (i + 1) / 56;
      spark.visible = t > 0 && travel < 1;
      if (!spark.visible) continue;
      path.getPoint(t, spark.position);
      spark.position.y += Math.sin(i * 5 + phase * 9) * 0.17;
      spark.scale.setScalar((1 - i / sparks.length) * Math.sin(travel * Math.PI));
    }
    dots.color.copy(line.color);
    particles.rotation.z = 0.16 * Math.sin(phase);
    particles.position.y = 0.28 * Math.cos(phase);
    renderer.render(scene, camera);
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    const width = Math.max(10.7, 7.6 * w / h);
    camera.right = width / 2;
    camera.left = -camera.right;
    camera.top = width * h / w / 2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    draw(Math.max(0, progress), true);
  }
  const size = new ResizeObserver(resize);
  const theme = new MutationObserver(() => { palette(); draw(progress, true); });
  resize();
  size.observe(canvas);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  canvas.addEventListener('webglcontextlost', onFailure);
  return {
    draw,
    dispose() {
      size.disconnect();
      theme.disconnect();
      canvas.removeEventListener('webglcontextlost', onFailure);
      world.traverse((item) => { if (item instanceof THREE.Mesh) item.geometry.dispose(); });
      for (const material of materials) material.dispose();
      dust.dispose();
      dots.dispose();
      renderer.dispose();
    },
  };
}

export function SyncScene(): React.JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<((value: number) => void) | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!canvas.current || failed) return;
    try {
      const scene = mountScene(canvas.current, () => setFailed(true));
      draw.current = scene.draw;
      return () => {
        draw.current = null;
        scene.dispose();
      };
    } catch {
      setFailed(true);
    }
  }, [failed]);
  return failed ? <SyncStory /> : <SyncStory draw={draw} canvas={canvas} />;
}

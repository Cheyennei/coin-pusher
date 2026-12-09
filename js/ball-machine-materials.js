import * as T from '../vendor/three-0.180.0/three.module.min.js';

let machineReflection;
let contactShadow;

export function ballReflectionMap() {
  if (machineReflection) return machineReflection;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const ambient = ctx.createLinearGradient(0, 0, 0, 128);
  ambient.addColorStop(0, '#afb9c3');
  ambient.addColorStop(.45, '#47454c');
  ambient.addColorStop(.62, '#1d2228');
  ambient.addColorStop(1, '#6a564c');
  ctx.fillStyle = ambient;
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#f8e6c4';
  ctx.fillRect(33, 17, 83, 12);
  ctx.fillStyle = '#f3f9ff';
  ctx.fillRect(168, 32, 47, 7);
  ctx.fillStyle = '#8baabc';
  ctx.fillRect(127, 45, 12, 36);
  machineReflection = new T.CanvasTexture(canvas);
  machineReflection.mapping = T.EquirectangularReflectionMapping;
  machineReflection.colorSpace = T.SRGBColorSpace;
  return machineReflection;
}

export function ballContactShadow() {
  if (contactShadow) return contactShadow;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 40;
  const ctx = canvas.getContext('2d');
  const edge = ctx.createRadialGradient(20, 20, 0, 20, 20, 20);
  edge.addColorStop(0, 'rgba(5, 6, 14, .8)');
  edge.addColorStop(.38, 'rgba(5, 6, 14, .48)');
  edge.addColorStop(1, 'rgba(5, 6, 14, 0)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 40, 40);
  contactShadow = new T.CanvasTexture(canvas);
  contactShadow.colorSpace = T.SRGBColorSpace;
  return contactShadow;
}

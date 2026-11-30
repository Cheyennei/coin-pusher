import * as T from '../vendor/three-0.180.0/three.module.min.js';

export function canvasTexture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (paint) paint(ctx, width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return { ctx, texture };
}

export function heading(text, subtitle) {
  return canvasTexture(1024, 160, (ctx, w, h) => {
    const wash = ctx.createLinearGradient(0, 0, 0, h);
    wash.addColorStop(0, '#193b39');
    wash.addColorStop(.52, '#0a272a');
    wash.addColorStop(1, '#164043');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#a88953';
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.strokeRect(16, 16, w - 32, h - 32);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 84px Georgia, serif';
    ctx.fillStyle = '#06171a';
    ctx.fillText(text, w / 2 + 3, 76);
    ctx.fillStyle = '#ffe5a2';
    ctx.fillText(text, w / 2, 72);
    ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#d6c59b';
    ctx.fillText(subtitle, w / 2, 127);
  }).texture;
}

export function backPrint() {
  return canvasTexture(512, 640, (ctx, w, h) => {
    ctx.fillStyle = '#10403c';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 32; i += 2) {
      ctx.fillStyle = '#154c44';
      ctx.beginPath();
      ctx.moveTo(w / 2, 340);
      ctx.arc(w / 2, 340, 650, i * Math.PI / 16, (i + 1) * Math.PI / 16);
      ctx.fill();
    }
    ctx.strokeStyle = '#af9762';
    ctx.lineWidth = 2;
    ctx.strokeRect(7, 5, w - 14, h - 10);
    ctx.strokeRect(12, 10, w - 24, h - 20);
    for (let i = 0; i < 90; i++) {
      const x = 16 + (i * 137 % 480), y = 18 + (i * 157 % 600);
      ctx.fillStyle = '#689180';
      ctx.fillRect(x, y, 2, 2);
    }
  }).texture;
}

export function coinStamp() {
  return canvasTexture(192, 192, (ctx, w) => {
    const r = w / 2;
    ctx.translate(r, r);
    ctx.fillStyle = '#e1d8c0';
    ctx.fillRect(-r, -r, w, w);
    for (const radius of [89, 78, 69]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.strokeStyle = '#948365';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    for (let i = 0; i < 48; i++) {
      ctx.rotate(Math.PI / 24);
      ctx.fillStyle = '#8e8067';
      ctx.fillRect(-1.4, 81, 2.8, 6);
    }
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = i * Math.PI / 5 - Math.PI / 2;
      const rad = i % 2 ? 23 : 49;
      ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.strokeStyle = '#7b684e';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.fillStyle = '#fff3d4';
    ctx.fill();
  }).texture;
}

export function studioReflections(renderer) {
  const { texture } = canvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#343942';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#a5a9a2';
    ctx.fillRect(0, 0, w, h / 2);
    for (const [x, width] of [[16, 68], [170, 24], [302, 104], [454, 20]]) {
      ctx.fillStyle = '#fff4df';
      ctx.fillRect(x, 32, width, 82);
    }
    ctx.fillStyle = '#28302d';
    ctx.fillRect(0, 185, w, 71);
  });
  texture.mapping = T.EquirectangularReflectionMapping;
  const generator = new T.PMREMGenerator(renderer);
  const env = generator.fromEquirectangular(texture);
  generator.dispose();
  texture.dispose();
  return env;
}

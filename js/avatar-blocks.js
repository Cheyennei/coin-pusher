import * as T from '../vendor/three-0.180.0/three.module.min.js';

export const DEFAULT_JACKET = 0xb64c39;
const tile = 16;
const geometry = new T.BoxGeometry();
const uv = geometry.attributes.uv;
for (let face=0;face<6;face++) {
  for (let corner=0;corner<4;corner++) {
    const i=face*4+corner;
    uv.setXY(i,(face*tile+.5+uv.getX(i)*(tile-1))/(6*tile),(.5+uv.getY(i)*(tile-1))/tile);
  }
}

const cache = new Map();
const cream='#f2ddae', ink='#283240', brass='#efa95b', skin='#c78e70';

function paint(kind,face,rect,jacket) {
  const front=face===5, back=face===4, top=face===2, bottom=face===3;
  const band=(y,h,color)=>rect(0,y,16,h,color);
  if (kind==='head') {
    band(0,16,back || top ? '#443137' : skin);
    if (bottom) return;
    band(0,4,'#443137');
    if (front) {
      rect(0,3,3,4,'#443137'); rect(11,3,5,2,'#443137');
      for (const x of [3,10]) {
        rect(x,7,3,1,'#694646'); rect(x,9,3,2,'#f3d8ae'); rect(x+1,9,2,2,ink);
      }
      rect(7,11,2,1,'#ab705c'); rect(6,13,4,1,'#895c51');
    } else if (!back && !top) {
      rect(6,4,4,6,'#443137'); rect(6,10,3,2,'#d7a180');
    }
    return;
  }
  if (kind==='cap') {
    band(0,16,'#254952');
    if (top || bottom) return;
    band(12,4,'#163944');
    if (front) { rect(6,4,5,5,cream); rect(7,5,3,3,brass); }
    return;
  }
  if (kind==='torso' || kind==='upperArm' || kind==='forearm') {
    band(0,16,jacket);
    if (kind==='forearm') {
      if (bottom) { band(0,16,skin); return; }
      if (top) return;
      band(5,1,cream); band(6,3,'#32414a'); band(9,7,skin);
      if (!back) rect(1,10,2,3,'#ce9778');
      return;
    }
    if (top || bottom) return;
    if (kind==='upperArm') { band(4,2,brass); band(6,1,cream); return; }
    band(14,2,'#32414a');
    if (front) {
      rect(5,0,6,2,ink); rect(7,2,2,2,cream); rect(8,4,1,10,'#795c52');
      rect(2,4,3,3,cream); rect(3,5,1,1,brass);
      rect(11,9,3,1,'#534a4a'); rect(2,10,3,1,'#534a4a');
    }
    if (back) {
      rect(6,3,5,2,cream); rect(4,5,4,2,cream); rect(8,6,4,2,brass); rect(5,8,4,2,brass);
    }
    return;
  }
  band(0,16,kind==='boot' ? '#39404a' : '#344858');
  if (top || bottom) return;
  if (kind==='boot') {
    band(12,4,'#c6bdab');
    if (front) { rect(4,3,8,1,cream); rect(4,6,8,1,cream); }
  } else if (face<2) {
    rect(6,0,2,16,'#445d68');
  }
}

function material(kind,color) {
  const jacketed=['torso','upperArm','forearm'].includes(kind);
  const key=jacketed ? kind+color : kind;
  if (cache.has(key)) return cache.get(key);
  const canvas=document.createElement('canvas');
  canvas.width=tile*6;
  canvas.height=tile;
  const c=canvas.getContext('2d');
  const jacket='#'+color.toString(16).padStart(6,'0');
  for (let face=0;face<6;face++) {
    paint(kind,face,(x,y,w,h,tint)=>{
      c.fillStyle=tint;
      c.fillRect(face*tile+x,y,w,h);
    },jacket);
  }
  const texture=new T.CanvasTexture(canvas);
  texture.colorSpace=T.SRGBColorSpace;
  texture.magFilter=T.NearestFilter;
  texture.minFilter=T.NearestMipmapLinearFilter;
  const result=new T.MeshStandardMaterial({map:texture,roughness:.93});
  cache.set(key,result);
  return result;
}

export function blockPart(parent,kind,color,x,y,z,w,h,d) {
  const mesh=new T.Mesh(geometry,material(kind,color));
  mesh.position.set(x,y,z);
  mesh.scale.set(w,h,d);
  parent.add(mesh);
  return mesh;
}

export function recolorPart(mesh,kind,color) {
  mesh.material=material(kind,color);
}

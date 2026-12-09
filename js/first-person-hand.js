import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { blockPart, recolorPart, DEFAULT_JACKET } from './avatar-blocks.js';

export class FirstPersonHand {
  constructor(camera) {
    this.camera=camera;
    this.root=new T.Group();
    camera.add(this.root);
    this.arm=blockPart(this.root,'forearm',DEFAULT_JACKET,0,0,0,1,1,1);
    this.axis=new T.Vector3();
    this.side=new T.Vector3();
    this.normal=new T.Vector3();
    this.basis=new T.Matrix4();

    const finish=color=>new T.MeshStandardMaterial({color,roughness:.65});
    this.coin=new T.Mesh(new T.CylinderGeometry(3.5,3.5,.8,24),finish(0xf6c662));
    this.coin.rotation.x=1.05;
    this.ball=new T.Mesh(new T.SphereGeometry(4.4,16,12),finish(0xff8774));
    this.ticket=new T.Mesh(new T.BoxGeometry(11,6.8,.24),finish(0xffe1aa));
    const stripe=new T.Mesh(new T.PlaneGeometry(10,1.4),finish(0x257c79));
    stripe.position.set(0,1.7,.14);
    this.ticket.add(stripe);
    this.root.add(this.coin,this.ball,this.ticket);
    this.coin.visible=this.ball.visible=this.ticket.visible=false;
    this.started=-Infinity;
    this.aim={x:0,y:-.1};
  }

  setJacket(color) {
    recolorPart(this.arm,'forearm',color);
    document.documentElement.style.setProperty('--avatar-jacket','#'+color.toString(16).padStart(6,'0'));
  }

  use(kind,aim) {
    this.kind=kind;
    this.aim=aim ?? {x:.08,y:-.18};
    this.started=performance.now();
  }

  update(now,stride,reduced) {
    const {camera,root,axis,side,normal}=this;
    const halfH=Math.tan(T.MathUtils.degToRad(camera.fov*.5));
    const halfW=halfH*camera.aspect;
    const size=Math.min(1,halfW/.60);
    const t=Math.min(1,(now-this.started)/500);
    const reach=Math.sin(Math.PI*t)**2;
    const bob=reduced ? 0 : stride;
    const depth=69+reach*15;
    // Keep the elbow just outside the view. Even a click in the far corner is
    // a short reach in that direction, with a continuous sleeve to the screen edge.
    const x=.69+.026*bob+reach*T.MathUtils.clamp((this.aim.x-.69)*.58,-.54,.20);
    const y=-.59+.018*Math.abs(bob)+reach*T.MathUtils.clamp((this.aim.y+.59)*.62,-.18,.40);
    root.position.set(x*halfW*depth,y*halfH*depth,-depth);
    axis.set(1.13*halfW*38,-1.39*halfH*38,-38).sub(root.position);
    this.arm.position.copy(axis).multiplyScalar(.5);
    this.arm.scale.set(10.8*size,axis.length(),11.9*size);
    axis.normalize();
    side.set(1,0,0).addScaledVector(axis,-axis.x).normalize();
    normal.crossVectors(side,axis);
    this.arm.quaternion.setFromRotationMatrix(this.basis.makeBasis(side,axis,normal));

    this.coin.position.set(-4.5*size,2.3*size,1.4*size);
    this.ticket.position.set(-7.4*size,2.3*size,1.4*size);
    this.coin.scale.setScalar(size);
    this.ball.position.copy(this.coin.position);
    this.ball.scale.setScalar(size);
    this.ticket.scale.setScalar(size);
    this.coin.visible=this.kind==='pay' && t<.56;
    this.ball.visible=this.kind==='ball' && t<.56;
    this.ticket.visible=(this.kind==='scan' && t<.82) || (this.kind==='take' && t>.45 && t<1);
  }
}

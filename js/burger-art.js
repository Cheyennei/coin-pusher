const fillings=['#74512e','#a75037','#6c412c','#805739','#7f4836'];

export function paintBurger(ctx,x,y,w,h,variant=0) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(w/100,h/72);
  ctx.lineJoin='round';

  const bun=ctx.createLinearGradient(0,-35,0,36);
  bun.addColorStop(0,'#ffe096');
  bun.addColorStop(.42,'#f1ab4e');
  bun.addColorStop(1,'#cc6f2b');

  ctx.beginPath();
  ctx.moveTo(-45,18);ctx.quadraticCurveTo(-48,35,-32,36);
  ctx.quadraticCurveTo(0,41,32,36);ctx.quadraticCurveTo(47,34,46,18);
  ctx.closePath();ctx.fillStyle=bun;ctx.fill();
  ctx.strokeStyle='#864621';ctx.lineWidth=2;ctx.stroke();

  ctx.beginPath();ctx.roundRect(-49,6,98,17,8);
  ctx.fillStyle=fillings[variant%fillings.length];ctx.fill();
  ctx.beginPath();ctx.moveTo(-48,7);ctx.lineTo(-30,7);ctx.lineTo(-10,20);
  ctx.lineTo(5,10);ctx.lineTo(34,17);ctx.lineTo(46,7);
  ctx.lineTo(48,2);ctx.lineTo(-48,2);ctx.closePath();
  ctx.fillStyle=variant%2===0 ? '#ffcf54' : '#ffe887';ctx.fill();

  ctx.beginPath();ctx.roundRect(-47,-4,94,11,5);
  ctx.fillStyle='#d6473d';ctx.fill();
  ctx.beginPath();ctx.moveTo(-49,-9);ctx.lineTo(49,-9);
  ctx.lineTo(47,1);ctx.quadraticCurveTo(39,8,31,1);
  ctx.quadraticCurveTo(20,7,10,0);ctx.quadraticCurveTo(-1,7,-10,1);
  ctx.quadraticCurveTo(-24,8,-33,1);ctx.quadraticCurveTo(-45,7,-49,-1);
  ctx.closePath();ctx.fillStyle='#70a841';ctx.fill();

  ctx.beginPath();ctx.moveTo(-48,-7);
  ctx.bezierCurveTo(-49,-31,-22,-38,0,-38);
  ctx.bezierCurveTo(23,-38,48,-30,49,-7);
  ctx.quadraticCurveTo(13,-2,-48,-7);
  ctx.closePath();ctx.fillStyle=bun;ctx.fill();ctx.stroke();
  ctx.strokeStyle='#fff1ba';ctx.lineCap='round';ctx.lineWidth=2.3;
  const seeds=[[-32,-23],[-17,-30],[5,-31],[22,-26],[34,-17],[-4,-22],[-24,-15],[15,-16]];
  for(const [i,[sx,sy]] of seeds.entries()) {
    ctx.beginPath();ctx.moveTo(sx,sy);ctx.lineTo(sx+3,sy+(i%2 ? 1.5 : -2));ctx.stroke();
  }
  ctx.restore();
}

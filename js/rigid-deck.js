// Rapier uses Y-up metres. The cabinet uses x (across), y (depth), z (height).
// Positions stored on a token are its centre minus half its flat thickness.
const SCALE = 50;
let engine;
let initializing;

export function prepareDeckPhysics() {
  return initializing ??= import('../vendor/rapier-0.17.3/rapier.mjs').then(async ({default: rapier}) => {
    await rapier.init();
    engine = rapier;
  });
}

export class RigidDeck {
  constructor(p, cabinet) {
    this.world = new engine.World({ x: 0, y: -26, z: 0 });
    this.world.numSolverIterations = 5;
    this.world.numAdditionalFrictionIterations = 4;
    this.bodies = new Map();
    this.restSamples = new WeakMap();
    this.deckFront = cabinet.deckFront;
    const width = p.PUSHER_HALF_W, front = cabinet.deckFront;
    const depth = p.PUSHER_MAX_Y + p.R * 2;
    this.plateDepth = depth;
    this.plate = this.world.createRigidBody(engine.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(0, p.PUSHER_Z / (2*SCALE), (p.pusherY - depth/2) / SCALE));
    this.world.createCollider(engine.ColliderDesc.cuboid(width/SCALE, p.PUSHER_Z/(2*SCALE), depth/(2*SCALE))
      .setFriction(.54).setRestitution(0), this.plate);

    const prism = (outline, low, high, friction) => {
      const vertices = [];
      for (const height of [low, high]) {
        for (const [x, y] of outline) vertices.push(x/SCALE, height/SCALE, y/SCALE);
      }
      this.world.createCollider(engine.ColliderDesc.convexHull(new Float32Array(vertices))
        .setFriction(friction).setRestitution(0));
    };
    const nose = p.fanHalfWidth(front);
    // Separate the rectangle and flared deck so a convex hull cannot cut across the bend.
    prism([[-width,-depth],[width,-depth],[width,p.PUSHER_MAX_Y],[-width,p.PUSHER_MAX_Y]], -13,0,.53);
    prism([[-width,p.PUSHER_MAX_Y],[width,p.PUSHER_MAX_Y],[nose,front],[-nose,front]], -13,0,.53);
    prism([[-width,-12],[width,-12],[width,0],[-width,0]], 0, cabinet.boardTop,.4);
    // The fixed lower lip of the rear sign strips coins off the retracting shelf.
    prism([[-width,-12],[width,-12],[width,p.stripperDepth],[-width,p.stripperDepth]],
      p.PUSHER_Z+.5, p.PUSHER_Z+p.R*1.8, .3);
    for (const sign of [-1,1]) {
      const side = (y0,w0,y1,w1) => prism([[sign*w0,y0],[sign*w1,y1],
        [sign*(w1+10),y1],[sign*(w0+10),y0]], 0, p.PUSHER_Z+3*p.R,.42);
      side(0,width,p.PUSHER_MAX_Y,width);
      side(p.PUSHER_MAX_Y,width,p.SIDE_BAFFLE_END_Y,p.railHalfWidth(p.SIDE_BAFFLE_END_Y));
    }
    prism([[-nose-40,cabinet.glassFoot],[nose+40,cabinet.glassFoot],
      [nose+40,cabinet.glassFoot+6],[-nose-40,cabinet.glassFoot+6]], -100,100,.28);
    // The flat decks extend beneath the real overhanging side panels. Low coins
    // can enter the return gap, while a tall or tilted stack meets the skirt.
    const wingTop = Math.round(p.PUSHER_Z + 11);
    for (const sign of [-1,1]) {
      const lip = p.wingLip(sign), outside = sign*(cabinet.halfWidth-14);
      for (let i=1; i<lip.length; i++) {
        const [x0,y0] = lip[i-1], [x1,y1] = lip[i];
        prism([[x0,y0],[x1,y1],[outside,y1],[outside,y0]],wingTop-6,wingTop,.42);
        prism([[x0,y0],[x1,y1],[x1+sign*3.5,y1],[x0+sign*3.5,y0]],wingTop-25,wingTop,.42);
      }
    }
    const bevel = .013;
    this.coinShape = engine.ColliderDesc.roundCylinder(p.H/(2*SCALE)-bevel,p.R/SCALE-bevel,bevel)
      .setDensity(1.15).setFriction(.52).setRestitution(0);
  }

  attach(c, p) {
    const spin = c.rot / 2;
    const q = c.q ?? { x:0, y:Math.sin(spin), z:0, w:Math.cos(spin) };
    const d = engine.RigidBodyDesc.dynamic()
      .setTranslation(c.x/SCALE,(c.z+p.H/2)/SCALE,c.y/SCALE).setRotation(q)
      .setLinvel((c.vx ?? 0)/SCALE,(c.vz ?? 0)/SCALE,(c.vy ?? 0)/SCALE)
      .setAngvel(c.angular ?? {x:0,y:0,z:0})
      .setLinearDamping(.13).setAngularDamping(.49).setCcdEnabled(Boolean(c.entryHeight));
    const body = this.world.createRigidBody(d);
    this.world.createCollider(this.coinShape,body);
    this.bodies.set(c,body);
    return body;
  }

  remove(c) {
    this.world.removeRigidBody(this.bodies.get(c));
    this.bodies.delete(c);
  }

  supported(body) {
    const token = body.collider(0);
    let supported = false;
    this.world.contactPairsWith(token, other => {
      if (supported) return;
      this.world.contactPair(token, other, (manifold, flipped) => {
        const upwardNormal = manifold.normal().y * (flipped ? 1 : -1);
        if (upwardNormal < .25) return;
        for (let i=0; i<manifold.numSolverContacts(); i++) {
          if (manifold.solverContactDist(i) <= .002) supported = true;
        }
      });
    });
    return supported;
  }

  settleOnDeck(c, body, p, dt) {
    // Leave the moving shelf and open edges entirely to the contact solver.
    if (c.entryHeight || c.y < p.pusherY + p.R || c.y > this.deckFront - p.R ||
        Math.abs(c.x) > p.fanHalfWidth(c.y) - p.R || c.z < -p.H) {
      this.restSamples.delete(c);
      return;
    }
    const sample = this.restSamples.get(c);
    const q = c.q;
    // Compare against the beginning of the quiet period so slow sliding
    // accumulates displacement instead of looking stationary every tick.
    if (!sample || Math.hypot(c.x-sample.x, c.y-sample.y, c.z-sample.z) > .85 ||
        Math.abs(q.x*sample.q.x + q.y*sample.q.y + q.z*sample.q.z + q.w*sample.q.w) < .9975) {
      this.restSamples.set(c, { x:c.x, y:c.y, z:c.z, q, time:0 });
      return;
    }
    sample.time += dt;
    if (sample.time < .6) return;
    this.restSamples.delete(c);
    if (!this.supported(body)) return;
    body.sleep();
    c.sleeping = true;
    c.vx = c.vy = c.vz = 0;
    c.angular = { x:0, y:0, z:0 };
  }

  step(dt, p) {
    for (const c of p.coins) if (!this.bodies.has(c)) this.attach(c,p);
    if (this.bodies.size !== p.coins.length) {
      const live = new Set(p.coins);
      for (const c of this.bodies.keys()) if (!live.has(c)) this.remove(c);
    }
    this.plate.setNextKinematicTranslation({ x:0, y:p.PUSHER_Z/(2*SCALE), z:(p.pusherY-this.plateDepth/2)/SCALE });
    // Dense beds have more simultaneous contacts per solver pass.
    const dense = p.coins.length > 360;
    this.world.numSolverIterations = dense ? 3 : 5;
    this.world.numAdditionalFrictionIterations = dense ? 2 : 4;
    this.world.timestep = dt;
    this.world.step();
    for (const [c,b] of this.bodies) {
      if (b.isSleeping() && c.sleeping) continue;
      const pos = b.translation(), v = b.linvel();
      const previousVz = c.vz;
      c.sleeping = b.isSleeping();
      c.x = pos.x*SCALE;
      c.y = pos.z*SCALE;
      c.z = pos.y*SCALE - p.H/2;
      c.vx = v.x*SCALE;
      c.vy = v.z*SCALE;
      c.vz = v.y*SCALE;
      c.q = b.rotation();
      c.angular = b.angvel();
      if (!c.sleeping) this.settleOnDeck(c, b, p, dt);
      else this.restSamples.delete(c);
      if (c.entryHeight) {
        if (!c.deckContact && (c.sleeping || c.vz > previousVz || Math.abs(c.vz) < 12) && this.supported(b)) {
          c.deckContact = true;
          p.callbacks.onDeckContact?.();
        }
        if (c.sleeping || (c.deckContact && Math.abs(c.vz) < 12)) {
          c.entryHeight = 0;
          b.enableCcd(false);
        }
      }
    }
  }
}

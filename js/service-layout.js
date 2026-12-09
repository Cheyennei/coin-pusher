// Shared scene and interaction coordinates, also used by the online server.
export const PUSHER_LAYOUT = {
  machineZ: -930,
  seatZ: 220, // cabinet front (790) + seat clearance (360)
  x: Object.freeze([-1000,0,1000,2050,2868]),
  count: 5,
};
export const FOOD_PUSHER_INDEX=3;
export const isFoodPusher=index=>index>=FOOD_PUSHER_INDEX && index<PUSHER_LAYOUT.count;

export const SERVICE = {
  counter: { x: 3100, z: 1880, yaw: -Math.PI / 2, frontX: -1, frontZ: 0,
    width: 655, depth: 424, back: -177, face: 247, heightScale: 1.9, reach: 810 },
  deposit: { x: 3100, z: 990, yaw: -Math.PI / 2, frontX: -1, frontZ: 0,
    width: 520, depth: 339, back: -156, face: 183, heightScale: 1.5, reach: 790 },
  derby: { x: 0, z: 3380, reach: 1120 },
  drop: { x: 2360, z: 2860, reach: 940 },
  pinball: { x: 2760, z: 4120, reach: 960 },
  stack: { x: -3000, z: 590, reach: 1060, face: 410, frontX:1, frontZ:0 },
  lottery: { x: -3000, z: 4180, yaw: Math.PI / 2, frontX: 1, frontZ: 0,
    width: 1145, depth: 686, back: -274, face: 412, reach: 1800 },
};

export const SCRATCH_TABLES = [
  { x: -2740, z: 1730, reach: 690 },
  { x: -2740, z: 2680, reach: 690 },
];

export function nearbyService(x, z, name) {
  const station = SERVICE[name];
  const dx = x - station.x, dz = z - station.z;
  if (station.face !== undefined && dx * station.frontX + dz * station.frontZ < station.face) return false;
  return Math.hypot(dx, dz) < station.reach;
}

export function nearbyScratchTable(x, z) {
  return SCRATCH_TABLES.some(table => Math.hypot(x - table.x, z - table.z) < table.reach);
}

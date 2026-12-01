export const SERVICE = {
  counter: { x: 2780, z: 1450, reach: 490 },
  deposit: { x: 2100, z: 1500, reach: 470 },
};

export function nearbyService(x, z, name) {
  const station = SERVICE[name];
  return Math.hypot(x - station.x, z - station.z) < station.reach;
}

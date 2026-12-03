import * as T from '../vendor/three-0.180.0/three.module.min.js';

// Reuse one draw call for repeated trim, lamps and plants of the same material.
export function batchDecorations(group) {
  const byGeometry = new Map();
  const candidates = group.children.filter(mesh => mesh.isMesh && !mesh.isInstancedMesh && !mesh.children.length && !mesh.material.transparent);
  for (const mesh of candidates) {
    if (!byGeometry.has(mesh.geometry)) byGeometry.set(mesh.geometry, new Map());
    const byMaterial = byGeometry.get(mesh.geometry);
    if (!byMaterial.has(mesh.material)) byMaterial.set(mesh.material, []);
    byMaterial.get(mesh.material).push(mesh);
  }
  for (const byMaterial of byGeometry.values()) {
    for (const meshes of byMaterial.values()) {
      if (meshes.length < 3) continue;
      const batch = new T.InstancedMesh(meshes[0].geometry, meshes[0].material, meshes.length);
      meshes.forEach((mesh, index) => {
        mesh.updateMatrix();
        batch.setMatrixAt(index, mesh.matrix);
      });
      group.remove(...meshes);
      group.add(batch);
    }
  }
}

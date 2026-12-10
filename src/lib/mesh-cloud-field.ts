import { tetrahedraCases, tetrahedraCaseStride } from './mesh-cloud-cases';

export const halfExtent = [24, 8, 24] as const;
export type MeshMethod = 'mc' | 'mt';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (t: number) => t * t * (3 - 2 * t);

function hash(x: number, y: number, z: number) {
  const h = Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801) ^ Math.imul(z, 2798796415);
  return (Math.imul(h ^ (h >>> 16), 2246822519) >>> 8) / 16777216;
}

function noise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const u = smooth(x - ix), v = smooth(y - iy), w = smooth(z - iz);
  const a = mix(hash(ix, iy, iz), hash(ix + 1, iy, iz), u);
  const b = mix(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), u);
  const c = mix(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), u);
  const d = mix(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), u);
  return mix(mix(a, b, v), mix(c, d, v), w);
}

// CloudLayer and SampleCloud in the Unity prototype, in shape coordinates.
// https://github.com/66six11/TA-Unity/blob/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/MeshCloud/Resources/MeshCloud/CloudMesher.compute#L131-L179
function cloudField(x: number, y: number, z: number, phase: number) {
  // Sample a patch away from the middle of the original cloud sea.
  const qx = x + 32 - 0.8 * phase, qy = y - 0.1 * phase, qz = z - 32 - 0.35 * phase;
  const warpedX = qx + 19 * (noise(qx * 0.043, qz * 0.043, 19) - 0.5);
  const warpedZ = qz + 19 * (noise(qx * 0.043, qz * 0.043, 47) - 0.5);
  const coverage = 0.58 * noise(warpedX * 0.049, warpedZ * 0.049, 31)
    + 0.29 * noise(warpedX * 0.106, warpedZ * 0.106, 107)
    + 0.13 * noise(warpedX * 0.23, warpedZ * 0.23, 19);
  const base = -2.2 + (noise(qx * 0.037, qz * 0.037, 15) - 0.5) * 1.6;
  const top = 0.9 + 4.2 * clamp((coverage - 0.43) * 2.8)
    + (noise(warpedX * 0.14, warpedZ * 0.14, 7) - 0.5) * 1.7;
  const slab = Math.max(base - y, y - top);
  const column = (0.48 - coverage) * 19;
  const blend = clamp(0.5 + 0.5 * (slab - column) / 2.3);
  const layer = mix(column, slab, blend) + 2.3 * blend * (1 - blend);

  const edge = Math.min(halfExtent[0] - Math.abs(x), halfExtent[2] - Math.abs(z));
  const taper = (1 - smooth(clamp((edge - 1) / 9))) * 9;
  const turbulence = (noise(qx * 0.29, qy * 0.29, qz * 0.29) - 0.5) * 3
    + (noise(qx * 0.64 + 31, qy * 0.64 + 31, qz * 0.64 + 31) - 0.5) * 1.25
    + (noise(qx * 1.26 + 73, qy * 1.26 + 73, qz * 1.26 + 73) - 0.5) * 0.45;
  const bounds = Math.min(edge - 1, halfExtent[1] - 0.4 - Math.abs(y));
  return Math.max(layer + taper + 0.8 * turbulence - 0.35, -bounds);
}

export function extractCloud(cubeCases: Uint32Array, spacing: number, phase: number, method: MeshMethod = 'mc') {
  const cases = method === 'mt' ? tetrahedraCases : cubeCases;
  const caseStride = method === 'mt' ? tetrahedraCaseStride : 6;
  const [nx, ny, nz] = halfExtent.map((radius) => 2 * radius / spacing + 1);
  const row = nx;
  const slice = nx * ny;
  const field = new Float32Array(slice * nz);
  const texture = new Uint8Array(field.length);
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const index = x + row * y + slice * z;
        const value = cloudField(x * spacing - halfExtent[0], y * spacing - halfExtent[1], z * spacing - halfExtent[2], phase);
        field[index] = value;
        texture[index] = Math.round(clamp(value * 0.25 + 0.5) * 255);
      }
    }
  }

  const positions = [];
  const corners = [0, 1, row, row + 1, slice, slice + 1, slice + row, slice + row + 1];
  const gradient = (p: number, coord: number, size: number, axis: number) =>
    field[p + (coord < size - 1 ? axis : 0)] - field[p - (coord > 0 ? axis : 0)];
  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const start = x + row * y + slice * z;
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          if (field[start + corners[c]] < 0) mask |= 1 << c;
        }
        const tableRow = mask * caseStride;
        for (let tri = 1; tri <= cases[tableRow]; tri++) {
          let edges = cases[tableRow + tri];
          for (let vertex = 0; vertex < 3; vertex++, edges >>>= 8) {
            const a = (edges >>> 4) & 7, b = edges & 7;
            const ai = start + corners[a], bi = start + corners[b];
            const t = field[ai] / (field[ai] - field[bi]);
            const ax = x + (a & 1), bx = x + (b & 1);
            const ay = y + ((a >>> 1) & 1), by = y + ((b >>> 1) & 1);
            const az = z + (a >>> 2), bz = z + (b >>> 2);
            const dx = mix(gradient(ai, ax, nx, 1), gradient(bi, bx, nx, 1), t);
            const dy = mix(gradient(ai, ay, ny, row), gradient(bi, by, ny, row), t);
            const dz = mix(gradient(ai, az, nz, slice), gradient(bi, bz, nz, slice), t);
            positions.push(
              mix(ax, bx, t) * spacing - halfExtent[0],
              mix(ay, by, t) * spacing - halfExtent[1],
              mix(az, bz, t) * spacing - halfExtent[2],
              dx, dy, dz,
            );
          }
        }
      }
    }
  }
  return { vertices: new Float32Array(positions), texture, nx, ny, nz };
}

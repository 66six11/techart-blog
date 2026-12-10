// Unity's six tetrahedra share the cube diagonal from corner 0 to corner 7.
// https://github.com/66six11/TA-Unity/blob/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/MeshCloud/Resources/MeshCloud/CloudMarchingTetrahedra.hlsl
const tetrahedra = [
  [0, 1, 3, 7], [0, 1, 5, 7], [0, 2, 3, 7],
  [0, 2, 6, 7], [0, 4, 5, 7], [0, 4, 6, 7],
] as const;

export const tetrahedraCaseStride = 13;
export const tetrahedraCases = new Uint32Array(256 * tetrahedraCaseStride);

function edge(a: number, b: number) {
  return (Math.min(a, b) << 4) | Math.max(a, b);
}

function corner(index: number) {
  return [index & 1, (index >>> 1) & 1, index >>> 2];
}

function midpoint(encodedEdge: number) {
  const a = corner(encodedEdge >>> 4);
  const b = corner(encodedEdge & 7);
  return a.map((value, i) => (value + b[i]) * 0.5);
}

function orientedTriangle(a: number, b: number, c: number, outsideCorner: number) {
  // Unit signs are enough to determine winding for a fixed tetrahedron case.
  const p = midpoint(a), q = midpoint(b), r = midpoint(c);
  const u = q.map((value, i) => value - p[i]);
  const v = r.map((value, i) => value - p[i]);
  const outward = corner(outsideCorner).map((value, i) => value - p[i]);
  const facing = (u[1] * v[2] - u[2] * v[1]) * outward[0]
    + (u[2] * v[0] - u[0] * v[2]) * outward[1]
    + (u[0] * v[1] - u[1] * v[0]) * outward[2];
  if (facing < 0) [b, c] = [c, b];
  return a | (b << 8) | (c << 16);
}

for (let mask = 1; mask < 255; mask++) {
  const row = mask * tetrahedraCaseStride;
  let count = 0;
  for (const tetrahedron of tetrahedra) {
    const inside = tetrahedron.filter((i) => mask & (1 << i));
    const outside = tetrahedron.filter((i) => !(mask & (1 << i)));
    if (inside.length === 0 || outside.length === 0) continue;

    if (inside.length === 2) {
      const [a, d] = inside;
      const [b, c] = outside;
      tetrahedraCases[row + ++count] = orientedTriangle(edge(a, b), edge(a, c), edge(d, c), b);
      tetrahedraCases[row + ++count] = orientedTriangle(edge(a, b), edge(d, c), edge(d, b), b);
    } else {
      const [a] = inside.length === 1 ? inside : outside;
      const [b, c, d] = inside.length === 1 ? outside : inside;
      tetrahedraCases[row + ++count] = orientedTriangle(edge(a, b), edge(a, c), edge(a, d), outside[0]);
    }
  }
  tetrahedraCases[row] = count;
}

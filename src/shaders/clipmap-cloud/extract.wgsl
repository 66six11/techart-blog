// Unity source: https://github.com/66six11/TA-Unity/blob/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/LargeWorldMeshCloudLab/LargeWorldCloud.compute
struct Ring {
    origin: vec2i,
    stride: i32,
    width: f32,
}

struct Scene {
    rings: array<Ring, 5>,
    planes: array<vec4f, 6>,
    dimensions: vec4u, // cells across, vertical cells, triangle capacity, padding
    layer: vec4f, // finest step, base height, vertical step, phase
    focus: vec2f,
    wind: vec2f,
}

struct CloudVertex {
    position: vec3f,
    level: f32,
    normal: vec3f,
}

struct Samples {
    position: array<vec3f, 19>,
    density: array<f32, 19>,
    signs: u32,
}

@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var<storage, read_write> counts: array<atomic<u32>, 3>;
@group(0) @binding(2) var<storage, read_write> activeCells: array<vec4u>;
@group(0) @binding(3) var<storage, read_write> vertices: array<CloudVertex>;
@group(0) @binding(4) var<storage, read_write> extractionArgs: array<u32, 3>;
@group(0) @binding(5) var<storage, read_write> renderArgs: array<u32, 4>;

fn hash(p: vec3i) -> f32 {
    let v = bitcast<vec3u>(p);
    let h = (v.x * 1597334677u) ^ (v.y * 3812015801u) ^ (v.z * 2798796415u);
    return f32(((h ^ (h >> 16u)) * 2246822519u) >> 8u) / 16777216.0;
}

fn noise(p: vec3f) -> f32 {
    let i = vec3i(floor(p));
    let uv = fract(p);
    let f = uv * uv * (3.0 - 2.0 * uv);
    let a = mix(hash(i), hash(i + vec3i(1, 0, 0)), f.x);
    let b = mix(hash(i + vec3i(0, 1, 0)), hash(i + vec3i(1, 1, 0)), f.x);
    let c = mix(hash(i + vec3i(0, 0, 1)), hash(i + vec3i(1, 0, 1)), f.x);
    let d = mix(hash(i + vec3i(0, 1, 1)), hash(i + vec3i(1)), f.x);
    return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}

fn filteredNoise(p: vec3f, frequency: f32, footprint: f32) -> f32 {
    let weight = 1.0 - smoothstep(0.35, 0.75, footprint * frequency);
    if (weight <= 0.0) { return 0.0; }
    return (noise(p) - 0.5) * weight;
}

fn cloudLayer(p: vec3f, footprint: f32) -> f32 {
    let xz = p.xz;
    let distortion = vec2f(noise(vec3f(xz * 0.043, 19.0)), noise(vec3f(xz * 0.043, 47.0))) - 0.5;
    let warped = xz + distortion * 19.0;
    let cover = 0.58 * noise(vec3f(warped * 0.049, 31.0))
        + 0.29 * (0.5 + filteredNoise(vec3f(warped * 0.106, 107.0), 0.106, footprint))
        + 0.13 * (0.5 + filteredNoise(vec3f(warped * 0.23, 19.0), 0.23, footprint));
    let column = (0.48 - cover) * 19.0;
    let base = -2.2 + (noise(vec3f(xz * 0.037, 15.0)) - 0.5) * 1.6;
    let top = 0.9 + 4.2 * saturate((cover - 0.43) * 2.8)
        + filteredNoise(vec3f(warped * 0.14, 7.0), 0.14, footprint) * 1.7;
    let slab = max(base - p.y, p.y - top);
    let overlap = max(2.3 - abs(slab - column), 0.0);
    return max(slab, column) + overlap * overlap / 9.2;
}

fn density(p: vec3f) -> f32 {
    let relative = abs(p.xz - scene.focus);
    let worldFootprint = scene.layer.x * max(1.0, max(relative.x, relative.y) / (scene.rings[0].width * 0.45));
    let halfHeight = f32(scene.dimensions.y) * scene.layer.z * 0.5;
    let scale = 8.0;
    let verticalScale = min(scale, halfHeight / 8.0);
    let footprint = max(worldFootprint / scale, scene.layer.z / verticalScale);
    let advected = (p.xz - scene.wind * scene.layer.w) / scale;
    let shape = vec3f(advected.x, (p.y - scene.layer.y - halfHeight) / verticalScale, advected.y);
    let turbulence = 3.0 * filteredNoise(shape * 0.29, 0.29, footprint)
        + 1.25 * filteredNoise(shape * 0.64 + 31.0, 0.64, footprint)
        + 0.45 * filteredNoise(shape * 1.26 + 73.0, 1.26, footprint);
    let outer = scene.rings[4];
    let relativeToEdge = p.xz - vec2f(outer.origin) * scene.layer.x;
    let edge = min(relativeToEdge, outer.width - relativeToEdge);
    let boundary = (scene.layer.x * f32(outer.stride) - min(edge.x, edge.y)) / scale;
    let verticalBoundary = abs(shape.y) - (halfHeight / verticalScale - 0.4);
    return max(cloudLayer(shape, footprint) - 0.35 + 0.8 * turbulence, max(boundary, verticalBoundary));
}

fn corner(i: u32) -> vec3i {
    return vec3i(i32(i & 1u), i32((i >> 1u) & 1u), i32(i >> 2u));
}

const sideCorners = array<vec4u, 4>(
    vec4u(0, 4, 2, 6), vec4u(1, 5, 3, 7), vec4u(0, 1, 2, 3), vec4u(4, 5, 6, 7)
);
const topLoop = vec4u(0, 1, 5, 4);
const topSides = vec4u(2, 1, 3, 0);

fn samplePosition(xz: vec2i, y: f32) -> vec3f {
    let world = vec2f(xz) * scene.layer.x;
    return vec3f(world.x, scene.layer.y + y * scene.layer.z, world.y);
}

fn addSample(samples: ptr<function, Samples>, i: u32, p: vec3f) {
    let d = density(p);
    (*samples).position[i] = p;
    (*samples).density[i] = d;
    (*samples).signs |= select(2u, 1u, d < 0.0);
}

fn cellSamples(cell: vec4u, mask: u32) -> Samples {
    let ring = scene.rings[cell.w];
    let stride = ring.stride;
    let origin = ring.origin + vec2i(cell.xz) * stride;
    var samples: Samples;
    for (var i = 0u; i < 8u; i++) {
        let offset = corner(i);
        addSample(&samples, i, samplePosition(origin + offset.xz * stride, f32(i32(cell.y) + offset.y)));
    }
    if (mask == 0u) { return samples; }
    for (var side = 0u; side < 4u; side++) {
        if ((mask & (1u << side)) == 0u) { continue; }
        let face = sideCorners[side];
        let midpoint = origin + (corner(face.x).xz + corner(face.y).xz) * (stride >> 1u);
        addSample(&samples, 8u + 2u * side, samplePosition(midpoint, f32(cell.y)));
        addSample(&samples, 9u + 2u * side, samplePosition(midpoint, f32(cell.y) + 1.0));
    }
    let center = origin + vec2i(stride >> 1u);
    addSample(&samples, 16u, samplePosition(center, f32(cell.y)));
    addSample(&samples, 17u, samplePosition(center, f32(cell.y) + 1.0));
    addSample(&samples, 18u, samplePosition(center, f32(cell.y) + 0.5));
    return samples;
}

fn outsideFrustum(center: vec3f, extents: vec3f) -> bool {
    for (var i = 0u; i < 6u; i++) {
        let plane = scene.planes[i];
        if (dot(plane.xyz, center) + plane.w + dot(abs(plane.xyz), extents) < 0.0) { return true; }
    }
    return false;
}

@compute @workgroup_size(1)
fn resetCloud() {
    atomicStore(&counts[0], 0u);
    atomicStore(&counts[1], 0u);
    atomicStore(&counts[2], 0u);
}

@compute @workgroup_size(4, 4)
fn classify(@builtin(global_invocation_id) id: vec3u, @builtin(workgroup_id) group: vec3u) {
    let level = id.z / scene.dimensions.y;
    let y = id.z % scene.dimensions.y;
    let ring = scene.rings[level];
    let step = scene.layer.x * f32(ring.stride);
    let tile = vec2f(ring.origin) * scene.layer.x + (vec2f(group.xy) * 4.0 + 2.0) * step;
    if (outsideFrustum(vec3f(tile.x, scene.layer.y + (f32(y) + 0.5) * scene.layer.z, tile.y),
        vec3f(step * 2.0, scene.layer.z * 0.5, step * 2.0))) { return; }

    var mask = 0u;
    if (level != 0u) {
        let delta = scene.rings[level - 1u].origin - ring.origin;
        let lo = delta >> vec2u(level);
        let hi = lo + vec2i(i32(scene.dimensions.x / 2u));
        let cell = vec2i(id.xy);
        let inX = cell.x >= lo.x && cell.x < hi.x;
        let inZ = cell.y >= lo.y && cell.y < hi.y;
        if (inX && inZ) { return; }
        if (inZ && cell.x == hi.x) { mask |= 1u; }
        if (inZ && cell.x == lo.x - 1) { mask |= 2u; }
        if (inX && cell.y == hi.y) { mask |= 4u; }
        if (inX && cell.y == lo.y - 1) { mask |= 8u; }
    }

    let cell = vec4u(id.x, y, id.y, level);
    if (cellSamples(cell, mask).signs != 3u) { return; }
    let slot = atomicAdd(&counts[0], 1u);
    activeCells[slot] = vec4u(cell.xyz, level | (mask << 8u));
    if (mask != 0u) { atomicAdd(&counts[2], 1u); }
}

@compute @workgroup_size(1)
fn writeExtractionArgs() {
    extractionArgs[0] = (atomicLoad(&counts[0]) + 63u) / 64u;
    extractionArgs[1] = 1u;
    extractionArgs[2] = 1u;
}

fn crossEdge(a: vec3f, b: vec3f, da: f32, db: f32) -> vec3f {
    // Use the same endpoint order on both sides of a shared face.
    if (a.x > b.x || (a.x == b.x && (a.y > b.y || (a.y == b.y && a.z > b.z)))) {
        return mix(b, a, db / (db - da));
    }
    return mix(a, b, da / (da - db));
}

fn vertexAt(p: vec3f, fallback: vec3f, level: f32) -> CloudVertex {
    let h = scene.layer.x * 0.35;
    let dx = vec3f(h, 0, 0);
    let dy = vec3f(0, h, 0);
    let dz = vec3f(0, 0, h);
    let gradient = vec3f(density(p + dx) - density(p - dx),
        density(p + dy) - density(p - dy), density(p + dz) - density(p - dz));
    let lengthSquared = dot(gradient, gradient);
    return CloudVertex(p, level, select(fallback, gradient * inverseSqrt(max(lengthSquared, 1e-12)), lengthSquared > 1e-12));
}

fn emitTriangle(a: vec3f, b: vec3f, c: vec3f, outward: vec3f, level: f32) {
    let n = cross(b - a, c - a);
    let lengthSquared = dot(n, n);
    if (lengthSquared < 1e-16) { return; }
    let slot = atomicAdd(&counts[1], 1u);
    if (slot >= scene.dimensions.z) { return; }
    let flip = dot(n, outward) < 0.0;
    let normal = select(n, -n, flip) * inverseSqrt(lengthSquared);
    vertices[slot * 3u] = vertexAt(a, normal, level);
    vertices[slot * 3u + 1u] = vertexAt(select(b, c, flip), normal, level);
    vertices[slot * 3u + 2u] = vertexAt(select(c, b, flip), normal, level);
}

fn takeCorner(mask: ptr<function, u32>) -> u32 {
    let index = firstTrailingBit(*mask);
    *mask &= *mask - 1u;
    return index;
}

fn marchTet(tet: vec4u, samples: ptr<function, Samples>, level: f32) {
    var inside = 0u;
    for (var i = 0u; i < 4u; i++) {
        if ((*samples).density[tet[i]] < 0.0) { inside |= 1u << i; }
    }
    let count = countOneBits(inside);
    if (count == 0u || count == 4u) { return; }
    var minor = select(inside ^ 15u, inside, count <= 2u);
    var major = minor ^ 15u;
    let a = tet[takeCorner(&minor)];
    let b = tet[takeCorner(&major)];
    let c = tet[takeCorner(&major)];
    let pa = (*samples).position[a];
    let pb = (*samples).position[b];
    let pc = (*samples).position[c];
    let da = (*samples).density[a];
    let db = (*samples).density[b];
    let dc = (*samples).density[c];
    let ab = crossEdge(pa, pb, da, db);
    let ac = crossEdge(pa, pc, da, dc);
    let outward = (pb - pa) * select(-1.0, 1.0, da < 0.0);
    if (count == 2u) {
        let e = tet[takeCorner(&minor)];
        let pe = (*samples).position[e];
        let de = (*samples).density[e];
        let midpoint = crossEdge(pe, pc, de, dc);
        emitTriangle(ab, ac, midpoint, outward, level);
        emitTriangle(ab, midpoint, crossEdge(pe, pb, de, db), outward, level);
    } else {
        let e = tet[takeCorner(&major)];
        emitTriangle(ab, ac, crossEdge(pa, (*samples).position[e], da, (*samples).density[e]), outward, level);
    }
}

const regularTets = array<vec4u, 6>(
    vec4u(0, 1, 3, 7), vec4u(0, 1, 5, 7), vec4u(0, 2, 3, 7),
    vec4u(0, 2, 6, 7), vec4u(0, 4, 5, 7), vec4u(0, 4, 6, 7)
);

fn transitionTet(slot: u32, mask: u32) -> vec4u {
    let unused = vec4u(255, 0, 0, 0);
    // The coarse side shares the triangulation of its two fine neighbors.
    if (slot < 16u) {
        let side = slot / 4u;
        let part = slot & 3u;
        let f = sideCorners[side];
        let k = 8u + 2u * side;
        if ((mask & (1u << side)) == 0u) {
            if (part == 0u) { return vec4u(18, f.x, f.y, f.w); }
            if (part == 1u) { return vec4u(18, f.x, f.w, f.z); }
            return unused;
        }
        if (part == 0u) { return vec4u(18, f.x, k, k + 1u); }
        if (part == 1u) { return vec4u(18, f.x, k + 1u, f.z); }
        if (part == 2u) { return vec4u(18, k, f.y, f.w); }
        return vec4u(18, k, f.w, k + 1u);
    }
    let y = (slot - 16u) / 8u;
    let edge = ((slot - 16u) / 2u) & 3u;
    let a = topLoop[edge] + 2u * y;
    let b = topLoop[(edge + 1u) & 3u] + 2u * y;
    let side = topSides[edge];
    let second = (slot & 1u) != 0u;
    let mid = 8u + 2u * side + y;
    if ((mask & (1u << side)) == 0u) {
        return select(vec4u(18, 16u+y, a, b), unused, second);
    }
    return select(vec4u(18, 16u+y, a, mid), vec4u(18, 16u+y, mid, b), second);
}

@compute @workgroup_size(64)
fn extract(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= atomicLoad(&counts[0])) { return; }
    var cell = activeCells[id.x];
    let mask = cell.w >> 8u;
    cell.w &= 255u;
    var samples = cellSamples(cell, mask);
    let level = f32(cell.w);
    if (mask == 0u) {
        for (var i = 0u; i < 6u; i++) { marchTet(regularTets[i], &samples, level); }
    } else {
        for (var i = 0u; i < 32u; i++) {
            let tet = transitionTet(i, mask);
            if (tet.x != 255u) { marchTet(tet, &samples, level); }
        }
    }
}

@compute @workgroup_size(1)
fn writeRenderArgs() {
    renderArgs[0] = min(atomicLoad(&counts[1]), scene.dimensions.z) * 3u;
    renderArgs[1] = 1u;
    renderArgs[2] = 0u;
    renderArgs[3] = 0u;
}

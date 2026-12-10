// Unity source: https://github.com/66six11/TA-Unity/blob/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/LargeWorldMeshCloudLab/LargeWorldCloudSurface.shader
struct Camera {
    right: vec4f, // w: view half-width or half-FOV tangent
    up: vec4f, // w: view half-height or half-FOV tangent
    forward: vec4f, // w: far plane
    eye: vec4f, // w: near plane
    flags: vec4u,
}

struct CloudVertex {
    position: vec3f,
    level: f32,
    normal: vec3f,
}

struct Surface {
    @builtin(position) position: vec4f,
    @location(0) normal: vec3f,
    @location(1) distance: f32,
    @location(2) @interpolate(flat) level: u32,
}

@group(0) @binding(0) var<uniform> camera: Camera;
@group(0) @binding(1) var<storage, read> vertices: array<CloudVertex>;

@vertex
fn cloudVertex(@builtin(vertex_index) id: u32) -> Surface {
    let vertex = vertices[id];
    let p = vertex.position - camera.eye.xyz;
    let z = dot(p, camera.forward.xyz);
    let xy = vec2f(dot(p, camera.right.xyz) / camera.right.w, dot(p, camera.up.xyz) / camera.up.w);
    let depth = (z - camera.eye.w) / (camera.forward.w - camera.eye.w);
    var clip = vec4f(xy, depth, 1.0);
    if (camera.flags.y != 0u) { clip = vec4f(xy, depth * camera.forward.w, z); }
    return Surface(clip, vertex.normal, z, u32(vertex.level));
}

const lodColors = array<vec3f, 5>(
    vec3f(1.0, 0.73, 0.35), vec3f(0.39, 0.83, 0.83), vec3f(0.49, 0.62, 1.0),
    vec3f(0.77, 0.54, 0.94), vec3f(0.98, 0.62, 0.72)
);

@fragment
fn cloudFragment(in: Surface) -> @location(0) vec4f {
    let sun = normalize(vec3f(-0.736, 0.438, -0.516));
    let n = normalize(in.normal);
    let diffuse = saturate(0.5 + 0.5 * dot(n, sun));
    let skyOcclusion = 1.0 - saturate(0.5 + 0.5 * n.y);
    let sunOcclusion = 1.0 - diffuse;
    let direct = diffuse * exp2(-(1.4 * sunOcclusion * sunOcclusion + 0.35 * skyOcclusion) * 0.57);
    let ambient = 0.56 * exp2(-2.0 * skyOcclusion * skyOcclusion * 0.38);
    let pixel = vec2u(floor(in.position.xy / 3.0));
    let shift = f32((pixel.x + pixel.y) & 1u) * 0.0355;
    let midtone = step(1.024, direct + ambient - 2.0 * shift);
    let sunlit = step(0.697, direct - shift);
    let light = mix(0.4 * midtone, 1.0, sunlit);
    var color = mix(vec3f(0.50, 0.62, 0.79), vec3f(0.98, 0.97, 0.91), light);
    let fade = saturate((in.distance - 4047.9) / (10000.0 - 4047.9));
    color = mix(color, vec3f(0.41, 0.60, 0.77), min(floor(fade * fade * 4.0), 3.0) * 0.25);
    if (camera.flags.x != 0u) { color = mix(color, lodColors[in.level], 0.66); }
    return vec4f(color, 1.0);
}

struct Sky {
    @builtin(position) position: vec4f,
    @location(0) height: f32,
}

@vertex
fn skyVertex(@builtin(vertex_index) id: u32) -> Sky {
    let uv = vec2f(f32((id << 1u) & 2u), f32(id & 2u));
    return Sky(vec4f(uv * 2.0 - 1.0, 1.0, 1.0), uv.y);
}

@fragment
fn skyFragment(in: Sky) -> @location(0) vec4f {
    return vec4f(mix(vec3f(0.60, 0.72, 0.81), vec3f(0.31, 0.50, 0.68), in.height), 1.0);
}

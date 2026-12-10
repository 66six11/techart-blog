#version 300 es
out vec2 vUv;

void main() {
    vec2 xy = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
    vUv = xy;
    gl_Position = vec4(xy * 2.0 - 1.0, 0.0, 1.0);
}

#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;

uniform float uAspect;
out vec3 vPosition;
out vec3 vNormal;
out vec3 vTriangle;

void main() {
    const vec3 right = vec3(0.707107, 0.0, -0.707107);
    const vec3 up = vec3(0.408248, 0.816497, 0.408248);
    const vec3 forward = vec3(0.577350, -0.577350, 0.577350);
    gl_Position = vec4(dot(position, right) / (19.0 * uAspect), dot(position, up) / 19.0,
        dot(position, forward) / 64.0, 1.0);
    vPosition = position;
    vNormal = normal;
    int corner = gl_VertexID % 3;
    vTriangle = vec3(corner == 0, corner == 1, corner == 2);
}

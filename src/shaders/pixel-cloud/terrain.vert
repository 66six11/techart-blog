#version 300 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec3 normal;
layout(location = 2) in vec3 color;

uniform mat3 uCameraBasis;
uniform vec3 uCameraPosition;
uniform vec2 uHalfExtent;

out vec3 vNormal;
out vec3 vColor;

void main() {
    vec3 view = transpose(uCameraBasis) * (position - uCameraPosition);
    gl_Position = vec4(view.xy / uHalfExtent, (view.z - 0.5) / 79999.5 * 2.0 - 1.0, 1.0);
    vNormal = normal;
    vColor = color;
}

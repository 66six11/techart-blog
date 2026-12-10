#version 300 es
precision highp float;

in vec3 vNormal;
in vec3 vColor;
uniform vec3 uSunDirection;
out vec4 outColor;

void main() {
    float exposure = clamp(0.36 + 0.65 * dot(normalize(vNormal), uSunDirection), 0.0, 1.0);
    vec3 shade = mix(vec3(0.50, 0.59, 0.72), vec3(1.0, 0.965, 0.86), floor(exposure * 3.99) / 3.0);
    outColor = vec4(vColor * shade, 1.0);
}

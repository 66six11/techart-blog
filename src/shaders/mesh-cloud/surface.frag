#version 300 es
precision highp float;
precision highp sampler3D;

in vec3 vPosition;
in vec3 vNormal;
in vec3 vTriangle;
uniform sampler3D uField;
uniform vec3 uGrid;
uniform vec3 uHalfExtent;
uniform bool uWireframe;
out vec4 outColor;

float opticalDepth(vec3 start, vec3 direction, int count) {
    float optical = 0.0;
    for (int i = 0; i < count; i++) {
        vec3 point = start + direction * (float(i) + 0.5) * 1.5;
        vec3 gridPoint = (point + uHalfExtent) / (2.0 * uHalfExtent) * (uGrid - 1.0);
        float value = texture(uField, (gridPoint + 0.5) / uGrid).r * 4.0 - 2.0;
        optical += clamp(-value, 0.0, 1.0);
    }
    return optical;
}

void main() {
    vec3 normal = normalize(vNormal);
    const vec3 sun = vec3(-0.736, 0.438, -0.516);
    vec3 start = vPosition - normal * 0.45;
    float direct = (0.5 + 0.5 * dot(normal, sun)) * exp2(-opticalDepth(start, sun, 5) * 0.57);
    float ambient = 0.56 * exp2(-opticalDepth(start, vec3(0.0, 1.0, 0.0), 3) * 0.38);
    vec2 pixel = floor(gl_FragCoord.xy * 0.5);
    float shift = 0.045 * mod(pixel.x + pixel.y, 2.0);
    direct -= shift;
    ambient -= shift;
    float band = direct > 0.55 ? 1.0 : (direct + ambient > 0.79 ? 0.4 : 0.0);
    vec3 color = mix(vec3(0.50, 0.62, 0.79), vec3(0.98, 0.97, 0.91), band);

    if (uWireframe) {
        vec3 width = fwidth(vTriangle);
        vec3 interior = smoothstep(width * 0.15, width * 0.95, vTriangle);
        float outline = 1.0 - min(interior.x, min(interior.y, interior.z));
        color = mix(color, vec3(0.12, 0.22, 0.39), 0.75 * outline);
    }
    outColor = vec4(color, 1.0);
}

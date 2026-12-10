#version 300 es
// Unity source: https://github.com/66six11/TA-Unity/blob/614e45a63cfced9f5882078a3d3d64b82d99513d/Assets/PixelCloudLandscape/CloudLandscape.shader
precision highp float;
precision highp sampler3D;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uTerrain;
uniform sampler2D uDepth;
uniform sampler2D uCoverage;
uniform sampler3D uRounded;
uniform sampler3D uErosion;
uniform mat3 uCameraBasis;
uniform vec3 uCameraPosition;
uniform vec3 uSunDirection;
uniform vec2 uHalfExtent;
uniform vec2 uWindOffset;
uniform float uPixelWidth;
uniform int uMode;

const float cloudBase = 940.0;
const float thickness = 908.0;
const float extent = 65000.0;
const float extinction = 0.033;
const vec3 horizon = vec3(0.77, 0.85, 0.89);
const vec3 luma = vec3(0.2126, 0.7152, 0.0722);
const vec3 gradientAxes[4] = vec3[4](vec3(1,1,1), vec3(1,-1,-1), vec3(-1,1,-1), vec3(-1,-1,1));

float saturate(float x) { return clamp(x, 0.0, 1.0); }

vec3 srgbToLinear(vec3 rgb) {
    return mix(rgb / 12.92, pow((rgb + 0.055) / 1.055, vec3(2.4)), greaterThan(rgb, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 rgb) {
    rgb = max(rgb, 0.0);
    return mix(rgb * 12.92, 1.055 * pow(rgb, vec3(1.0 / 2.4)) - 0.055, greaterThan(rgb, vec3(0.0031308)));
}

float coverage(vec2 xz) {
    vec2 p = (xz + uWindOffset) / 0.35;
    float region = textureLod(uCoverage, p * 0.000004, 1.0).r;
    float shape = textureLod(uCoverage, p * 0.000024, 1.0).a;
    return saturate((region * 0.38 + shape * 0.62 + 0.44 * 0.86 - 0.79) * 2.4);
}

float broadDensity(float body, float h) {
    float top = mix(0.22 + 0.77 * body, 0.63, 0.05);
    return body - 0.56 * smoothstep(0.36 * top, top, h)
        - 0.55 * (1.0 - smoothstep(0.02, 0.22, h))
        - 0.55 * smoothstep(top, top + 0.1, h);
}

float density(vec3 p, float h) {
    if (h <= 0.0 || h >= 1.0) return 0.0;
    float broad = broadDensity(coverage(p.xz), h);
    if (broad <= 0.0) return 0.0;

    p.xz += uWindOffset;
    float medium = smoothstep(1.5, 4.0, 115.0 / uPixelWidth);
    float fine = smoothstep(1.5, 4.0, 18.0 / uPixelWidth);
    // Fade out details that are smaller than the projected pixel.
    float lobe = 0.48;
    float grain = 0.48;
    if (medium > 0.0) lobe = mix(lobe, textureLod(uRounded, p * 0.00095, 0.0).r, medium);
    if (fine > 0.0) grain = mix(grain, textureLod(uErosion, p * 0.0055, 0.0).r, fine);
    return saturate(broad - 1.271 * saturate(1.0 - broad) * (0.61 * lobe * lobe + 0.36 * grain * grain));
}

float brightness(vec3 p, float h, float skyLuma, float sunLuma) {
    float radius = min(max(thickness * 0.046, uPixelWidth), thickness * 0.16);
    vec3 gradient = vec3(0.0);
    for (int i = 0; i < 4; ++i) {
        vec3 offset = radius * gradientAxes[i];
        gradient -= gradientAxes[i] * density(p + offset, h + offset.y / thickness);
    }
    vec3 n = gradient * inversesqrt(dot(gradient, gradient) + 0.0025);
    float diffuse = saturate((dot(n, uSunDirection) + 0.25) / 1.25);

    float sunDistance = min(extent, (1.0 - h) * thickness / uSunDirection.y);
    float lightTau = 0.0;
    // The scene uses two samples with squared spacing toward the sun.
    for (int i = 0; i < 2; ++i) {
        float a = float(i) * 0.5;
        float b = a + 0.5;
        vec3 offset = uSunDirection * (0.5 * (a*a + b*b) * sunDistance);
        lightTau += density(p + offset, h + offset.y / thickness) * (b*b - a*a);
    }
    float sunVisibility = exp(-lightTau * sunDistance * extinction);
    return (skyLuma * (0.5 + 0.5 * n.y) + sunLuma * diffuse * (0.28 + 0.72 * sunVisibility))
        / (skyLuma + sunLuma);
}

float bandCoordinate(float value) {
    if (value < 0.0011363636) return 0.2 * value / 0.0011363636;
    if (value < 0.1344697) return mix(0.2, 0.4, (value - 0.0011363636) / (0.1344697 - 0.0011363636));
    if (value < 0.2840909) return mix(0.4, 0.6, (value - 0.1344697) / (0.2840909 - 0.1344697));
    if (value < 0.46022728) return mix(0.6, 0.8, (value - 0.2840909) / (0.46022728 - 0.2840909));
    return mix(0.8, 1.0, (value - 0.46022728) / (1.0 - 0.46022728));
}

vec3 cloudColor(float t, vec3 sky, vec3 sun) {
    vec3 dark = 0.5 * vec3(srgbToLinear(vec3(0.2130588, 0.863528, 0.0)).rg, 1.2792046);
    vec3 light = 0.5 + 0.5 * vec3(
        srgbToLinear(vec3(0.99529606, 0.0, 0.30319306)).r,
        -0.14563477,
        srgbToLinear(vec3(0.99529606, 0.0, 0.30319306)).b
    );
    float s = 1.0 - t;
    vec3 response = 3.0 * s*s * t * dark + 3.0 * s * t*t * light + t*t*t;
    return sky * (0.4 + 0.6 * response) + sun * response;
}

float groundShade(vec3 ground) {
    float optical = 0.0;
    for (int i = 0; i < 5; ++i) {
        float h = (float(i) + 0.5) / 5.0;
        float t = (cloudBase + h * thickness - ground.y) / uSunDirection.y;
        if (t > 0.0) {
            optical += max(0.0, broadDensity(coverage(ground.xz + t * uSunDirection.xz), h) - 0.1);
        }
    }
    return 1.0 - exp(-1.7 * optical);
}

void main() {
    vec3 origin = uCameraPosition + uCameraBasis * vec3((vUv * 2.0 - 1.0) * uHalfExtent, 0.5);
    vec3 ray = uCameraBasis[2];
    float depth = texture(uDepth, vUv).r;
    bool hitsGround = depth < 1.0;
    float groundDistance = depth * 79999.5;
    vec3 background = mix(horizon, vec3(0.34, 0.60, 0.80), saturate(ray.y));
    if (hitsGround) {
        vec3 ground = origin + groundDistance * ray;
        vec3 terrain = texture(uTerrain, vUv).rgb * mix(vec3(1.0), vec3(0.5, 0.59, 0.72), groundShade(ground));
        background = mix(terrain, horizon, 0.58 * (1.0 - exp(-groundDistance * 0.000035)));
    }

    float a = (cloudBase - origin.y) / ray.y;
    float b = (cloudBase + thickness - origin.y) / ray.y;
    float start = max(0.0, min(a, b));
    float end = min(hitsGround ? min(groundDistance, extent) : extent, max(a, b));
    // A fixed fill approximates the Unity scene's sky probe.
    vec3 sky = vec3(0.37, 0.46, 0.60);
    vec3 sun = srgbToLinear(vec3(0.759434, 0.8121608, 1.0));
    float skyLuma = dot(sky, luma);
    float sunLuma = dot(sun, luma);
    float transmittance = 1.0;
    float viewTau = 0.0;
    float weightedLight = 0.0;
    if (end > start) {
        float stride = (end - start) / 24.0;
        for (int i = 0; i < 24; ++i) {
            vec3 p = origin + (start + (float(i) + 0.5) * stride) * ray;
            float h = (p.y - cloudBase) / thickness;
            float d = density(p, h);
            if (d <= 0.001) continue;

            float tau = d * stride * extinction;
            float stepTransmittance = exp(-tau);
            float weight = transmittance * (1.0 - stepTransmittance);
            if (uMode != 3 && weight > 0.0) weightedLight += weight * brightness(p, h, skyLuma, sunLuma);
            viewTau += tau;
            transmittance *= stepTransmittance;
        }
    }

    float opacity = 1.0 - transmittance;
    float light = saturate(weightedLight / max(opacity, 1e-8));
    if (uMode >= 2) {
        outColor = vec4(linearToSrgb(vec3(uMode == 2 ? light : opacity)), 1.0);
    } else if (viewTau > 0.0) {
        float t = uMode == 0 ? min(floor(bandCoordinate(light) * 5.0), 4.0) / 4.0 : light;
        float alpha = uMode == 0 ? (viewTau < 0.16 ? 0.721 : viewTau < 0.48 ? 0.884 : 1.0) : opacity;
        vec3 composite = mix(srgbToLinear(background), cloudColor(t, sky, sun), alpha);
        outColor = vec4(linearToSrgb(composite), 1.0);
    } else {
        outColor = vec4(background, 1.0);
    }
}

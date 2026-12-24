import * as THREE from 'three';

const SAFE_MATH_GLSL = /* glsl */ `
  float sq(float x) {
    return x * x;
  }

  vec4 safeHdr(vec3 c, float a) {
    vec3 cleanC = min(max(c, vec3(0.0)), vec3(32.0));
    float cleanA = min(max(a, 0.0), 1.0);
    return vec4(cleanC, cleanA);
  }
`;

const NOISE_3D_GLSL = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i + vec3(0.0, 0.0, 0.0)), hash3(i + vec3(1.0, 0.0, 0.0)), f.x),
          mix(hash3(i + vec3(0.0, 1.0, 0.0)), hash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0.0, 0.0, 1.0)), hash3(i + vec3(1.0, 0.0, 1.0)), f.x),
          mix(hash3(i + vec3(0.0, 1.0, 1.0)), hash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
      f.z
    );
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(0.17, -0.23, 0.31);
      a *= 0.5;
    }
    return v;
  }
`;

const NOISE_2D_GLSL = /* glsl */ `
  float hash2(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash2(i);
    float b = hash2(i + vec2(1.0, 0.0));
    float c = hash2(i + vec2(0.0, 1.0));
    float d = hash2(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm2(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = rot * p * 2.03 + vec2(1.7, -2.3);
      a *= 0.5;
    }
    return v;
  }
`;

const GALAXY_BRIGHTNESS_GLSL = /* glsl */ `
  uniform float uGalaxyBrightness[32];

  float getGalaxyBrightness(float idx) {
    if (idx < -0.5) return 1.0;
    int target = clamp(int(idx + 0.5), 0, 31);
    float b = 0.22;
    for (int i = 0; i < 32; i++) {
      if (i == target) {
        b = uGalaxyBrightness[i];
        break;
      }
    }
    return b;
  }
`;

const KEPLER_ORBIT_GLSL = /* glsl */ `
  vec3 keplerRotateAround(vec3 pos, vec3 center, vec3 axis, float t, float enableKepler) {
    if (enableKepler < 0.5) return pos;
    vec3 rel = pos - center;
    vec3 k = normalize(axis + vec3(1e-6));
    float r = length(rel - k * dot(rel, k));
    float omega = 0.012 / (1.0 + pow(max(0.0, r) / 42.0, 1.3));
    float ang = omega * t;
    float c = cos(ang);
    float s = sin(ang);
    vec3 rotated = rel * c + cross(k, rel) * s + k * dot(k, rel) * (1.0 - c);
    return center + rotated;
  }
`;

const BLACKBODY_GLSL = /* glsl */ `
  vec3 blackbodyLinear(float tempK) {
    float t = clamp(tempK, 1800.0, 30000.0) / 100.0;
    vec3 srgb;
    if (t <= 66.0) {
      srgb.r = 1.0;
      srgb.g = clamp((99.4708025861 * log(max(t, 1.0)) - 161.1195681661) / 255.0, 0.0, 1.0);
      if (t <= 19.0) {
        srgb.b = 0.0;
      } else {
        srgb.b = clamp((138.5177312231 * log(max(t - 10.0, 1.0)) - 305.0447927307) / 255.0, 0.0, 1.0);
      }
    } else {
      srgb.r = clamp(329.698727446 * pow(max(t - 60.0, 0.001), -0.1332047592) / 255.0, 0.0, 1.0);
      srgb.g = clamp(288.1221695283 * pow(max(t - 60.0, 0.001), -0.0755148492) / 255.0, 0.0, 1.0);
      srgb.b = 1.0;
    }
    return pow(max(srgb, vec3(0.0)), vec3(2.2));
  }
`;

/**
 * 360° All-Sky Deep Astrometric Starfield (Salpeter IMF + Planck blackbody + Moffat PSF).
 */
export function createSkyStarfieldMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uDim: { value: 1.0 },
      uHoloMode: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aTemp;
      attribute float aLum;
      attribute float aSize;
      attribute float aPhase;

      uniform float uTime;
      uniform float uPixelRatio;

      varying float vTemp;
      varying float vLum;
      varying float vScint;

      void main() {
        vTemp = aTemp;
        vLum = aLum;
        vScint = 0.93 + 0.07 * sin(uTime * 1.3 + aPhase);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize * uPixelRatio, 1.0, 14.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDim;
      uniform float uHoloMode;

      varying float vTemp;
      varying float vLum;
      varying float vScint;

      ${SAFE_MATH_GLSL}
      ${BLACKBODY_GLSL}

      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float d = length(p);
        if (d > 1.0) discard;

        float core = exp(-d * d * 42.0) * (0.6 + vLum * 4.2);
        float moffat = pow(1.0 + d * d * 16.0, -2.6) * (0.35 + vLum * 0.65);

        float spikes = 0.0;
        if (vLum > 0.82) {
          float w = (vLum - 0.82) / 0.18;
          spikes = (exp(-abs(p.x) * 36.0) * exp(-abs(p.y) * 3.2)
                  + exp(-abs(p.y) * 36.0) * exp(-abs(p.x) * 3.2)) * w * 1.25;
        }

        vec3 baseCol = blackbodyLinear(vTemp);
        vec3 col = mix(baseCol, vec3(1.0, 0.99, 0.97), clamp(core * 0.18, 0.0, 0.72));
        float fade = mix(1.0, 0.25, uHoloMode) * uDim * vScint;
        float alpha = clamp((core + moffat + spikes) * 0.55, 0.0, 1.0) * fade;
        gl_FragColor = safeHdr(col * (core + moffat + spikes) * fade, alpha);
      }
    `,
  });
}

/**
 * Volumetric galaxy Points shader with differential Keplerian orbital rotation,
 * Moffat PSF, Salpeter IMF HDR supergiants, and micro-diffraction spikes.
 */
export function createGalaxyPointsMaterial(): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uCamDist: { value: 260 },
      uDim: { value: 1.0 },
      uHoloMode: { value: 0.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;
      attribute float aAlpha;
      attribute float aLum;
      attribute float aKepler;
      attribute float aGalaxyIndex;
      attribute vec3 aGalaxyCenter;
      attribute vec3 aGalaxyNormal;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uCamDist;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vLum;
      varying float vGBright;

      ${GALAXY_BRIGHTNESS_GLSL}
      ${KEPLER_ORBIT_GLSL}

      void main() {
        float gBright = getGalaxyBrightness(aGalaxyIndex);
        float multivBoost = mix(1.0, 2.35, smoothstep(500.0, 1300.0, uCamDist));
        vColor = aColor * mix(0.75, 1.05, clamp(gBright, 0.0, 1.0));
        vLum = aLum;
        vGBright = gBright;
        float pulse = 0.92 + 0.08 * sin(uTime * 0.95 + aPhase);
        vAlpha = aAlpha * pulse * gBright * mix(1.0, 1.45, smoothstep(500.0, 1300.0, uCamDist));

        vec3 orbited = keplerRotateAround(position, aGalaxyCenter, aGalaxyNormal, uTime, aKepler);
        vec4 mvPosition = modelViewMatrix * vec4(orbited, 1.0);
        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = clamp(aSize * multivBoost * uPixelRatio * (285.0 / dist), mix(1.0, 1.6, smoothstep(500.0, 1200.0, uCamDist)), 38.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDim;
      uniform float uHoloMode;

      varying vec3 vColor;
      varying float vAlpha;
      varying float vLum;
      varying float vGBright;

      ${SAFE_MATH_GLSL}

      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float d = length(p);
        if (d > 1.0) discard;

        float core = exp(-d * d * 26.0);
        float moffat = pow(1.0 + d * d * 9.5, -2.2) * 0.55;
        float spikes = 0.0;
        if (vLum > 0.86) {
          spikes = (exp(-abs(p.x) * 28.0) * exp(-abs(p.y) * 3.4)
                  + exp(-abs(p.y) * 28.0) * exp(-abs(p.x) * 3.4)) * (vLum - 0.86) * 4.5;
        }

        float hdr = mix(0.85, 4.2, pow(max(0.0, vLum), 2.2)) * mix(0.35, 1.25, clamp(vGBright, 0.0, 1.2));
        vec3 col = mix(vColor, vec3(1.0, 0.98, 0.95), core * 0.55 * vLum) * hdr;
        float holoFade = mix(1.0, 0.22, uHoloMode);
        float alpha = clamp((core + moffat + spikes) * vAlpha * uDim * holoFade, 0.0, 1.0);

        gl_FragColor = safeHdr(col * alpha, alpha);
      }
    `,
  });
}

/**
 * Multi-scale soft fBm H II Star-Forming Nurseries (Hubble crimson-ruby & O-III teal).
 */
export function createHIINurseryMaterial(): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uCamDist: { value: 260 },
      uDim: { value: 1.0 },
      uHoloMode: { value: 0.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;
      attribute float aAlpha;
      attribute float aGalaxyIndex;
      attribute vec3 aGalaxyCenter;
      attribute vec3 aGalaxyNormal;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uCamDist;

      varying vec3 vColor;
      varying float vPhase;
      varying float vAlpha;

      ${GALAXY_BRIGHTNESS_GLSL}
      ${KEPLER_ORBIT_GLSL}

      void main() {
        float gBright = getGalaxyBrightness(aGalaxyIndex);
        float multivBoost = mix(1.0, 2.2, smoothstep(500.0, 1300.0, uCamDist));
        vColor = aColor;
        vPhase = aPhase;
        vAlpha = aAlpha * gBright * mix(1.0, 1.35, smoothstep(500.0, 1300.0, uCamDist));

        vec3 orbited = keplerRotateAround(position, aGalaxyCenter, aGalaxyNormal, uTime, 1.0);
        vec4 mvPosition = modelViewMatrix * vec4(orbited, 1.0);
        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = clamp(aSize * multivBoost * uPixelRatio * (310.0 / dist), 2.0, 110.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDim;
      uniform float uHoloMode;

      varying vec3 vColor;
      varying float vPhase;
      varying float vAlpha;

      ${SAFE_MATH_GLSL}
      ${NOISE_2D_GLSL}

      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv) * 2.0;
        if (d > 1.0) discard;

        vec2 q = vec2(
          fbm2(uv * 3.6 + vec2(vPhase, uTime * 0.012)),
          fbm2(uv * 3.6 + vec2(5.2, 1.3) - vPhase)
        );
        float n = fbm2(uv * 4.8 + 1.65 * q);
        float ridge = smoothstep(0.28, 0.82, n) * pow(max(0.0, 1.0 - d), 1.65);
        float obKnot = exp(-d * d * 38.0) * smoothstep(0.45, 0.85, n) * 2.4;
        float alpha = clamp((ridge * 0.92 + obKnot * 0.35) * vAlpha * uDim * mix(1.0, 0.22, uHoloMode), 0.0, 1.0);

        vec3 emission = mix(vColor, vec3(1.0, 0.62, 0.24), smoothstep(0.55, 0.88, n) * 0.42);
        vec3 col = emission * ridge * 1.35 + vec3(0.82, 0.95, 1.0) * obKnot;
        gl_FragColor = safeHdr(col * vAlpha * uDim * mix(1.0, 0.22, uHoloMode), alpha);
      }
    `,
  });
}

/**
 * Filamentous Dark Brown Interstellar Dust Rivers (NormalBlending, depthWrite: false):
 * Computes internal starlight subsurface scattering toward galactic core (0,0,0)
 * using Henyey-Greenstein forward scattering so star-facing inner margins glow warm
 * honey-amber / silver-blue while dense spines stay deep smoky dark brown-black.
 */
export function createDustRiverMaterial(): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uDim: { value: 1.0 },
      uHoloMode: { value: 0.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;
      attribute float aAlpha;
      attribute float aGalaxyIndex;
      attribute vec3 aGalaxyCenter;
      attribute vec3 aGalaxyNormal;
      attribute vec3 aTangent;

      uniform float uTime;
      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vPhase;
      varying float vAlpha;
      varying vec3 vWorldPos;
      varying vec3 vCorePos;
      varying float vGBright;
      varying vec2 vStretchDir;

      ${GALAXY_BRIGHTNESS_GLSL}
      ${KEPLER_ORBIT_GLSL}

      void main() {
        vGBright = getGalaxyBrightness(aGalaxyIndex);
        vColor = aColor;
        vPhase = aPhase;
        vAlpha = aAlpha * mix(0.45, 1.0, clamp(vGBright, 0.0, 1.0));
        vCorePos = aGalaxyCenter;

        vec3 orbited = keplerRotateAround(position, aGalaxyCenter, aGalaxyNormal, uTime, 1.0);
        vec3 rotTan = keplerRotateAround(aTangent, vec3(0.0), aGalaxyNormal, uTime, 1.0);
        vWorldPos = (modelMatrix * vec4(orbited, 1.0)).xyz;
        vec4 mvPosition = modelViewMatrix * vec4(orbited, 1.0);
        vec4 mvTan = modelViewMatrix * vec4(orbited + rotTan * 4.0, 1.0);
        vec2 rawDir = mvTan.xy - mvPosition.xy;
        vec2 normDir = length(rawDir) > 0.0001 ? normalize(rawDir) : vec2(1.0, 0.0);
        vStretchDir = vec2(normDir.x, -normDir.y);

        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (350.0 / dist), 3.0, 155.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDim;
      uniform float uHoloMode;

      varying vec3 vColor;
      varying float vPhase;
      varying float vAlpha;
      varying vec3 vWorldPos;
      varying vec3 vCorePos;
      varying float vGBright;
      varying vec2 vStretchDir;

      ${SAFE_MATH_GLSL}
      ${NOISE_2D_GLSL}

      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        vec2 perp = vec2(-vStretchDir.y, vStretchDir.x);
        vec2 anisoUv = vec2(dot(uv, vStretchDir) * 0.92, dot(uv, perp) * 2.65);
        float d = length(anisoUv) * 2.0;
        if (d > 1.0) discard;

        float n = fbm2(anisoUv * 4.2 + fbm2(anisoUv * 8.0 + vec2(vPhase * 2.1, -vPhase * 1.4)));
        float radial = pow(max(0.0, 1.0 - d), 1.4);
        float wispy = smoothstep(0.14, 0.84, n * 0.92 + radial * 0.42);
        float alpha = clamp(radial * wispy * vAlpha * 1.28 * mix(0.45, 1.0, uDim) * mix(1.0, 0.22, uHoloMode), 0.0, 0.88);

        vec3 relCore = vCorePos - vWorldPos;
        vec3 toCore = normalize(relCore + vec3(0.0001));
        vec3 viewDir = normalize(cameraPosition - vWorldPos + vec3(1e-5));
        float cosTheta = dot(-toCore, viewDir);
        float g = 0.55;
        float hg = (1.0 - g * g) / (4.0 * 3.14159 * pow(max(0.001, 1.0 + g * g - 2.0 * g * cosTheta), 1.5));
        float edgeScatter = (1.0 - radial) * wispy * clamp(hg * 2.0, 0.0, 0.72);

        float coreProx = exp(-length(relCore) / 90.0);
        vec3 scatterCol = mix(vec3(0.28, 0.48, 0.78), vec3(0.95, 0.52, 0.18), coreProx);
        vec3 col = vColor + scatterCol * edgeScatter * 0.65 * vGBright;

        gl_FragColor = safeHdr(col * uDim, alpha);
      }
    `,
  });
}

/**
 * Thin, Straight Relativistic Polar Plasma Jets (crossed axial ribbon quads):
 * Razor-thin core-to-sheath Gaussian beam + subtle plasma shock knots shooting ±240 units.
 */
export function createStraightPolarJetMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uBrightness: { value: 1.0 },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;

      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBrightness;
      uniform float uDim;

      varying vec2 vUv;

      ${NOISE_2D_GLSL}

      void main() {
        float distFromCore = abs(vUv.y - 0.5) * 2.0;
        float axialFade = smoothstep(0.015, 0.06, distFromCore) * pow(max(0.0, 1.0 - distFromCore), 1.65);

        float xOff = (vUv.x - 0.5) * 2.0;
        float coreBeam = exp(-xOff * xOff * 85.0);
        float sheathBeam = exp(-xOff * xOff * 11.0) * 0.42;

        float dirSign = vUv.y > 0.5 ? 1.0 : -1.0;
        float knots = 0.65 + 0.55 * fbm2(vec2(xOff * 2.0, distFromCore * 22.0 - uTime * 0.85 * dirSign));

        float intensity = (coreBeam + sheathBeam) * axialFade * knots * uBrightness;
        vec3 col = mix(vec3(0.34, 0.76, 1.0), vec3(0.94, 0.98, 1.0), coreBeam);

        float alpha = clamp(intensity * 0.95, 0.0, 1.0) * uDim;
        gl_FragColor = vec4(col * alpha * 2.2, alpha);
      }
    `,
  });
}

/**
 * Layer 4 Deep-Field Background Galaxies: tiny tilted glowing mini-spirals & ellipticals.
 */
export function createDeepFieldGalaxyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uPixelRatio: { value: 1 },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAngle;
      attribute float aTilt;
      attribute float aType;

      uniform float uPixelRatio;

      varying vec3 vColor;
      varying float vAngle;
      varying float vTilt;
      varying float vType;

      void main() {
        vColor = aColor;
        vAngle = aAngle;
        vTilt = aTilt;
        vType = aType;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (380.0 / dist), 2.0, 26.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDim;

      varying vec3 vColor;
      varying float vAngle;
      varying float vTilt;
      varying float vType;

      void main() {
        vec2 uv = (gl_PointCoord - 0.5) * 2.0;
        float c = cos(vAngle);
        float s = sin(vAngle);
        vec2 p = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
        p.y *= vTilt;

        float r = length(p);
        if (r > 1.0) discard;

        float core = exp(-r * r * 14.0);
        float disk = exp(-r * 3.8) * 0.55;
        float shape = core + disk;

        if (vType > 0.5) {
          float theta = atan(p.y, p.x + 1e-6);
          float spiral = 0.6 + 0.4 * cos(theta * 2.0 - r * 7.5);
          shape *= mix(1.0, spiral, smoothstep(0.12, 0.55, r));
        }

        float alpha = shape * 0.72 * uDim;
        vec3 col = mix(vColor, vec3(1.0, 0.96, 0.88), core * 0.65);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
}

/**
 * Organic 3D Curl-Warped Cosmic Web (22% visible in deep background, 100% at camDist 450..900).
 */
export function createCosmicWebPointsMaterial(): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uCamDist: { value: 360 },
      uDim: { value: 1.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aAlpha;
      attribute float aPhase;
      attribute float aGalaxyIndex;

      uniform float uTime;
      uniform float uPixelRatio;
      uniform float uCamDist;

      varying vec3 vColor;
      varying float vAlpha;

      ${GALAXY_BRIGHTNESS_GLSL}

      void main() {
        float webFade = mix(0.22, 1.0, smoothstep(520.0, 1100.0, uCamDist));
        float filBoost = 1.0;
        vec3 col = aColor;
        if (aGalaxyIndex >= -0.5) {
          float gb = getGalaxyBrightness(aGalaxyIndex);
          float isActive = step(0.55, gb);
          filBoost = mix(0.32, 1.15, isActive);
          col = mix(col, vec3(1.0, 0.82, 0.44), isActive * 0.55);
        }
        vColor = col;
        float pulse = 0.92 + 0.08 * sin(uTime * 0.7 + aPhase);
        vAlpha = aAlpha * webFade * pulse * filBoost;

        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = clamp(aSize * uPixelRatio * (680.0 / dist), 1.5, 115.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uDim;

      varying vec3 vColor;
      varying float vAlpha;

      void main() {
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float d = length(p);
        if (d > 1.0) discard;

        float core = exp(-d * d * 7.5);
        float haze = pow(max(0.0, 1.0 - d), 2.2) * 0.48;
        float alpha = (core + haze) * vAlpha * uDim;

        vec3 col = vColor * (0.85 + core * 0.65);
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
}

/**
 * LOD -1 Gravitational Lensing Light Arcs orbiting massive Superclusters.
 */
export function createSuperclusterLensingArcMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamDist: { value: 360 },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;

      uniform float uCamDist;

      varying vec2 vUv;
      varying float vSeed;
      varying float vFade;

      void main() {
        vUv = uv;
        vSeed = aSeed;
        vFade = mix(0.18, 1.0, smoothstep(450.0, 900.0, uCamDist));

        vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float s = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        mvCenter.xy += position.xy * s;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDim;

      varying vec2 vUv;
      varying float vSeed;
      varying float vFade;

      ${SAFE_MATH_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0 || r < 0.35) discard;

        float angle = atan(p.y, p.x + 1e-6) + vSeed * 6.2831;
        float arc1 = exp(-sq((r - 0.64) * 26.0)) * pow(max(0.0, cos(angle * 1.5)), 4.0);
        float arc2 = exp(-sq((r - 0.80) * 30.0)) * pow(max(0.0, sin(angle * 2.0 + 1.2)), 5.0);
        float arcs = (arc1 + arc2 * 0.85) * (0.88 + 0.12 * sin(uTime + vSeed * 5.0));

        vec3 col = mix(vec3(0.48, 0.32, 1.0), vec3(0.55, 0.88, 1.0), arc1);
        float alpha = arcs * 0.72 * vFade * uDim;
        gl_FragColor = safeHdr(col * alpha * 1.35, alpha);
      }
    `,
  });
}

/**
 * Pure astronomical active quasar nucleus (Ковчег) at (0,0,0) with razor-thin JWST 6+2 optics.
 */
export function createQuasarCoreMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += position.xy;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDim;

      varying vec2 vUv;

      ${SAFE_MATH_GLSL}

      float spikeAxis(vec2 p, float angle, float sharp, float len) {
        float c = cos(angle);
        float s = sin(angle);
        vec2 rp = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
        return exp(-abs(rp.y) * sharp) * exp(-abs(rp.x) * len);
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float core = exp(-r * r * 260.0) * 11.0;
        float airy = exp(-sq((r - 0.085) * 38.0)) * 0.85;
        float halo = pow(1.0 + r * r * 28.0, -1.65) * 1.45;

        float s6 = 0.0;
        for (int i = 0; i < 3; i++) {
          float a = float(i) * 1.04719755 + 0.52359877;
          s6 += spikeAxis(p, a, 250.0, 2.15);
        }
        float s2 = spikeAxis(p, 0.0, 290.0, 4.1) * 0.7;
        float spikes = (s6 + s2) * (1.0 - smoothstep(0.68, 0.99, r));

        float shimmer = 0.96 + 0.04 * sin(uTime * 2.0);
        vec3 spikeCol = mix(vec3(0.82, 0.94, 1.0), vec3(1.0, 0.78, 0.48), smoothstep(0.08, 0.72, r));
        vec3 col = vec3(1.0, 0.96, 0.86) * (core + halo * 0.85)
                 + vec3(1.0, 0.86, 0.62) * airy
                 + spikeCol * spikes * 2.6;
        col *= shimmer * uDim;

        float alpha = clamp(core * 0.4 + airy + halo * 0.7 + spikes, 0.0, 1.0) * uDim;
        gl_FragColor = safeHdr(col, alpha);
      }
    `,
  });
}

/**
 * Pinpoint JWST / Hubble Stars (InstancedMesh + PlaneGeometry):
 * Tiny blazing pinpoint core + tight Planck blackbody halo + razor-thin elongated diffraction needles.
 */
export function createStarBillboardMaterial(): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uDim: { value: 1.0 },
      uFilterActive: { value: 0.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      attribute float aBrightness;
      attribute float aStage;
      attribute float aSeed;
      attribute float aHover;
      attribute float aFade;
      attribute float aGalaxyIndex;
      attribute float aMatch;

      uniform float uTime;
      uniform float uFilterActive;

      varying vec2 vUv;
      varying float vBrightness;
      varying float vStage;
      varying float vSeed;
      varying float vHover;
      varying float vFade;
      varying float vMatch;

      ${GALAXY_BRIGHTNESS_GLSL}

      void main() {
        float rawBright = getGalaxyBrightness(aGalaxyIndex);
        float isMatched = step(0.5, aMatch);
        float gBright = mix(rawBright, max(rawBright, 0.62), uFilterActive * isMatched);
        vUv = uv;
        vBrightness = aBrightness * gBright;
        vStage = aStage;
        vSeed = aSeed;
        vHover = aHover;
        vFade = aFade * mix(0.35, 1.0, clamp(gBright, 0.0, 1.0));
        vMatch = aMatch;

        vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float instScale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        float pulse = 1.0 + 0.04 * sin(uTime * (1.6 + aStage * 0.6) + aSeed * 6.2831);
        float hoverScale = 1.0 + aHover * 0.34;
        float filterScale = mix(1.0, mix(0.86, 1.22, isMatched), uFilterActive);

        mvCenter.xy += position.xy * instScale * pulse * hoverScale * filterScale;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uDim;
      uniform float uFilterActive;

      varying vec2 vUv;
      varying float vBrightness;
      varying float vStage;
      varying float vSeed;
      varying float vHover;
      varying float vFade;
      varying float vMatch;

      ${SAFE_MATH_GLSL}
      ${BLACKBODY_GLSL}

      float spikeAxis(vec2 p, float angle, float sharp, float len) {
        float c = cos(angle);
        float s = sin(angle);
        vec2 rp = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
        float fringe = 0.86 + 0.14 * cos(abs(rp.x) * 46.0);
        return exp(-abs(rp.y) * sharp) * exp(-abs(rp.x) * len) * fringe;
      }

      void main() {
        if (vFade < 0.01) discard;

        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Needle-sharp HDR pinpoint core + first Airy ring + Moffat PSF halo
        float core = exp(-r * r * 420.0) * (5.5 + vBrightness * 6.5);
        float airyRing = exp(-sq((r - 0.072) * 52.0)) * (0.28 + vBrightness * 0.35);
        float innerHalo = pow(1.0 + r * r * 64.0, -1.55) * 0.95;
        float outerHalo = pow(max(0.0, 1.0 - r), 3.8) * 0.16;

        float wRadiant = 1.0 - smoothstep(0.0, 0.9, vStage);
        float wWarm = (1.0 - abs(vStage - 1.0)) * step(0.1, vStage) * step(vStage, 1.9);
        float wFading = smoothstep(1.1, 2.0, vStage);

        // Razor-thin elongated JWST 6+2 diffraction needles
        float jwst6 = 0.0;
        for (int i = 0; i < 3; i++) {
          float a = float(i) * 1.04719755 + 0.52359877;
          jwst6 += spikeAxis(p, a, 275.0, 2.05);
        }
        float jwst2 = spikeAxis(p, 0.0, 310.0, 4.1) * 0.65;
        float jwstSpikes = (jwst6 + jwst2) * wRadiant;

        // Crisp Hubble 4-point cross needles
        float hubble4 = (spikeAxis(p, 0.0, 250.0, 2.5) + spikeAxis(p, 1.570796, 250.0, 2.5)) * wWarm;

        // Minimal soft spikes for fading stars
        float fadingSpikes = (spikeAxis(p, 0.7854, 165.0, 4.8) + spikeAxis(p, -0.7854, 165.0, 4.8)) * 0.24 * wFading;

        float totalSpikes = (jwstSpikes + hubble4 + fadingSpikes) * (1.0 - smoothstep(0.68, 0.99, r));

        // Continuous Planck blackbody linear color per stellar stage
        float tempK = mix(mix(22500.0, 6200.0, clamp(vStage, 0.0, 1.0)), 2950.0, clamp(vStage - 1.0, 0.0, 1.0))
                    * (0.90 + 0.22 * vSeed);
        vec3 haloCol = blackbodyLinear(tempK);
        vec3 coreCol = mix(haloCol, vec3(1.0, 0.99, 0.97), 0.72);
        vec3 spikeSpectrum = mix(vec3(0.86, 0.96, 1.0), mix(haloCol, vec3(1.0, 0.68, 0.42), 0.45), smoothstep(0.06, 0.62, r));

        float shimmer = 0.95 + 0.05 * sin(uTime * 2.1 + vSeed * 19.0);
        float flicker = vStage > 1.5 ? (0.86 + 0.14 * sin(uTime * 2.5 + vSeed * 12.0)) : 1.0;
        float isMatched = step(0.5, vMatch);
        float matchEnergy = mix(1.0, mix(0.14, 1.35, isMatched), uFilterActive);
        float matchAlpha = mix(1.0, mix(0.14, 1.0, isMatched), uFilterActive);
        float energy = (0.60 + vBrightness * 1.15) * shimmer * flicker * matchEnergy;

        vec3 col = coreCol * core * (0.85 + vBrightness * 0.55) * matchEnergy
                 + haloCol * (airyRing + innerHalo + outerHalo) * energy
                 + spikeSpectrum * totalSpikes * (1.35 + vBrightness * 1.45) * matchEnergy;

        if (vHover > 0.01) {
          float hoverRing = exp(-sq((r - 0.36) * 24.0));
          col += vec3(0.34, 0.76, 1.0) * (hoverRing * 1.6 + innerHalo * 0.45) * vHover;
        }

        float alpha = clamp((core * 0.3 + airyRing + innerHalo + outerHalo + totalSpikes) * energy, 0.0, 1.0) * vFade * uDim * matchAlpha;
        gl_FragColor = safeHdr(col * vFade * uDim, alpha);
      }
    `,
  });
}

/**
 * Analytical General-Relativistic Schwarzschild Ray-Bent Black Hole Shader:
 * - Gravitational ray bending (1/r^3 geodesic deflection) producing continuous
 *   Gargantua warped upper & lower arches + Einstein photon ring + secondary inner ring
 * - Multi-octave rotated fBm curl/advection Keplerian turbulence (ZERO sin(r*k) vinyl stripes!)
 * - Asymmetric Relativistic Doppler Beaming (D^4): dazzling silver-blue-white left vs fiery amber-crimson right.
 */
export function createSchwarzschildBlackHoleMaterial(instanced = false): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uShadowRatio: { value: 0.25 },
      uDim: { value: 1.0 },
      uHoloMode: { value: 0.0 },
      uFilterActive: { value: 0.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      ${instanced ? 'attribute float aGalaxyIndex;\nattribute float aMatch;' : ''}
      uniform float uFilterActive;
      varying vec2 vUv;
      varying float vGBright;
      varying float vMatch;

      ${GALAXY_BRIGHTNESS_GLSL}

      void main() {
        vUv = uv;
        ${
          instanced
            ? `float rawBright = getGalaxyBrightness(aGalaxyIndex);
               float isMatched = step(0.5, aMatch);
               vGBright = mix(rawBright, max(rawBright, 0.62), uFilterActive * isMatched);
               vMatch = aMatch;
               vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
               float s = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])) * mix(1.0, mix(0.9, 1.22, isMatched), uFilterActive);
               mvCenter.xy += position.xy * s;`
            : `vGBright = 1.0;
               vMatch = 1.0;
               vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
               mvCenter.xy += position.xy;`
        }
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uShadowRatio;
      uniform float uDim;
      uniform float uHoloMode;
      uniform float uFilterActive;

      varying vec2 vUv;
      varying float vGBright;
      varying float vMatch;

      ${SAFE_MATH_GLSL}
      ${NOISE_2D_GLSL}

      // Rotated multi-octave advection fBm for turbulent fluid accretion plasma
      float plasmaTurbulence(vec2 p, float r, float time) {
        float ang = atan(p.y, p.x + 1e-6);
        float shear = ang + time * (2.6 / pow(max(0.5, r), 0.75)) + 3.2 / (r + 0.15);
        vec2 flow1 = vec2(cos(shear), sin(shear)) * r * 1.45;
        vec2 flow2 = vec2(-sin(shear * 1.3), cos(shear * 1.3)) * r * 2.2 + vec2(time * 0.4, -time * 0.3);
        float n1 = fbm2(flow1 + fbm2(flow2) * 1.15);
        float n2 = fbm2(flow2 * 1.6 - vec2(n1 * 1.4));
        return clamp(n1 * 0.62 + n2 * 0.52, 0.0, 1.0);
      }

      void main() {
        // Normalize coordinates in shadow-radius units (r = 1.0 is exact event horizon shadow)
        vec2 p = (vUv - 0.5) * 2.0 / max(0.05, uShadowRatio);
        float b = length(p);
        if (b < 0.98 || b > 3.95) discard;

        // Geodesic ray bending in Schwarzschild gravity (~1/b^3)
        float deflect = 1.15 / max(0.15, b * b * b);

        // Primary inclined equatorial accretion disk plane (tilted ~14 deg)
        vec2 diskP = vec2(p.x, p.y / (0.24 + 0.08 * deflect));
        float rDisk = length(diskP);
        float diskEnvelope = smoothstep(1.02, 1.24, rDisk) * pow(max(0.0, 1.0 - (rDisk - 1.02) / 2.85), 1.75);
        float diskMask = diskEnvelope * step(0.99, b);

        // Continuous Gargantua warped upper & lower gravitational arches behind the shadow
        float archR = b - deflect * 0.18;
        float upperLowerArch = exp(-sq((archR - 1.16) * 5.8)) * (0.18 + 0.82 * pow(abs(p.y) / max(0.001, b), 1.25));
        float secondaryArch = exp(-sq((b - 1.07) * 14.0)) * 0.72;

        // Razor-sharp Einstein photon ring + ultra-thin inner lensed photon sub-ring (HDR)
        float photonRing = exp(-sq((b - 1.015) * 32.0)) * 3.8
                         + exp(-sq((b - 1.006) * 65.0)) * 2.4;

        // Turbulent fluid Keplerian plasma (no concentric vinyl stripes!)
        float turbDisk = plasmaTurbulence(diskP, rDisk, uTime);
        float turbArch = plasmaTurbulence(vec2(p.x, p.y * 1.4), b, uTime * 0.85);

        float plasmaSignal = diskMask * (0.35 + 1.05 * turbDisk)
                           + (upperLowerArch + secondaryArch) * (0.42 + 0.85 * turbArch);

        // Asymmetric Relativistic Doppler Beaming (D^4 intensity + blackbody shift):
        // Left (p.x < 0, approaching): dazzling silver-blue-white HDR beam
        // Right (p.x > 0, receding): deep fiery amber-crimson
        float beta = clamp(-p.x / max(1.0, b), -1.0, 1.0) * 0.46;
        float doppler = pow(1.0 / max(0.32, 1.0 - beta), 3.3);
        float approach = smoothstep(1.3, -1.3, p.x);

        vec3 appHot = vec3(0.95, 0.98, 1.0);
        vec3 appCool = vec3(0.32, 0.68, 1.0);
        vec3 recHot = vec3(1.0, 0.28, 0.06);
        vec3 recCool = vec3(0.32, 0.025, 0.008);

        vec3 appCol = mix(appCool, appHot, clamp(turbDisk * 0.72 + photonRing * 0.18, 0.0, 1.0)) * 1.45;
        vec3 recCol = mix(recCool, recHot, clamp(turbDisk * 0.78 + photonRing * 0.1, 0.0, 1.0)) * 0.75;
        vec3 plasmaCol = mix(recCol, appCol, approach);

        // Subtle background starfield Einstein lensing ring at outer edge
        float outerLens = exp(-sq((b - 2.35) * 10.0)) * (0.25 + 0.75 * turbArch) * 0.24;
        vec3 lensCol = vec3(0.68, 0.86, 1.0) * outerLens;

        vec3 ringCol = mix(vec3(1.0, 0.68, 0.28), vec3(0.96, 0.99, 1.0), approach) * photonRing;
        float isMatched = step(0.5, vMatch);
        float matchEnergy = mix(1.0, mix(0.14, 1.35, isMatched), uFilterActive);
        float matchAlpha = mix(1.0, mix(0.14, 1.0, isMatched), uFilterActive);
        float gScale = mix(0.28, 1.0, clamp(vGBright, 0.0, 1.0));
        vec3 totalCol = (plasmaCol * plasmaSignal * doppler + ringCol + lensCol) * uIntensity * gScale * uDim * matchEnergy;

        // In Stark Holo Mode, overlay pulsing electric-cyan + amber holographic containment arcs
        if (uHoloMode > 0.01) {
          float holoArc1 = exp(-sq((b - 1.28) * 18.0)) * (0.55 + 0.45 * sin(atan(p.y, p.x + 1e-6) * 6.0 + uTime * 3.0));
          float holoArc2 = exp(-sq((b - 1.62) * 22.0)) * (0.5 + 0.5 * cos(atan(p.y, p.x + 1e-6) * 4.0 - uTime * 2.2));
          vec3 containment = vec3(0.22, 0.85, 1.0) * holoArc1 * 1.8 + vec3(1.0, 0.72, 0.30) * holoArc2 * 1.3;
          totalCol = mix(totalCol, totalCol * 0.45 + containment * gScale * uDim * matchEnergy, uHoloMode);
        }

        float alpha = clamp((plasmaSignal * doppler * 0.72 + photonRing * 0.55 + outerLens) * uIntensity * gScale * matchAlpha, 0.0, 1.0) * uDim;
        gl_FragColor = safeHdr(totalCol, alpha);
      }
    `,
  });
}

/**
 * Post-Bloom Velvet-Black Shadow Mask (NormalBlending, depthTest: false, depthWrite: false):
 * Rendered AFTER composer.render() so UnrealBloomPass never washes out the #000000 interior!
 */
export function createBlackHoleShadowMaskMaterial(instanced = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uDim: { value: 1.0 },
      uFilterActive: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      ${instanced ? 'attribute float aMatch;' : ''}
      uniform float uFilterActive;
      varying vec2 vUv;
      varying float vMatch;

      void main() {
        vUv = uv;
        ${
          instanced
            ? `float isMatched = step(0.5, aMatch);
               vMatch = aMatch;
               vec4 mvCenter = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
               float s = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2])) * mix(1.0, mix(0.9, 1.22, isMatched), uFilterActive);
               mvCenter.xy += position.xy * s;`
            : `vMatch = 1.0;
               vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
               mvCenter.xy += position.xy;`
        }
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uFilterActive;
      varying vec2 vUv;
      varying float vMatch;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        // Soft 2px antialiased inner rim, 100% pure #000000 inside r <= 0.94
        float matchScale = mix(1.0, mix(0.18, 1.0, step(0.5, vMatch)), uFilterActive);
        float alpha = smoothstep(1.0, 0.92, r) * matchScale;
        gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
      }
    `,
  });
}

/**
 * LOD 2 Close-Up High-Contrast Convective Boiling Photosphere:
 * Crisp dark magnetic intergranular lanes separating blazing convection cells.
 */
export function createPhotosphereMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uColorHot: { value: new THREE.Color(0xffffff) },
      uColorMid: { value: new THREE.Color(0x8ce0ff) },
      uColorDark: { value: new THREE.Color(0x0b2242) },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vObjPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vObjPos = normalize(position);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorHot;
      uniform vec3 uColorMid;
      uniform vec3 uColorDark;
      uniform float uDim;

      varying vec3 vObjPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      ${SAFE_MATH_GLSL}
      ${NOISE_3D_GLSL}

      vec3 hash33(vec3 p) {
        p = vec3(
          dot(p, vec3(127.1, 311.7, 74.7)),
          dot(p, vec3(269.5, 183.3, 246.1)),
          dot(p, vec3(113.5, 271.9, 124.6))
        );
        return fract(sin(p) * 43758.5453123);
      }

      float voronoi3(vec3 x) {
        vec3 n = floor(x);
        vec3 f = fract(x);
        float md = 8.0;
        for (int k = -1; k <= 1; k++) {
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec3 g = vec3(float(i), float(j), float(k));
              vec3 o = hash33(n + g);
              o = 0.5 + 0.5 * sin(uTime * 0.5 + 6.2831 * o);
              vec3 r = g + o - f;
              md = min(md, dot(r, r));
            }
          }
        }
        return sqrt(max(0.0, md));
      }

      void main() {
        float mu = clamp(dot(normalize(vViewNormal + vec3(1e-6)), normalize(vViewDir + vec3(1e-6))), 0.0, 1.0);
        // Wavelength-dependent Eddington limb darkening (center blazes hot, limb deepens)
        vec3 limbDark = pow(vec3(max(0.001, mu)), vec3(0.38, 0.54, 0.74));

        vec3 p = vObjPos * 5.6 + vec3(uTime * 0.08, -uTime * 0.05, uTime * 0.06);
        float cellDist = voronoi3(p);
        float fineCell = voronoi3(p * 2.45 + vec3(3.1));
        float turb = fbm3(p * 3.2);

        float granules = smoothstep(0.56, 0.10, cellDist) * 0.72 + smoothstep(0.52, 0.12, fineCell) * 0.28;
        float magField = fbm3(vObjPos * 2.4 + vec3(uTime * 0.015));
        float pore = smoothstep(0.74, 0.83, magField);
        float faculae = exp(-sq((magField - 0.71) * 18.0));

        float heat = clamp(granules * 0.78 + turb * 0.34 - pore * 0.48 - 0.06, 0.0, 1.0);

        vec3 col = mix(uColorDark, uColorMid, smoothstep(0.10, 0.52, heat));
        col = mix(col, uColorHot, smoothstep(0.50, 0.90, heat));
        col *= limbDark * (2.4 + heat * 0.65);
        col += uColorHot * faculae * 3.2 * max(0.2, mu);

        // Razor-thin chromospheric spicule rim right at the horizon
        float chromoRim = pow(max(0.0, 1.0 - mu), 5.5) * (0.75 + 0.55 * fbm3(vObjPos * 18.0 + vec3(uTime * 0.35)));
        col += mix(uColorMid, uColorHot, 0.4) * chromoRim * 2.6;

        gl_FragColor = safeHdr(col * uDim, 1.0);
      }
    `,
  });
}

/**
 * LOD 2 Magnetic Solar Prominences: vividly luminous flowing plasma arches.
 */
export function createProminenceMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x8ce0ff) },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;

      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uDim;

      varying vec2 vUv;

      void main() {
        float archFade = sin(vUv.x * 3.14159265);
        float flow = 0.55 + 0.45 * sin(vUv.x * 18.0 - uTime * 3.8);
        float crossFade = sin(vUv.y * 3.14159265);
        float alpha = archFade * crossFade * flow * 0.92 * uDim;

        vec3 col = mix(uColor, vec3(1.0, 0.98, 0.92), flow * 0.65);
        gl_FragColor = vec4(col * alpha * 2.8, alpha);
      }
    `,
  });
}

/**
 * LOD 2 Fibrous Pearlescent Stellar Corona (camera-facing radial polar-fBm billboard).
 */
export function createFibrousCoronaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x8ce0ff) },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;

      void main() {
        vUv = uv;
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        mvCenter.xy += position.xy;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uDim;

      varying vec2 vUv;

      ${SAFE_MATH_GLSL}
      ${NOISE_2D_GLSL}

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0 || r < 0.16) discard;

        float angle = atan(p.y, p.x + 1e-6);
        float rays = fbm2(vec2(angle * 4.5, r * 2.6 - uTime * 0.18));
        float fineFeathers = fbm2(vec2(angle * 11.0 + 1.4, r * 4.0 - uTime * 0.25));

        float radial = pow(max(0.0, 1.0 - (r - 0.16) / 0.84), 2.1);
        float feather = smoothstep(0.22, 0.88, rays * 0.65 + fineFeathers * 0.45);
        float alpha = radial * feather * 0.68 * uDim;

        vec3 col = mix(uColor, vec3(1.0, 0.98, 0.94), radial * 0.55);
        gl_FragColor = safeHdr(col * alpha * 1.65, alpha);
      }
    `,
  });
}

/**
 * LOD 2 Protoplanetary / Accretion Disk with Cassini-style planet-forming gaps.
 */
export function createProtoplanetaryDiskMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColorInner: { value: new THREE.Color(0xfff2d2) },
      uColorOuter: { value: new THREE.Color(0x57c1ff) },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vLocalPos;

      void main() {
        vLocalPos = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorInner;
      uniform vec3 uColorOuter;
      uniform float uDim;

      varying vec2 vLocalPos;

      ${SAFE_MATH_GLSL}

      void main() {
        float r = length(vLocalPos);
        if (r < 1.85 || r > 4.6) discard;

        float normR = (r - 1.85) / (4.6 - 1.85);
        float angle = atan(vLocalPos.y, vLocalPos.x + 1e-6);

        float gap1 = smoothstep(0.015, 0.055, abs(normR - 0.34));
        float gap2 = smoothstep(0.012, 0.045, abs(normR - 0.68));
        float swirl = 0.68 + 0.32 * sin(angle * 3.0 - uTime * (1.8 - normR * 0.9) + r * 2.5);
        float radial = smoothstep(0.0, 0.12, normR) * pow(max(0.0, 1.0 - normR), 1.35);

        float alpha = radial * gap1 * gap2 * swirl * 0.62 * uDim;
        vec3 col = mix(uColorInner, uColorOuter, normR);
        gl_FragColor = safeHdr(col * alpha * 1.45, alpha);
      }
    `,
  });
}

/**
 * LOD 2 Bow Shock: translucent curved crescent shockwave arc ahead of active stars.
 */
export function createBowShockMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x6bd4ff) },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;

      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uDim;

      varying vec2 vUv;

      ${SAFE_MATH_GLSL}

      void main() {
        float arc = sin(vUv.x * 3.14159265);
        float edge = exp(-sq((vUv.y - 0.5) * 4.5));
        float shimmer = 0.88 + 0.12 * sin(uTime * 1.9 + vUv.x * 6.0);
        float alpha = pow(max(0.0, arc), 1.5) * edge * 0.42 * shimmer * uDim;

        gl_FragColor = safeHdr(uColor * alpha * 1.55, alpha);
      }
    `,
  });
}

/**
 * LOD 2 Star Collimated Bipolar Jets: soft volumetric AdditiveBlending cone.
 */
export function createPolarJetMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(0x7cd8ff) },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vViewNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uDim;

      varying vec2 vUv;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      ${SAFE_MATH_GLSL}

      void main() {
        float lenFade = pow(max(0.0, sin(vUv.y * 3.14159265)), 1.35);
        float ndotv = abs(dot(normalize(vViewNormal + vec3(1e-6)), normalize(vViewDir + vec3(1e-6))));
        float radialFade = pow(max(0.0, ndotv), 1.85);
        float stream = 0.72 + 0.28 * sin(vUv.y * 18.0 - uTime * 4.5 + vUv.x * 6.2831);
        float alpha = lenFade * radialFade * stream * 0.42 * uDim;

        vec3 col = mix(uColor, vec3(1.0, 0.98, 0.94), radialFade * 0.35);
        gl_FragColor = safeHdr(col * alpha * 1.85, alpha);
      }
    `,
  });
}

/**
 * Tony Stark / J.A.R.V.I.S. 3D Holographic Sphere Shader (Iron Man 2 glowing cyan orbs):
 * Blinding electric cyan-white plasma center (#E6FBFF -> #38D9FF), luminous Fresnel
 * translucent glass boundary, animated latitude/longitude holographic scan rings & filaments.
 */
export function createStarkHoloSphereMaterial(): THREE.ShaderMaterial {
  const initialBrightness = new Array(32).fill(0.22);
  initialBrightness[0] = 1.08;
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uHoloMode: { value: 0.0 },
      uDim: { value: 1.0 },
      uFilterActive: { value: 0.0 },
      uGalaxyBrightness: { value: initialBrightness },
    },
    vertexShader: /* glsl */ `
      attribute float aGalaxyIndex;
      attribute float aSeed;
      attribute float aHover;
      attribute float aMatch;

      uniform float uFilterActive;

      varying vec3 vObjPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      varying float vGBright;
      varying float vSeed;
      varying float vHover;
      varying float vMatch;

      ${GALAXY_BRIGHTNESS_GLSL}

      void main() {
        vObjPos = normalize(position);
        float rawBright = getGalaxyBrightness(aGalaxyIndex);
        float isMatched = step(0.5, aMatch);
        vGBright = mix(rawBright, max(rawBright, 0.62), uFilterActive * isMatched);
        vSeed = aSeed;
        vHover = aHover;
        vMatch = aMatch;

        float filterScale = mix(1.0, mix(0.88, 1.22, isMatched), uFilterActive);
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position * filterScale, 1.0);
        vViewNormal = normalize(mat3(modelViewMatrix * instanceMatrix) * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uHoloMode;
      uniform float uDim;
      uniform float uFilterActive;

      varying vec3 vObjPos;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;
      varying float vGBright;
      varying float vSeed;
      varying float vHover;
      varying float vMatch;

      ${SAFE_MATH_GLSL}

      void main() {
        if (uHoloMode < 0.01) discard;

        float ndotv = clamp(dot(normalize(vViewNormal + vec3(1e-6)), normalize(vViewDir + vec3(1e-6))), 0.0, 1.0);
        float rim = 1.0 - ndotv;

        // Blinding electric cyan-white plasma center + Fresnel glass shell
        float core = pow(max(0.0, ndotv), 3.2) * 1.45;
        float fresnel = pow(max(0.0, rim), 2.3) * 1.35;

        // Animated latitude & longitude holographic scan rings
        float latScan = pow(max(0.0, 0.5 + 0.5 * sin(vObjPos.y * 22.0 + uTime * 3.2 + vSeed * 6.28)), 8.0);
        float lonAng = atan(vObjPos.z, vObjPos.x + 1e-6);
        float lonScan = pow(max(0.0, 0.5 + 0.5 * sin(lonAng * 8.0 - uTime * 2.1 + vSeed * 6.28)), 10.0);
        float equatorRing = exp(-sq(vObjPos.y * 10.0)) * 0.9;

        vec3 coreCol = vec3(0.90, 0.98, 1.0);   // #E6FBFF
        vec3 cyanCol = vec3(0.22, 0.85, 1.0);   // #38D9FF

        vec3 col = coreCol * core + cyanCol * (fresnel + (latScan + lonScan) * 0.55 + equatorRing);
        if (vHover > 0.01) {
          col += vec3(1.0, 0.88, 0.55) * fresnel * vHover * 0.9;
        }

        float isMatched = step(0.5, vMatch);
        float matchEnergy = mix(1.0, mix(0.14, 1.35, isMatched), uFilterActive);
        float matchAlpha = mix(1.0, mix(0.14, 1.0, isMatched), uFilterActive);
        float scale = mix(0.28, 1.0, clamp(vGBright, 0.0, 1.0)) * uHoloMode * uDim;
        float alpha = clamp((core + fresnel + latScan * 0.45 + equatorRing * 0.5) * scale * matchAlpha, 0.0, 1.0);

        gl_FragColor = safeHdr(col * scale * matchEnergy, alpha);
      }
    `,
  });
}

/**
 * Subtle Stark-lab spatial reflection dot floor below the active galaxy plane.
 */
export function createHoloFloorMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uHoloMode: { value: 0.0 },
      uDim: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      uniform float uPixelRatio;
      varying float vAlpha;

      void main() {
        vAlpha = aAlpha;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float dist = max(1.0, -mvPosition.z);
        gl_PointSize = clamp(2.4 * uPixelRatio * (260.0 / dist), 1.0, 8.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uHoloMode;
      uniform float uDim;
      varying float vAlpha;

      void main() {
        if (uHoloMode < 0.01) discard;
        vec2 p = (gl_PointCoord - 0.5) * 2.0;
        float d = length(p);
        if (d > 1.0) discard;

        float dotGlow = exp(-d * d * 5.0);
        float alpha = dotGlow * vAlpha * uHoloMode * uDim * 0.55;
        gl_FragColor = vec4(vec3(0.22, 0.85, 1.0) * alpha, alpha);
      }
    `,
  });
}

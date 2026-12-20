export const VERT_SRC = `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAG_SRC = `
precision mediump float;

uniform vec2 uResolution;
uniform float uTilePx;
uniform float uTime;
uniform vec2 uPointer;
uniform float uIsLight;
uniform sampler2D uAlbedo;
uniform sampler2D uNormal;

vec3 evalPointLight(vec2 p, vec2 lightPos, float zHeight, vec3 n, vec3 color, float falloff, float shininess) {
  vec2 delta = lightPos - p;
  float dist2 = dot(delta, delta);
  vec3 lDir = normalize(vec3(delta, zHeight));
  vec3 hDir = normalize(lDir + vec3(0.0, 0.0, 1.0));
  float diff = max(dot(n, lDir), 0.0);
  float spec = pow(max(dot(n, hDir), 0.0), shininess);
  float att = 1.0 / (1.0 + dist2 * falloff);
  return color * (diff * 0.62 + spec * 0.42) * att;
}

void main() {
  vec2 uv = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) / max(uTilePx, 1.0);
  vec2 fragNorm = vec2(gl_FragCoord.x / uResolution.x, 1.0 - gl_FragCoord.y / uResolution.y);
  float aspect = uResolution.x / max(uResolution.y, 1.0);
  vec2 p = vec2((fragNorm.x - 0.5) * aspect, fragNorm.y - 0.5);

  vec3 albedo = texture2D(uAlbedo, uv).rgb;
  vec3 raw = texture2D(uNormal, uv).rgb * 2.0 - 1.0;
  float relief = mix(0.72, 0.58, uIsLight);
  vec3 n = normalize(vec3(raw.x * relief, raw.y * relief, max(raw.z, 0.45)));

  vec2 l0 = vec2((uPointer.x - 0.5) * aspect, uPointer.y - 0.5);
  vec2 l1 = vec2((sin(uTime * 0.27) * 0.34 + 0.16) * aspect, cos(uTime * 0.19) * 0.26 - 0.08);
  vec2 l2 = vec2((cos(uTime * 0.23 + 1.4) * 0.32 - 0.18) * aspect, sin(uTime * 0.31 + 0.8) * 0.28 + 0.12);

  float shine = mix(18.0, 14.0, uIsLight);
  vec3 c0 = mix(vec3(0.56, 0.30, 1.0), vec3(0.55, 0.38, 0.98), uIsLight);
  vec3 c1 = mix(vec3(1.0, 0.40, 0.40), vec3(1.0, 0.62, 0.56), uIsLight);
  vec3 c2 = mix(vec3(0.38, 0.42, 1.0), vec3(0.52, 0.58, 1.0), uIsLight);

  vec3 lightSum =
    evalPointLight(p, l0, 0.28, n, c0, 3.8, shine) * mix(0.95, 0.20, uIsLight) +
    evalPointLight(p, l1, 0.34, n, c1, 3.4, shine) * mix(0.56, 0.14, uIsLight) +
    evalPointLight(p, l2, 0.38, n, c2, 3.2, shine) * mix(0.50, 0.12, uIsLight);

  vec3 baseDark = albedo * 0.92;
  vec3 darkOut = baseDark + baseDark * lightSum * 1.15 + lightSum * 0.14;

  vec3 baseLight = mix(albedo, vec3(0.933, 0.922, 0.929), 0.12);
  float rake = max(dot(n, normalize(vec3(l0 - p, 0.30))), 0.0);
  vec3 lightOut = baseLight * (0.95 + 0.06 * rake) + lightSum * 0.09;

  gl_FragColor = vec4(clamp(mix(darkOut, lightOut, uIsLight), 0.0, 1.0), 1.0);
}
`;

export interface MineralUniforms {
  resolution: WebGLUniformLocation | null;
  tilePx: WebGLUniformLocation | null;
  time: WebGLUniformLocation | null;
  pointer: WebGLUniformLocation | null;
  isLight: WebGLUniformLocation | null;
  albedo: WebGLUniformLocation | null;
  normal: WebGLUniformLocation | null;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createMineralProgram(
  gl: WebGLRenderingContext,
): { program: WebGLProgram; uniforms: MineralUniforms; buffer: WebGLBuffer } | null {
  const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vert || !frag) return null;

  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer();
  if (!buffer) {
    gl.deleteProgram(program);
    return null;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  return {
    program,
    buffer,
    uniforms: {
      resolution: gl.getUniformLocation(program, 'uResolution'),
      tilePx: gl.getUniformLocation(program, 'uTilePx'),
      time: gl.getUniformLocation(program, 'uTime'),
      pointer: gl.getUniformLocation(program, 'uPointer'),
      isLight: gl.getUniformLocation(program, 'uIsLight'),
      albedo: gl.getUniformLocation(program, 'uAlbedo'),
      normal: gl.getUniformLocation(program, 'uNormal'),
    },
  };
}

export function loadRepeatTexture(
  gl: WebGLRenderingContext,
  unit: number,
  url: string,
  fallbackRgb: [number, number, number],
  onReady: () => void,
): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([fallbackRgb[0], fallbackRgb[1], fallbackRgb[2], 255]),
  );

  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    onReady();
  };
  img.src = url;
  return tex;
}

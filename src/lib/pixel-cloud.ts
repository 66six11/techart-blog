import fullscreenVertex from '../shaders/pixel-cloud/fullscreen.vert?raw';
import cloudFragment from '../shaders/pixel-cloud/cloud.frag?raw';
import terrainVertex from '../shaders/pixel-cloud/terrain.vert?raw';
import terrainFragment from '../shaders/pixel-cloud/terrain.frag?raw';
import { compileProgram, requireResource } from './webgl';

export const baseHalfHeight = 3309;
const cameraPosition = [-2698.249, 12156.883, -10427.995];
const cameraBasis = rotationBasis(0.37432095, 0.19208537, -0.07956438, 0.9036906);
const sunBasis = rotationBasis(0.19371465, -0.4797268, 0.2761259, 0.8099947);
const sunDirection = sunBasis.slice(6).map((axis) => -axis);

function rotationBasis(x: number, y: number, z: number, w: number) {
  return new Float32Array([
    1 - 2 * (y*y + z*z), 2 * (x*y + w*z), 2 * (x*z - w*y),
    2 * (x*y - w*z), 1 - 2 * (x*x + z*z), 2 * (y*z + w*x),
    2 * (x*z + w*y), 2 * (y*z - w*x), 1 - 2 * (x*x + y*y),
  ]);
}

async function fetchAsset(name: string, signal: AbortSignal) {
  const response = await fetch(`/pixel-cloud/${name}`, { signal });
  if (!response.ok) throw new Error(`Could not load ${name} (${response.status})`);
  return response;
}

interface View {
  halfHeight: number;
  pixelHeight: number;
  mode: number;
  seconds: number;
}

export async function createCloudRenderer(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false });
  if (!gl) return null;

  const [mesh, round, erosion, coverageBlob] = await Promise.all([
    fetchAsset('river-valley.bin', signal).then((res) => res.arrayBuffer()),
    fetchAsset('bubbly.r8', signal).then((res) => res.arrayBuffer()),
    fetchAsset('swirley.r8', signal).then((res) => res.arrayBuffer()),
    fetchAsset('coverage.png', signal).then((res) => res.blob()),
  ]);
  const coverage = await createImageBitmap(coverageBlob, {
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });

  const destroy: (() => void)[] = [];
  const dispose = () => {
    for (const release of destroy.reverse()) release();
    destroy.length = 0;
  };

  try {
    signal.throwIfAborted();
    const terrain = compileProgram(gl, terrainVertex, terrainFragment);
    destroy.push(() => gl.deleteProgram(terrain));
    const composite = compileProgram(gl, fullscreenVertex, cloudFragment);
    destroy.push(() => gl.deleteProgram(composite));
    const vertexArray = requireResource(gl.createVertexArray());
    destroy.push(() => gl.deleteVertexArray(vertexArray));
    const vertexBuffer = requireResource(gl.createBuffer());
    destroy.push(() => gl.deleteBuffer(vertexBuffer));
    const indexBuffer = requireResource(gl.createBuffer());
    destroy.push(() => gl.deleteBuffer(indexBuffer));
    const target = requireResource(gl.createFramebuffer());
    destroy.push(() => gl.deleteFramebuffer(target));

    const header = new DataView(mesh);
    const vertexBytes = header.getUint32(0, true) * 28;
    const indexCount = header.getUint32(4, true);
    if (8 + vertexBytes + indexCount * 2 !== mesh.byteLength) throw new Error('Invalid terrain mesh');
    gl.bindVertexArray(vertexArray);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(mesh, 8, vertexBytes), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(mesh, 8 + vertexBytes), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
    gl.vertexAttribPointer(2, 3, gl.UNSIGNED_BYTE, true, 28, 24);
    for (const location of [0, 1, 2]) gl.enableVertexAttribArray(location);
    gl.bindVertexArray(null);

    const textures = [
      ['uTerrain', gl.TEXTURE_2D, gl.NEAREST],
      ['uDepth', gl.TEXTURE_2D, gl.NEAREST],
      ['uCoverage', gl.TEXTURE_2D, gl.LINEAR_MIPMAP_NEAREST],
      ['uRounded', gl.TEXTURE_3D, gl.LINEAR],
      ['uErosion', gl.TEXTURE_3D, gl.LINEAR],
    ] as const;
    gl.useProgram(composite);
    const [terrainColor, terrainDepth] = textures.map(([name, kind, filter], unit) => {
      const texture = requireResource(gl.createTexture());
      destroy.push(() => gl.deleteTexture(texture));
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(kind, texture);
      gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, unit < 2 ? gl.NEAREST : gl.LINEAR);
      gl.uniform1i(gl.getUniformLocation(composite, name), unit);
      if (name === 'uCoverage') {
        gl.texImage2D(kind, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, coverage);
        gl.generateMipmap(kind);
      }
      if (kind === gl.TEXTURE_3D) {
        const volume = name === 'uRounded' ? round : erosion;
        if (volume.byteLength !== 64 ** 3) throw new Error('Invalid cloud volume');
        gl.texImage3D(kind, 0, gl.R8, 64, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(volume));
      }
      return texture;
    });

    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, terrainColor, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, terrainDepth, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    for (const program of [terrain, composite]) {
      gl.useProgram(program);
      gl.uniform3fv(gl.getUniformLocation(program, 'uCameraPosition'), cameraPosition);
      gl.uniform3fv(gl.getUniformLocation(program, 'uSunDirection'), sunDirection);
      gl.uniformMatrix3fv(gl.getUniformLocation(program, 'uCameraBasis'), false, cameraBasis);
    }
    const terrainExtent = gl.getUniformLocation(terrain, 'uHalfExtent');
    const cloudExtent = gl.getUniformLocation(composite, 'uHalfExtent');
    const footprint = gl.getUniformLocation(composite, 'uPixelWidth');
    const wind = gl.getUniformLocation(composite, 'uWindOffset');
    const viewMode = gl.getUniformLocation(composite, 'uMode');
    let targetWidth = 0;
    let targetHeight = 0;

    return {
      draw({ halfHeight, pixelHeight, mode, seconds }: View) {
        const bounds = canvas.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return;
        const aspect = bounds.width / bounds.height;
        const height = Math.max(1, Math.min(pixelHeight, Math.round(bounds.height * devicePixelRatio)));
        const width = Math.max(1, Math.round(height * aspect));
        const halfWidth = halfHeight * aspect;

        gl.bindFramebuffer(gl.FRAMEBUFFER, target);
        if (targetWidth !== width || targetHeight !== height) {
          canvas.width = width;
          canvas.height = height;
          gl.activeTexture(gl.TEXTURE0);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.activeTexture(gl.TEXTURE1);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, width, height, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('Could not create the terrain render target');
          }
          targetWidth = width;
          targetHeight = height;
        }

        gl.viewport(0, 0, width, height);
        gl.enable(gl.DEPTH_TEST);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(terrain);
        gl.uniform2f(terrainExtent, halfWidth, halfHeight);
        gl.bindVertexArray(vertexArray);
        gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
        gl.bindVertexArray(null);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.disable(gl.DEPTH_TEST);
        gl.useProgram(composite);
        gl.uniform2f(cloudExtent, halfWidth, halfHeight);
        gl.uniform1f(footprint, 2 * halfHeight / height);
        gl.uniform2f(wind, 17.6 * seconds, 4 * seconds);
        gl.uniform1i(viewMode, mode);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  } finally {
    coverage.close();
  }
}

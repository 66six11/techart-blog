import vertex from '../shaders/mesh-cloud/surface.vert?raw';
import fragment from '../shaders/mesh-cloud/surface.frag?raw';
import { extractCloud, halfExtent, type MeshMethod } from './mesh-cloud-field';
import { compileProgram, requireResource } from './webgl';

export async function createMeshCloudRenderer(canvas: HTMLCanvasElement, signal: AbortSignal) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true });
  if (!gl) return null;

  const response = await fetch('/mesh-cloud/regular-cases.bin', { signal });
  if (!response.ok) throw new Error('Could not load Marching Cubes cases');
  const data = await response.arrayBuffer();
  if (data.byteLength !== 256 * 6 * 4) throw new Error('Invalid Marching Cubes cases');
  const cases = new Uint32Array(data);
  signal.throwIfAborted();

  const program = compileProgram(gl, vertex, fragment);
  const buffer = gl.createBuffer();
  const field = gl.createTexture();
  const dispose = () => {
    gl.deleteBuffer(buffer);
    gl.deleteTexture(field);
    gl.deleteProgram(program);
  };
  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, requireResource(buffer));
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, requireResource(field));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    gl.useProgram(program);
    gl.uniform1i(gl.getUniformLocation(program, 'uField'), 0);
    gl.uniform3f(gl.getUniformLocation(program, 'uHalfExtent'), ...halfExtent);
    const grid = gl.getUniformLocation(program, 'uGrid');
    const aspect = gl.getUniformLocation(program, 'uAspect');
    const wireframe = gl.getUniformLocation(program, 'uWireframe');
    gl.enable(gl.DEPTH_TEST);

    let vertexCount = 0;
    return {
      update(spacing: number, phase: number, method: MeshMethod) {
        const start = performance.now();
        const { vertices, texture, nx, ny, nz } = extractCloud(cases, spacing, phase, method);
        const cpuMs = performance.now() - start;
        vertexCount = vertices.length / 6;
        gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, nx, ny, nz, 0, gl.RED, gl.UNSIGNED_BYTE, texture);
        gl.uniform3f(grid, nx, ny, nz);
        return { triangles: vertexCount / 3, cpuMs };
      },
      draw(showWireframe: boolean) {
        if (!canvas.clientWidth || !canvas.clientHeight) return;
        const ratio = canvas.clientWidth / canvas.clientHeight;
        const width = Math.min(1280, Math.round(canvas.clientWidth * devicePixelRatio));
        const height = Math.max(1, Math.round(width / ratio));
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.uniform1f(aspect, ratio);
        gl.uniform1i(wireframe, Number(showWireframe));
        gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

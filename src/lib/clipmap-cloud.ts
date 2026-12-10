/// <reference types="@webgpu/types" />

import extractShader from '../shaders/clipmap-cloud/extract.wgsl?raw';
import surfaceShader from '../shaders/clipmap-cloud/surface.wgsl?raw';
import { cloudSampleIntervalMs } from './cloud-timing';

export const initialCloudHalfHeight = 760;
export const minimumCloudHalfHeight = 180;
const perspectiveFinestStep = 5.2;
const perspectiveTan = Math.tan(Math.PI / 6);
const levels = 5;
const orthographicCells = 64;
const perspectiveCells = 40;
const verticalCells = 18;
const cloudThickness = 128;
const triangleCapacity = 320_000;
const near = 1;
const far = 9000;
const distance = 3800;
const yaw = Math.PI / 4;
const pitch = Math.atan(1 / Math.sqrt(2));
const right = [Math.cos(yaw), 0, -Math.sin(yaw)] as const;
const up = [Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), Math.cos(yaw) * Math.sin(pitch)] as const;
const forward = [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)] as const;

export interface CloudView {
  x: number;
  z: number;
  halfHeight: number;
  phase: number;
  showLod: boolean;
  projection: 'orthographic' | 'perspective';
}

export interface CloudStats {
  active: number;
  triangles: number;
  transition: number;
  limited: boolean;
  finestStep: number;
  screenStep: number;
  isPerspective: boolean;
}

function dot(a: readonly number[], b: readonly number[]) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function makePlane(normal: readonly number[], eye: readonly number[], boundary: number, sign: number) {
  return [sign * normal[0], sign * normal[1], sign * normal[2], boundary - sign * dot(normal, eye)];
}

function perspectivePlane(axis: readonly number[], eye: readonly number[], tangent: number, sign: number, margin: number) {
  const normal = axis.map((component, i) => sign * component + tangent * forward[i]);
  return makePlane(normal.map((component) => component / Math.hypot(1, tangent)), eye, margin, 1);
}

function orthographicStep(halfWidth: number, halfHeight: number) {
  // Project all four parallel corner rays onto both cloud-slab faces. Use
  // the maximum relative slab padding at the closest zoom to preserve scale.
  const halfSlab = cloudThickness / 2 * (halfHeight / minimumCloudHalfHeight);
  const extent = Math.max(...[0, 2].map((axis) => {
    const raySlope = forward[axis] / forward[1];
    const upOnSlab = up[axis] - raySlope * up[1];
    return Math.abs(right[axis]) * halfWidth + Math.abs(upOnSlab) * halfHeight + Math.abs(raySlope) * halfSlab;
  }));
  // The snapped L0 center can lag by almost two cells on each axis.
  return extent / (orthographicCells / 2 - 3);
}

export async function createClipmapCloud(
  canvas: HTMLCanvasElement, signal: AbortSignal, onError: (message: string) => void,
) {
  const gpu = navigator.gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter();
  if (!adapter) return null;
  signal.throwIfAborted();
  const device = await adapter.requestDevice();
  let disposed = false;
  let depth: GPUTexture | undefined;
  const context = canvas.getContext('webgpu');
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    depth?.destroy();
    context?.unconfigure();
    device.destroy();
  };

  try {
    signal.throwIfAborted();
    if (!context) {
      dispose();
      return null;
    }
    const format = gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const extract = device.createShaderModule({ label: 'Cloud extraction', code: extractShader });
    const surface = device.createShaderModule({ label: 'Cloud and sky', code: surfaceShader });
    const entryPoints = ['resetCloud', 'classify', 'writeExtractionArgs', 'extract', 'writeRenderArgs'];
    const [compute, cloud, sky] = await Promise.all([
      Promise.all(entryPoints.map((entryPoint) =>
        device.createComputePipelineAsync({ label: entryPoint, layout: 'auto', compute: { module: extract, entryPoint } }),
      )),
      device.createRenderPipelineAsync({
        label: 'Indirect cloud rendering',
        layout: 'auto',
        vertex: { module: surface, entryPoint: 'cloudVertex' },
        fragment: { module: surface, entryPoint: 'cloudFragment', targets: [{ format }] },
        primitive: { topology: 'triangle-list' },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
      }),
      device.createRenderPipelineAsync({
        label: 'Cloud sea sky',
        layout: 'auto',
        vertex: { module: surface, entryPoint: 'skyVertex' },
        fragment: { module: surface, entryPoint: 'skyFragment', targets: [{ format }] },
        depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
      }),
    ]);
    signal.throwIfAborted();

    const buffer = (label: string, size: number, usage: GPUBufferUsageFlags) =>
      device.createBuffer({ label, size, usage });
    const sceneData = new ArrayBuffer(224);
    const scene = new Float32Array(sceneData);
    const integers = new Int32Array(sceneData);
    const cameraData = new ArrayBuffer(80);
    const camera = new Float32Array(cameraData);

    const sceneBuffer = buffer('Clipmap and field parameters', sceneData.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const cameraBuffer = buffer('Camera parameters', cameraData.byteLength, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
    const counts = buffer('Active, triangle, and transition counts', 12, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
    const cellCapacity = Math.max(orthographicCells ** 2, levels * perspectiveCells ** 2) * verticalCells;
    const cells = buffer('Compacted active cells', cellCapacity * 16, GPUBufferUsage.STORAGE);
    const vertices = buffer('Cloud triangle vertices', triangleCapacity * 3 * 32, GPUBufferUsage.STORAGE);
    const dispatchArgs = buffer('GPU extraction dispatch', 12, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT);
    const drawArgs = buffer('GPU cloud draw', 16, GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT);
    const diagnostics = buffer('Optional display counters', 12, GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ);
    const bindings = [sceneBuffer, counts, cells, vertices, dispatchArgs, drawArgs];
    const groups = [[1], [0, 1, 2], [1, 4], [0, 1, 2, 3], [0, 1, 5]].map((indices, i) =>
      device.createBindGroup({
        layout: compute[i].getBindGroupLayout(0),
        entries: indices.map((binding) => ({ binding, resource: { buffer: bindings[binding] } })),
      }),
    );
    const drawGroup = device.createBindGroup({
      layout: cloud.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: cameraBuffer } },
        { binding: 1, resource: { buffer: vertices } },
      ],
    });
    const onGpuError = (event: GPUUncapturedErrorEvent) => {
      event.preventDefault();
      if (!disposed) onError(event.error.message);
    };
    device.addEventListener('uncapturederror', onGpuError);
    void device.lost.then((info) => {
      if (!disposed) onError(info.message || 'WebGPU device lost');
    });

    let meshKey = '';
    let lastBuildSlot = -1;
    let lastStats: CloudStats | undefined;

    return {
      async draw(view: CloudView) {
        if (disposed) return { stats: lastStats, needsRefresh: false };
        const bounds = canvas.getBoundingClientRect();
        if (!bounds.width || !bounds.height) return { stats: lastStats, needsRefresh: false };
        const scale = Math.min(devicePixelRatio, 1440 / bounds.width);
        const width = Math.max(1, Math.round(bounds.width * scale));
        const height = Math.max(1, Math.round(bounds.height * scale));
        const aspect = width / height;
        const halfWidth = view.halfHeight * aspect;
        const isPerspective = view.projection === 'perspective';
        const eyeDistance = isPerspective ? view.halfHeight / perspectiveTan : distance;
        const eye = [view.x - eyeDistance * forward[0], -eyeDistance * forward[1], view.z - eyeDistance * forward[2]];
        const projectionX = isPerspective ? perspectiveTan * aspect : halfWidth;
        const projectionY = isPerspective ? perspectiveTan : view.halfHeight;
        const cellsAcross = isPerspective ? perspectiveCells : orthographicCells;
        const visibleLevels = isPerspective ? levels : 1;
        const finestStep = isPerspective ? perspectiveFinestStep : orthographicStep(halfWidth, view.halfHeight);
        const x = Math.floor((isPerspective ? eye[0] : view.x) / finestStep);
        const z = Math.floor((isPerspective ? eye[2] : view.z) / finestStep);
        const key = [view.projection, x, z, width, height, view.halfHeight, view.phase].join('/');
        const buildSlot = Math.floor(performance.now() / cloudSampleIntervalMs);
        // Coalesce movement while the GPU is busy, leaving enough culling margin for the moving view.
        const needsBuild = key !== meshKey && buildSlot !== lastBuildSlot;
        if (!needsBuild && key !== meshKey) return { stats: lastStats, needsRefresh: true };
        if (!depth || canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          depth?.destroy();
          depth = device.createTexture({ size: [width, height], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT });
        }
        camera.set([...right, projectionX, ...up, projectionY, ...forward, far, ...eye, near]);
        new Uint32Array(cameraData).set([Number(view.showLod), Number(isPerspective)], 16);
        device.queue.writeBuffer(cameraBuffer, 0, cameraData);

        const commands = device.createCommandEncoder();
        if (needsBuild) {
          meshKey = key;
          lastBuildSlot = buildSlot;
          for (let level = 0; level < levels; level++) {
            const stride = 2 ** level;
            const half = cellsAcross * stride / 2;
            const snap = (value: number) => Math.floor(value / (stride * 2)) * stride * 2 - half;
            integers.set([snap(x), snap(z), stride], level * 4);
            scene[level * 4 + 3] = cellsAcross * stride * finestStep;
          }

          // Cull 4 × 4 groups with padding so the existing mesh covers a short camera pan.
          const margin = (isPerspective ? 11 : 3) * finestStep;
          const planes = isPerspective
            ? [
                perspectivePlane(right, eye, projectionX, 1, margin), perspectivePlane(right, eye, projectionX, -1, margin),
                perspectivePlane(up, eye, projectionY, 1, margin), perspectivePlane(up, eye, projectionY, -1, margin),
              ]
            : [
                makePlane(right, eye, halfWidth + margin, 1), makePlane(right, eye, halfWidth + margin, -1),
                makePlane(up, eye, view.halfHeight + margin, 1), makePlane(up, eye, view.halfHeight + margin, -1),
              ];
          planes.push(makePlane(forward, eye, -near + margin, 1), makePlane(forward, eye, far + margin, -1));
          scene.set(planes.flat(), 20);
          integers.set([cellsAcross, verticalCells, triangleCapacity], 44);
          scene.set([finestStep, -cloudThickness / 2, cloudThickness / verticalCells, view.phase, x * finestStep, z * finestStep, 4, 1.6], 48);
          device.queue.writeBuffer(sceneBuffer, 0, sceneData);

          for (let i = 0; i < compute.length; i++) {
            const pass = commands.beginComputePass({ label: entryPoints[i] });
            pass.setPipeline(compute[i]);
            pass.setBindGroup(0, groups[i]);
            if (i === 1) pass.dispatchWorkgroups(cellsAcross / 4, cellsAcross / 4, visibleLevels * verticalCells);
            else if (i === 3) pass.dispatchWorkgroupsIndirect(dispatchArgs, 0);
            else pass.dispatchWorkgroups(1);
            pass.end();
          }
          commands.copyBufferToBuffer(counts, 0, diagnostics, 0, 12);
        }
        const pass = commands.beginRenderPass({
          colorAttachments: [{
            view: context.getCurrentTexture().createView(), clearValue: [0.4, 0.6, 0.8, 1], loadOp: 'clear', storeOp: 'store',
          }],
          depthStencilAttachment: { view: depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
        });
        pass.setPipeline(sky);
        pass.draw(3);
        pass.setPipeline(cloud);
        pass.setBindGroup(0, drawGroup);
        pass.drawIndirect(drawArgs, 0);
        pass.end();
        device.queue.submit([commands.finish()]);
        if (needsBuild) {
          await diagnostics.mapAsync(GPUMapMode.READ);
          const [active, emitted, transition] = new Uint32Array(diagnostics.getMappedRange());
          diagnostics.unmap();
          lastStats = {
            active, triangles: Math.min(emitted, triangleCapacity), transition, limited: emitted > triangleCapacity,
            finestStep, isPerspective,
            screenStep: finestStep * (bounds.height / (2 * view.halfHeight)) * Math.hypot(right[0], up[0]),
          };
        } else {
          await device.queue.onSubmittedWorkDone();
        }
        return { stats: lastStats, needsRefresh: false };
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Check } from 'lucide-react';
import type {
  Camera3DPreset,
  GraphNeighborhood,
  GraphNode,
  GraphTopology,
  LearnFirstLink,
  LearnFlowHighlight,
  ThemeMode,
  WeeklyCadenceSummary,
} from '../types/lamca';
import { formatDuration } from '../lib/masteryEngine';

interface KnowledgeGraph3DCanvasProps {
  topology: GraphTopology;
  cadence: WeeklyCadenceSummary;
  theme: ThemeMode;
  selectedNodeId: string | null;
  hoveredNodeId: string | null;
  spotlight: GraphNeighborhood | null;
  cameraPreset: { preset: Camera3DPreset; nonce: number };
  focusNodeRequest: { nodeId: string; nonce: number } | null;
  bottomClearancePx?: number;
  learnFirstLinks: LearnFirstLink[];
  learnFlow: LearnFlowHighlight | null;
  onSelectNode: (nodeId: string | null) => void;
  onHoverNode: (nodeId: string | null) => void;
}

export const ARROW_COLORS = {
  link: '#D97706',
  needs: '#B45309',
  buildsOn: '#1D4ED8',
  linkDark: '#FBBF24',
  needsDark: '#FCD34D',
  buildsOnDark: '#7DD3FC',
} as const;

interface ArrowVisualHandle {
  id: string;
  firstId: string;
  thenId: string;
  tubeMat: THREE.MeshBasicMaterial;
  headMat: THREE.MeshBasicMaterial;
}

interface NodeVisualHandle {
  node: GraphNode;
  group: THREE.Group;
  ringMat: THREE.MeshToonMaterial;
  coreMat: THREE.MeshToonMaterial;
  plinthMat: THREE.MeshToonMaterial;
  outlineMats: THREE.LineBasicMaterial[];
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  baseScale: number;
}

interface LinkVisualHandle {
  id: string;
  sourceId: string;
  targetId: string;
  isHubLink: boolean;
  mat: THREE.MeshToonMaterial;
}

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return true;
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = debugInfo
      ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '')
      : String(gl.getParameter(gl.RENDERER) ?? '');
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
  } catch {
    return true;
  }
}

/** 3-step cel-shading gradient map for tactile, hand-colored doodle 3D blocks. */
function createToonGradientTexture(): THREE.DataTexture {
  const data = new Uint8Array([
    155, 155, 155, 255,
    215, 215, 215, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** Builds a dashed circular ink orbit line for a horizontal stratum plane. */
function createDashedOrbit(radius: number, y: number, color: number, opacity: number): THREE.Line {
  const segs = 96;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, y, Math.sin(a) * radius));
  }
  const geo = new THREE.BufferGeometry().setFromPoints(pts);
  const mat = new THREE.LineDashedMaterial({
    color,
    dashSize: 0.45,
    gapSize: 0.28,
    transparent: true,
    opacity,
  });
  const line = new THREE.Line(geo, mat);
  line.computeLineDistances();
  return line;
}

function getScenePalette(theme: ThemeMode) {
  if (theme === 'sketchbook') {
    return {
      bg: 0x16181d,
      discSkill: 0x242936,
      discSubject: 0x1f232e,
      discResource: 0x1b1f29,
      orbitInk: 0xbcb5a6,
      spineInk: 0x6b7280,
      plinthFill: 0x262b36,
      inkOutline: 0xe5dec9,
      hubFill: 0x2b3242,
      hubAccent: 0x7dd3fc,
      completedFill: 0x6ee7b7,
      hemiSky: 0xdbeafe,
      hemiGround: 0x1e222a,
      keyColor: 0xfff8eb,
      rimColor: 0x7dd3fc,
    };
  }
  return {
    bg: 0xfbf8f1,
    discSkill: 0xf1e8d6,
    discSubject: 0xf4ede0,
    discResource: 0xede5d3,
    orbitInk: 0x4b5563,
    spineInk: 0x6b7280,
    plinthFill: 0xfffdf8,
    inkOutline: 0x232730,
    hubFill: 0xfffdf8,
    hubAccent: 0x1d4ed8,
    completedFill: 0x15803d,
    hemiSky: 0xfffdf8,
    hemiGround: 0xd9cfb8,
    keyColor: 0xfff7e6,
    rimColor: 0x93c5fd,
  };
}

function truncateLabel(text: string, maxLen: number): string {
  return text.length > maxLen ? `${text.slice(0, maxLen - 1)}…` : text;
}

type Strata3D = GraphTopology['strata3d'];

const ISO_DIRECTION = new THREE.Vector3(1.12, 1.06, 1.3).normalize();
const MAP_TARGET = new THREE.Vector3(0, 0.25, 0);

function framingPoints(strata: Strata3D): THREE.Vector3[] {
  const points: THREE.Vector3[] = [new THREE.Vector3(0, strata.hubY + 1.25, 0)];
  const rims = [
    { r: strata.skillRadius + 1.2, y: strata.skillY },
    { r: strata.subjectRadius + 1.3, y: strata.subjectY },
    { r: strata.resourceRadius + 1.4, y: strata.resourceY },
  ];
  for (const rim of rims) {
    for (let i = 0; i < 32; i += 1) {
      const a = (i / 32) * Math.PI * 2;
      points.push(new THREE.Vector3(rim.r * Math.cos(a), rim.y + 0.75, rim.r * Math.sin(a)));
      points.push(new THREE.Vector3(rim.r * Math.cos(a), rim.y - 0.4, rim.r * Math.sin(a)));
    }
  }
  return points;
}

function fitPose(
  camera: THREE.PerspectiveCamera,
  direction: THREE.Vector3,
  strata: Strata3D
): { position: THREE.Vector3; target: THREE.Vector3 } {
  const TOP = 0.76;
  const BOTTOM = -0.88;
  const SIDE = 0.88;
  const probe = camera.clone();
  probe.far = 1e6;
  probe.updateProjectionMatrix();
  const points = framingPoints(strata);
  const v = new THREE.Vector3();
  const target = MAP_TARGET.clone();
  const place = (distance: number) => {
    probe.position.copy(target).addScaledVector(direction, distance);
    probe.lookAt(target);
    probe.updateMatrixWorld(true);
  };
  const fits = (distance: number) => {
    place(distance);
    for (const p of points) {
      v.copy(p).project(probe);
      if (v.z <= -1 || v.z >= 1 || Math.abs(v.x) > SIDE || v.y > TOP || v.y < BOTTOM) return false;
    }
    return true;
  };
  const closestFit = () => {
    let near = 2;
    let far = 20_000;
    for (let i = 0; i < 32; i += 1) {
      const mid = (near + far) / 2;
      if (fits(mid)) far = mid;
      else near = mid;
    }
    return far;
  };

  let distance = closestFit();
  for (let pass = 0; pass < 3; pass += 1) {
    place(distance);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      v.copy(p).project(probe);
      minX = Math.min(minX, v.x);
      maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y);
      maxY = Math.max(maxY, v.y);
    }
    const halfHeight = distance * Math.tan(THREE.MathUtils.degToRad(probe.fov) / 2);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(probe.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(probe.quaternion);
    target
      .addScaledVector(right, ((minX + maxX) / 2) * halfHeight * probe.aspect)
      .addScaledVector(up, ((minY + maxY) / 2 - (TOP + BOTTOM) / 2) * halfHeight);
    distance = closestFit();
  }
  return {
    position: target.clone().addScaledVector(direction, distance),
    target: target.clone(),
  };
}

function maxCameraDistance(strata: Strata3D): number {
  return Math.max(46, 3.6 * (strata.resourceRadius + 4));
}

export const KnowledgeGraph3DCanvas: React.FC<KnowledgeGraph3DCanvasProps> = ({
  topology,
  cadence,
  theme,
  selectedNodeId,
  hoveredNodeId,
  spotlight,
  cameraPreset,
  focusNodeRequest,
  bottomClearancePx = 0,
  learnFirstLinks,
  learnFlow,
  onSelectNode,
  onHoverNode,
}) => {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const labelElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const labelSizesRef = useRef<Map<string, { w: number; h: number }>>(new Map());
  const hubLabelRef = useRef<HTMLDivElement | null>(null);
  const tierLabelRefs = useRef<Record<'skill' | 'subject' | 'resource', HTMLDivElement | null>>({
    skill: null,
    subject: null,
    resource: null,
  });

  const [webglError, setWebglError] = useState<string | null>(null);
  const [webglEpoch, setWebglEpoch] = useState(0);

  const callbacksRef = useRef({ onSelectNode, onHoverNode });
  callbacksRef.current = { onSelectNode, onHoverNode };

  const topologyRef = useRef(topology);
  topologyRef.current = topology;

  const themeRef = useRef(theme);
  themeRef.current = theme;

  const visualStateRef = useRef({
    selectedNodeId,
    hoveredNodeId,
    spotlight,
    learnFlow,
  });
  visualStateRef.current = {
    selectedNodeId,
    hoveredNodeId,
    spotlight,
    learnFlow,
  };

  const sceneCtxRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    hemiLight: THREE.HemisphereLight;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
    toonGradient: THREE.DataTexture;
    dynamicGroup: THREE.Group;
    arrowGroup: THREE.Group;
    nodeHandles: Map<string, NodeVisualHandle>;
    linkHandles: LinkVisualHandle[];
    arrowHandles: ArrowVisualHandle[];
    hitMeshes: THREE.Mesh[];
    transition: {
      active: boolean;
      goalPos: THREE.Vector3;
      goalTarget: THREE.Vector3;
    };
    requestRender: () => void;
    applyMapScale: (strata: Strata3D) => void;
    applyVisualEmphasis: () => void;
    projectLabels: () => void;
    disposeDynamic: () => void;
    disposeArrows: () => void;
    isSoftwareGl: boolean;
  } | null>(null);

  // One-time WebGL & Three.js sketchbook setup
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: isSoftwareGl ? 'low-power' : 'high-performance',
      });
    } catch {
      setWebglError(
        "Lamca couldn't start 3D graphics on this device. You can still use Documents and Calendar from the top bar."
      );
      return;
    }

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(mountEl.clientWidth || 960, mountEl.clientHeight || 640);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.shadowMap.enabled = false;

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.setAttribute('data-testid', 'knowledge-graph-3d-canvas');
    mountEl.innerHTML = '';
    mountEl.appendChild(canvas);

    const pal = getScenePalette(themeRef.current);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(pal.bg);
    scene.fog = new THREE.FogExp2(pal.bg, 0.0085);

    const toonGradient = createToonGradientTexture();

    // Warm key + cool/paper hemisphere fill for crisp cel-shaded sketchbook blocks
    const hemiLight = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(pal.keyColor, 1.15);
    keyLight.position.set(14, 24, 16);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(pal.rimColor, 0.45);
    rimLight.position.set(-14, 10, -14);
    scene.add(rimLight);

    const width = mountEl.clientWidth || 960;
    const height = mountEl.clientHeight || 640;
    const camera = new THREE.PerspectiveCamera(42, width / Math.max(1, height), 0.1, 160);
    const initialPose = fitPose(camera, ISO_DIRECTION, topologyRef.current.strata3d);
    camera.position.copy(initialPose.position);

    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(initialPose.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.075;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.minDistance = 6.5;
    controls.maxDistance = 46;
    controls.maxPolarAngle = Math.PI * 0.492;
    controls.minPolarAngle = 0.08;

    const applyMapScale = (strata: Strata3D) => {
      const radius = Math.max(1, strata.resourceRadius);
      controls.maxDistance = maxCameraDistance(strata);
      camera.far = Math.max(160, controls.maxDistance + 2 * radius + 60);
      camera.updateProjectionMatrix();
      (scene.fog as THREE.FogExp2).density = Math.min(0.0085, 0.2 / radius);
    };
    applyMapScale(topologyRef.current.strata3d);
    controls.update();

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);
    const arrowGroup = new THREE.Group();
    scene.add(arrowGroup);

    const nodeHandles = new Map<string, NodeVisualHandle>();
    const linkHandles: LinkVisualHandle[] = [];
    const arrowHandles: ArrowVisualHandle[] = [];
    const hitMeshes: THREE.Mesh[] = [];
    const transition = {
      active: false,
      goalPos: initialPose.position.clone(),
      goalTarget: initialPose.target.clone(),
    };

    const projVec = new THREE.Vector3();
    const projectLabels = () => {
      const w = mountEl.clientWidth || 1;
      const h = mountEl.clientHeight || 1;
      const topo = topologyRef.current;
      const vs = visualStateRef.current;
      const hasFocus = Boolean(vs.spotlight);

      const sizes = labelSizesRef.current;
      for (const node of topo.nodes) {
        if (sizes.has(node.id)) continue;
        const el = labelElsRef.current.get(node.id);
        if (el) sizes.set(node.id, { w: el.offsetWidth || 120, h: el.offsetHeight || 42 });
      }
      const hubEl = hubLabelRef.current;
      const hubSize = hubEl ? { w: hubEl.offsetWidth, h: hubEl.offsetHeight } : null;
      const tierKeys = ['skill', 'subject', 'resource'] as const;
      const tierSizes = tierKeys.map((key) => {
        const el = tierLabelRefs.current[key];
        return el ? { w: el.offsetWidth, h: el.offsetHeight } : null;
      });

      const CELL_W = 96;
      const CELL_H = 36;
      const taken = new Map<number, Array<[number, number, number, number]>>();
      const cellKey = (cx: number, cy: number) => cx * 65_536 + cy;
      const cellsOf = (x0: number, y0: number, x1: number, y1: number, visit: (key: number) => boolean | void) => {
        for (let cx = Math.floor(x0 / CELL_W); cx <= Math.floor(x1 / CELL_W); cx += 1) {
          for (let cy = Math.floor(y0 / CELL_H); cy <= Math.floor(y1 / CELL_H); cy += 1) {
            if (visit(cellKey(cx + 1024, cy + 1024)) === true) return true;
          }
        }
        return false;
      };
      const reserve = (box: [number, number, number, number]) => {
        cellsOf(box[0], box[1], box[2], box[3], (key) => {
          const list = taken.get(key);
          if (list) list.push(box);
          else taken.set(key, [box]);
        });
      };
      const isTaken = (box: [number, number, number, number]) =>
        cellsOf(box[0], box[1], box[2], box[3], (key) =>
          (taken.get(key) ?? []).some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])
        );

      if (hubEl) {
        projVec.set(0, topo.strata3d.hubY + 0.92, 0).project(camera);
        if (projVec.z < 1 && projVec.z > -1) {
          const sx = (projVec.x * 0.5 + 0.5) * w;
          const sy = (-projVec.y * 0.5 + 0.5) * h;
          hubEl.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
          hubEl.style.opacity = '1';
          hubEl.style.pointerEvents = 'auto';
          if (hubSize) reserve([sx - hubSize.w / 2 - 4, sy - hubSize.h - 4, sx + hubSize.w / 2 + 4, sy + 4]);
        } else {
          hubEl.style.opacity = '0';
          hubEl.style.pointerEvents = 'none';
        }
      }

      const tierRadius = [
        topo.strata3d.skillRadius + 1.25,
        topo.strata3d.subjectRadius + 1.35,
        topo.strata3d.resourceRadius + 1.45,
      ];
      const tierY = [topo.strata3d.skillY, topo.strata3d.subjectY, topo.strata3d.resourceY];
      tierKeys.forEach((key, i) => {
        const el = tierLabelRefs.current[key];
        if (!el) return;
        if (key === 'subject' && topo.center.subjectCount === 0) {
          el.style.opacity = '0';
          return;
        }
        projVec.set(-tierRadius[i] * 0.86, tierY[i], tierRadius[i] * 0.52).project(camera);
        const size = tierSizes[i] ?? { w: 0, h: 0 };
        const sx = Math.max((projVec.x * 0.5 + 0.5) * w, size.w + 12);
        const sy = (-projVec.y * 0.5 + 0.5) * h;
        const box: [number, number, number, number] = [sx - size.w, sy - size.h / 2, sx, sy + size.h / 2];
        if (projVec.z < 1 && projVec.z > -1 && !isTaken(box)) {
          el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-100%, -50%)`;
          el.style.opacity = '0.94';
          reserve(box);
        } else {
          el.style.opacity = '0';
        }
      });

      const candidates: Array<{
        el: HTMLButtonElement;
        id: string;
        sx: number;
        sy: number;
        depth: number;
        opacity: number;
        zIndex: number;
        rank: number;
      }> = [];
      for (const node of topo.nodes) {
        const el = labelElsRef.current.get(node.id);
        if (!el) continue;
        const yOffset = node.tier === 'skill' ? 0.56 : node.tier === 'subject' ? 0.48 : 0.42;
        projVec.set(node.x3d, node.y3d + yOffset, node.z3d).project(camera);
        if (projVec.z >= 1 || projVec.z <= -1) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          continue;
        }
        const isSelected = vs.selectedNodeId === node.id;
        const isHovered = vs.hoveredNodeId === node.id;
        const inSpotlight = !hasFocus || Boolean(vs.spotlight?.nodeIds.has(node.id));

        const opacity = isSelected || isHovered ? 1 : inSpotlight ? 0.98 : 0.28;
        const zIndex = isSelected ? 30 : isHovered ? 25 : node.tier === 'skill' ? 14 : node.tier === 'subject' ? 12 : 10;
        const tierRank = node.tier === 'skill' ? 2 : node.tier === 'subject' ? 3 : 4;
        const rank =
          isSelected || isHovered ? 0 : hasFocus && inSpotlight ? 1 : opacity < 0.5 ? 10 + tierRank : tierRank;
        candidates.push({
          el,
          id: node.id,
          sx: (projVec.x * 0.5 + 0.5) * w,
          sy: (-projVec.y * 0.5 + 0.5) * h,
          depth: projVec.z,
          opacity,
          zIndex,
          rank,
        });
      }

      candidates.sort((a, b) => a.rank - b.rank || a.depth - b.depth);

      const NUDGE_SLOTS: ReadonlyArray<[number, number]> = [
        [0, 0],
        [0, -28],
        [0, 34],
        [-54, -14],
        [54, -14],
        [-54, 26],
        [54, 26],
        [0, -56],
        [0, 62],
      ];

      for (const c of candidates) {
        const size = sizes.get(c.id)!;
        const halfW = size.w * 0.44;
        const halfH = size.h * 0.44;
        const alwaysShow = c.rank <= 1;

        let chosenX = c.sx;
        let chosenY = c.sy;
        let chosenBox: [number, number, number, number] = [
          c.sx - halfW,
          c.sy - size.h / 2 - halfH,
          c.sx + halfW,
          c.sy - size.h / 2 + halfH,
        ];
        let placed = alwaysShow;

        if (!alwaysShow) {
          for (const [dx, dy] of NUDGE_SLOTS) {
            const tx = c.sx + dx;
            const ty = c.sy + dy;
            // Keep nudged tags inside the visible canvas frame
            if (tx - halfW < 8 || tx + halfW > w - 8 || ty - size.h < 8 || ty > h - 8) {
              continue;
            }
            const midY = ty - size.h / 2;
            const box: [number, number, number, number] = [
              tx - halfW,
              midY - halfH,
              tx + halfW,
              midY + halfH,
            ];
            if (!isTaken(box)) {
              chosenX = tx;
              chosenY = ty;
              chosenBox = box;
              placed = true;
              break;
            }
          }
        }

        if (!placed) {
          c.el.style.opacity = '0';
          c.el.style.pointerEvents = 'none';
          continue;
        }

        reserve(chosenBox);
        c.el.style.transform = `translate3d(${chosenX.toFixed(1)}px, ${chosenY.toFixed(
          1
        )}px, 0) translate(-50%, -100%)`;
        c.el.style.opacity = String(c.opacity);
        c.el.style.zIndex = String(c.zIndex);
        c.el.style.pointerEvents = c.opacity > 0.3 ? 'auto' : 'none';
      }
    };

    const applyVisualEmphasis = () => {
      const vs = visualStateRef.current;
      const hasFocus = Boolean(vs.spotlight);
      const isDark = themeRef.current === 'sketchbook';

      for (const [id, handle] of nodeHandles.entries()) {
        const isSelected = vs.selectedNodeId === id;
        const isHovered = vs.hoveredNodeId === id;
        const inSpotlight = !hasFocus || Boolean(vs.spotlight?.nodeIds.has(id));
        const emphasized = isSelected || isHovered || inSpotlight;

        const targetScale = isSelected ? 1.2 : isHovered ? 1.12 : 1.0;
        handle.group.scale.setScalar(handle.baseScale * targetScale);

        handle.ringMat.opacity = emphasized ? 1 : 0.25;
        handle.coreMat.opacity = emphasized ? 1 : 0.24;
        handle.plinthMat.opacity = emphasized ? 1 : 0.3;
        for (const om of handle.outlineMats) {
          om.opacity = emphasized ? (isSelected ? 1 : 0.9) : 0.18;
        }
        handle.haloMesh.visible = isSelected || isHovered;
        handle.haloMat.opacity = isSelected ? 0.92 : 0.55;
      }

      for (const link of linkHandles) {
        const active =
          !hasFocus ||
          Boolean(
            link.isHubLink
              ? vs.spotlight?.nodeIds.has(link.targetId)
              : vs.spotlight?.hierarchyLinkIds.has(link.id)
          );
        link.mat.opacity = active ? (hasFocus ? 0.95 : 0.72) : 0.12;
      }

      const flow = vs.learnFlow;
      for (const arrow of arrowHandles) {
        let color: string = isDark ? ARROW_COLORS.linkDark : ARROW_COLORS.link;
        let opacity = hasFocus ? 0.1 : 0.72;
        if (flow?.needsLinkIds.has(arrow.id)) {
          color = isDark ? ARROW_COLORS.needsDark : ARROW_COLORS.needs;
          opacity = 0.96;
        } else if (flow?.buildsOnLinkIds.has(arrow.id)) {
          color = isDark ? ARROW_COLORS.buildsOnDark : ARROW_COLORS.buildsOn;
          opacity = 0.96;
        }
        arrow.tubeMat.color.set(color);
        arrow.tubeMat.opacity = opacity;
        arrow.headMat.color.set(color);
        arrow.headMat.opacity = Math.min(1, opacity + 0.15);
      }
    };

    let rafId: number | null = null;
    let lastFrameMs = performance.now();
    let disposed = false;

    const afterDraw = (fn: () => void) => {
      if (!isSoftwareGl) {
        fn();
        return;
      }
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed || !sync) return;
          const status = gl.clientWaitSync(sync, 0, 0);
          if (status === gl.TIMEOUT_EXPIRED) {
            setTimeout(poll, 8);
          } else {
            gl.deleteSync(sync);
            fn();
          }
        };
        poll();
      } else {
        setTimeout(fn, 16);
      }
    };

    const drawFrame = () => {
      rafId = null;
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min((now - lastFrameMs) / 1000, 0.08);
      lastFrameMs = now;

      let needsNext = false;

      if (transition.active) {
        const lambda = isSoftwareGl ? 18 : 6.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, transition.goalPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, transition.goalPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, transition.goalPos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, transition.goalTarget.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, transition.goalTarget.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, transition.goalTarget.z, lambda, dt);

        if (
          camera.position.distanceTo(transition.goalPos) < 0.04 &&
          controls.target.distanceTo(transition.goalTarget) < 0.04
        ) {
          camera.position.copy(transition.goalPos);
          controls.target.copy(transition.goalTarget);
          transition.active = false;
        } else {
          needsNext = true;
        }
      }

      const dampingChanged = controls.update();
      if (dampingChanged && controls.enableDamping) {
        needsNext = true;
      }

      renderer.render(scene, camera);
      projectLabels();

      if (needsNext) {
        afterDraw(() => {
          if (!disposed) requestRender();
        });
      }
    };

    const requestRender = () => {
      if (disposed || rafId !== null) return;
      rafId = window.requestAnimationFrame(drawFrame);
    };

    const onControlsStart = () => {
      transition.active = false;
    };
    const onControlsChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlsStart);
    controls.addEventListener('change', onControlsChange);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheckMs = 0;

    const pickNodeId = (clientX: number, clientY: number): string | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length === 0) return null;
      const nodeId = hits[0].object.userData.nodeId;
      return typeof nodeId === 'string' ? nodeId : null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheckMs < 40) return;
      lastHoverCheckMs = now;
      if (e.buttons !== 0) return;
      const hitId = pickNodeId(e.clientX, e.clientY);
      canvas.style.cursor = hitId ? 'pointer' : 'grab';
      if (hitId !== visualStateRef.current.hoveredNodeId) {
        callbacksRef.current.onHoverNode(hitId);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 5) return;
      const hitId = pickNodeId(e.clientX, e.clientY);
      callbacksRef.current.onSelectNode(hitId);
    };

    const onPointerLeave = () => {
      canvas.style.cursor = 'grab';
      if (visualStateRef.current.hoveredNodeId !== null) {
        callbacksRef.current.onHoverNode(null);
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('The graphics driver interrupted the 3D map. It usually recovers in a moment.');
    };
    const onContextRestored = () => {
      setWebglError(null);
      setWebglEpoch((v) => v + 1);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = mountEl.clientWidth;
      const h = mountEl.clientHeight;
      if (w === 0 || h === 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(mountEl);

    const disposeDynamic = () => {
      while (dynamicGroup.children.length > 0) {
        const child = dynamicGroup.children[0];
        dynamicGroup.remove(child);
        child.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          if (mesh.material) {
            if (Array.isArray(mesh.material)) {
              mesh.material.forEach((m) => m.dispose());
            } else {
              mesh.material.dispose();
            }
          }
        });
      }
      nodeHandles.clear();
      linkHandles.length = 0;
      hitMeshes.length = 0;
    };

    const disposeArrows = () => {
      while (arrowGroup.children.length > 0) {
        const child = arrowGroup.children[0] as THREE.Mesh;
        arrowGroup.remove(child);
        child.geometry?.dispose();
        (child.material as THREE.Material | undefined)?.dispose();
      }
      arrowHandles.length = 0;
    };

    sceneCtxRef.current = {
      renderer,
      scene,
      camera,
      controls,
      hemiLight,
      keyLight,
      rimLight,
      toonGradient,
      dynamicGroup,
      arrowGroup,
      nodeHandles,
      linkHandles,
      arrowHandles,
      hitMeshes,
      transition,
      requestRender,
      applyMapScale,
      applyVisualEmphasis,
      projectLabels,
      disposeDynamic,
      disposeArrows,
      isSoftwareGl,
    };

    return () => {
      disposed = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlsStart);
      controls.removeEventListener('change', onControlsChange);
      controls.dispose();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      disposeDynamic();
      disposeArrows();
      toonGradient.dispose();
      renderer.dispose();
      if (canvas.parentElement === mountEl) {
        mountEl.removeChild(canvas);
      }
      sceneCtxRef.current = null;
    };
  }, [webglEpoch]);

  // Rebuild cel-shaded 3D Sketchbook geometry whenever topology or theme changes
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;

    const pal = getScenePalette(theme);
    ctx.scene.background = new THREE.Color(pal.bg);
    if (ctx.scene.fog) {
      ctx.scene.fog.color.setHex(pal.bg);
    }
    ctx.hemiLight.color.setHex(pal.hemiSky);
    ctx.hemiLight.groundColor.setHex(pal.hemiGround);
    ctx.keyLight.color.setHex(pal.keyColor);
    ctx.rimLight.color.setHex(pal.rimColor);

    ctx.disposeDynamic();

    const { dynamicGroup, nodeHandles, linkHandles, hitMeshes, toonGradient } = ctx;
    const { hubY, skillY, subjectY, resourceY, skillRadius, subjectRadius, resourceRadius } =
      topology.strata3d;

    // 1. Matte Paper/Sketchbook Strata Planes + Hand-Sketched Dashed Ink Orbits
    const strataPlanes = [
      { y: skillY - 0.2, r: skillRadius + 1.05, fill: pal.discSkill, opacity: 0.42 },
      { y: subjectY - 0.17, r: subjectRadius + 1.15, fill: pal.discSubject, opacity: 0.34 },
      { y: resourceY - 0.15, r: resourceRadius + 1.25, fill: pal.discResource, opacity: 0.38 },
    ];

    for (const plane of strataPlanes) {
      const discGeo = new THREE.CircleGeometry(plane.r, 56);
      const discMat = new THREE.MeshBasicMaterial({
        color: plane.fill,
        transparent: true,
        opacity: plane.opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = plane.y;
      dynamicGroup.add(disc);

      // Dashed outer ink sketch circle + slight offset echo line for hand-drawn warmth
      dynamicGroup.add(createDashedOrbit(plane.r, plane.y + 0.02, pal.orbitInk, 0.58));
      dynamicGroup.add(createDashedOrbit(plane.r - 0.12, plane.y + 0.025, pal.orbitInk, 0.22));
    }

    // Central sketched vertical spine
    const spineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, resourceY - 0.15, 0),
      new THREE.Vector3(0, hubY, 0),
    ]);
    const spineMat = new THREE.LineDashedMaterial({
      color: pal.spineInk,
      dashSize: 0.32,
      gapSize: 0.22,
      transparent: true,
      opacity: 0.65,
    });
    const spine = new THREE.Line(spineGeo, spineMat);
    spine.computeLineDistances();
    dynamicGroup.add(spine);

    // 2. Hand-Sketched Apex Hub Totem
    const hubGroup = new THREE.Group();
    hubGroup.position.set(0, hubY, 0);

    const hubBaseGeo = new THREE.CylinderGeometry(0.74, 0.9, 0.44, 8);
    const hubBaseMat = new THREE.MeshToonMaterial({
      color: pal.hubFill,
      gradientMap: toonGradient,
    });
    const hubBase = new THREE.Mesh(hubBaseGeo, hubBaseMat);
    hubGroup.add(hubBase);

    const hubBaseLines = new THREE.LineSegments(
      new THREE.EdgesGeometry(hubBaseGeo, 20),
      new THREE.LineBasicMaterial({ color: pal.inkOutline })
    );
    hubGroup.add(hubBaseLines);

    const hubBandGeo = new THREE.TorusGeometry(0.84, 0.065, 8, 24);
    const hubBand = new THREE.Mesh(
      hubBandGeo,
      new THREE.MeshToonMaterial({ color: pal.hubAccent, gradientMap: toonGradient })
    );
    hubBand.rotation.x = Math.PI / 2;
    hubBand.position.y = 0.06;
    hubGroup.add(hubBand);

    const hubCapGeo = new THREE.OctahedronGeometry(0.36, 0);
    const hubCap = new THREE.Mesh(
      hubCapGeo,
      new THREE.MeshToonMaterial({ color: pal.hubAccent, gradientMap: toonGradient })
    );
    hubCap.position.y = 0.48;
    hubGroup.add(hubCap);

    const hubCapLines = new THREE.LineSegments(
      new THREE.EdgesGeometry(hubCapGeo, 15),
      new THREE.LineBasicMaterial({ color: pal.inkOutline })
    );
    hubCapLines.position.y = 0.48;
    hubGroup.add(hubCapLines);

    dynamicGroup.add(hubGroup);

    // 3. Sculpted Composite Doodle Blocks with Crisp Ink Outlines
    const nodeById = new Map(topology.nodes.map((n) => [n.id, n]));

    for (const node of topology.nodes) {
      const nodeColor = new THREE.Color(node.color);
      const group = new THREE.Group();
      group.position.set(node.x3d, node.y3d, node.z3d);

      const isSkill = node.tier === 'skill';
      const isSubject = node.tier === 'subject';
      const outlineMats: THREE.LineBasicMaterial[] = [];

      const topR = isSkill ? 0.62 : isSubject ? 0.48 : 0.4;
      const botR = isSkill ? 0.72 : isSubject ? 0.54 : 0.44;
      const height = isSkill ? 0.36 : isSubject ? 0.27 : 0.22;

      // Primary sculpted silhouette varies cleanly by tier:
      // Skill = octagonal study block, Subject = hexagonal cushion, Resource = crisp rounded sketchbook tile
      const plinthGeo = isSkill
        ? new THREE.CylinderGeometry(topR, botR, height, 8)
        : isSubject
        ? new THREE.CylinderGeometry(topR, botR, height, 6)
        : new THREE.BoxGeometry(topR * 1.9, height, topR * 1.55);

      const plinthMat = new THREE.MeshToonMaterial({
        color: pal.plinthFill,
        gradientMap: toonGradient,
        transparent: true,
        opacity: 1,
      });
      const plinth = new THREE.Mesh(plinthGeo, plinthMat);
      group.add(plinth);

      const plinthOutlineMat = new THREE.LineBasicMaterial({
        color: pal.inkOutline,
        transparent: true,
        opacity: 0.9,
      });
      outlineMats.push(plinthOutlineMat);
      group.add(new THREE.LineSegments(new THREE.EdgesGeometry(plinthGeo, 18), plinthOutlineMat));

      // Colored-pencil ribbon / accent collar around the block
      const ringMat = new THREE.MeshToonMaterial({
        color: nodeColor,
        gradientMap: toonGradient,
        transparent: true,
        opacity: 1,
      });
      const collarGeo = isSkill
        ? new THREE.TorusGeometry(topR + 0.06, 0.07, 8, 24)
        : isSubject
        ? new THREE.TorusGeometry(topR + 0.05, 0.055, 8, 18)
        : new THREE.BoxGeometry(topR * 2.02, 0.075, topR * 1.66);
      const collar = new THREE.Mesh(collarGeo, ringMat);
      if (isSkill || isSubject) {
        collar.rotation.x = Math.PI / 2;
        collar.position.y = height * 0.14;
      } else {
        collar.position.y = -height * 0.15;
        const collarOutlineMat = new THREE.LineBasicMaterial({
          color: pal.inkOutline,
          transparent: true,
          opacity: 0.8,
        });
        outlineMats.push(collarOutlineMat);
        const collarOutline = new THREE.LineSegments(new THREE.EdgesGeometry(collarGeo, 18), collarOutlineMat);
        collarOutline.position.copy(collar.position);
        group.add(collarOutline);
      }
      group.add(collar);

      // Top colored-pencil marker cap (turns sage green when done)
      const capScale = node.status === 'completed' ? 0.68 : node.totalMinutes > 0 ? 0.54 : 0.36;
      const coreMat = new THREE.MeshToonMaterial({
        color: node.status === 'completed' ? pal.completedFill : nodeColor,
        gradientMap: toonGradient,
        transparent: true,
        opacity: 1,
      });
      const capGeo = new THREE.CylinderGeometry(topR * capScale, topR * (capScale + 0.08), 0.11, isSkill ? 8 : 12);
      const coreCap = new THREE.Mesh(capGeo, coreMat);
      coreCap.position.y = height * 0.5 + 0.05;
      group.add(coreCap);

      const capOutlineMat = new THREE.LineBasicMaterial({
        color: pal.inkOutline,
        transparent: true,
        opacity: 0.85,
      });
      outlineMats.push(capOutlineMat);
      const capOutline = new THREE.LineSegments(new THREE.EdgesGeometry(capGeo, 20), capOutlineMat);
      capOutline.position.copy(coreCap.position);
      group.add(capOutline);

      // Selection / Hover highlighter ring on the paper plane
      const haloMat = new THREE.MeshBasicMaterial({
        color: nodeColor,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const haloMesh = new THREE.Mesh(
        new THREE.RingGeometry(botR + 0.15, botR + 0.3, 28),
        haloMat
      );
      haloMesh.rotation.x = -Math.PI / 2;
      haloMesh.position.y = -height * 0.48;
      haloMesh.visible = false;
      group.add(haloMesh);

      // Generous invisible layer-1 hit proxy
      const hitProxy = new THREE.Mesh(
        new THREE.SphereGeometry(botR * 1.35, 10, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitProxy.layers.set(1);
      hitProxy.userData.nodeId = node.id;
      group.add(hitProxy);
      hitMeshes.push(hitProxy);

      dynamicGroup.add(group);
      nodeHandles.set(node.id, {
        node,
        group,
        ringMat,
        coreMat,
        plinthMat,
        outlineMats,
        haloMesh,
        haloMat,
        baseScale: 1,
      });
    }

    // 4. Matte Colored-Pencil Bezier Branches (Hub -> Skills -> Subjects -> Resources)
    const addBezierTube = (
      id: string,
      sourceId: string,
      targetId: string,
      p0: THREE.Vector3,
      p1: THREE.Vector3,
      hexColor: string,
      tubeRadius: number,
      isHubLink: boolean
    ) => {
      const midY = (p0.y + p1.y) / 2;
      const c1 = new THREE.Vector3(p0.x, midY, p0.z);
      const c2 = new THREE.Vector3(p1.x, midY, p1.z);
      const curve = new THREE.CubicBezierCurve3(p0, c1, c2, p1);
      const tubeGeo = new THREE.TubeGeometry(curve, 18, tubeRadius, 6, false);
      const mat = new THREE.MeshToonMaterial({
        color: new THREE.Color(hexColor),
        gradientMap: toonGradient,
        transparent: true,
        opacity: 0.72,
      });
      const tube = new THREE.Mesh(tubeGeo, mat);
      dynamicGroup.add(tube);
      linkHandles.push({ id, sourceId, targetId, isHubLink, mat });
    };

    for (const node of topology.nodes) {
      if (node.tier !== 'skill') continue;
      addBezierTube(
        `hub->${node.id}`,
        'hub',
        node.id,
        new THREE.Vector3(0, hubY - 0.18, 0),
        new THREE.Vector3(node.x3d, node.y3d + 0.18, node.z3d),
        node.color,
        0.048,
        true
      );
    }

    for (const link of topology.hierarchyLinks) {
      const src = nodeById.get(link.sourceId);
      const tgt = nodeById.get(link.targetId);
      if (!src || !tgt) continue;
      addBezierTube(
        link.id,
        link.sourceId,
        link.targetId,
        new THREE.Vector3(src.x3d, src.y3d - 0.12, src.z3d),
        new THREE.Vector3(tgt.x3d, tgt.y3d + 0.14, tgt.z3d),
        link.color,
        src.tier === 'skill' ? 0.038 : 0.03,
        false
      );
    }

    ctx.applyVisualEmphasis();
    ctx.requestRender();
  }, [topology, theme, webglEpoch]);

  // Learn-first curved pencil arrows
  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    ctx.disposeArrows();
    const nodeById = new Map(topology.nodes.map((n) => [n.id, n]));
    const isDark = theme === 'sketchbook';
    const baseArrowColor = isDark ? ARROW_COLORS.linkDark : ARROW_COLORS.link;

    const topOf = (node: GraphNode) =>
      new THREE.Vector3(
        node.x3d,
        node.y3d + (node.tier === 'skill' ? 0.34 : node.tier === 'subject' ? 0.26 : 0.22),
        node.z3d
      );
    const up = new THREE.Vector3(0, 1, 0);
    for (const link of learnFirstLinks) {
      const first = nodeById.get(link.firstId);
      const then = nodeById.get(link.thenId);
      if (!first || !then) continue;
      const start = topOf(first);
      const end = topOf(then);
      const control = start.clone().add(end).multiplyScalar(0.5);
      control.y = Math.max(start.y, end.y) + 1.15 + start.distanceTo(end) * 0.28;
      const curve = new THREE.QuadraticBezierCurve3(start, control, end);

      const tubeMat = new THREE.MeshBasicMaterial({
        color: baseArrowColor,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 36, 0.036, 6, false), tubeMat);

      const headMat = new THREE.MeshBasicMaterial({
        color: baseArrowColor,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      });
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.4, 12), headMat);
      head.position.copy(curve.getPointAt(0.58));
      head.quaternion.setFromUnitVectors(up, curve.getTangentAt(0.58).normalize());

      ctx.arrowGroup.add(tube, head);
      ctx.arrowHandles.push({
        id: link.id,
        firstId: link.firstId,
        thenId: link.thenId,
        tubeMat,
        headMat,
      });
    }
    ctx.applyVisualEmphasis();
    ctx.requestRender();
  }, [topology, learnFirstLinks, theme, webglEpoch]);

  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    ctx.applyVisualEmphasis();
    ctx.requestRender();
  }, [selectedNodeId, hoveredNodeId, spotlight, learnFlow, theme, webglEpoch]);

  useEffect(() => {
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    const strata = topologyRef.current.strata3d;
    ctx.applyMapScale(strata);
    let direction: THREE.Vector3;
    if (cameraPreset.preset === 'fit') {
      direction = ctx.camera.position.clone().sub(ctx.controls.target);
      if (direction.lengthSq() < 1e-6) direction.copy(ISO_DIRECTION);
      direction.normalize();
    } else {
      direction = ISO_DIRECTION.clone();
    }
    const pose = fitPose(ctx.camera, direction, strata);
    ctx.transition.goalPos.copy(pose.position);
    ctx.transition.goalTarget.copy(pose.target);
    ctx.transition.active = true;
    ctx.requestRender();
  }, [cameraPreset.preset, cameraPreset.nonce, topology.strata3d.resourceRadius]);

  const handledFocusNonceRef = useRef<number | null>(null);
  const bottomClearanceRef = useRef(bottomClearancePx);
  bottomClearanceRef.current = bottomClearancePx;
  useEffect(() => {
    if (!focusNodeRequest || handledFocusNonceRef.current === focusNodeRequest.nonce) return;
    const ctx = sceneCtxRef.current;
    if (!ctx) return;
    const targetNode = topology.nodes.find((n) => n.id === focusNodeRequest.nodeId);
    if (!targetNode) return;
    handledFocusNonceRef.current = focusNodeRequest.nonce;

    const radialDir = new THREE.Vector3(targetNode.x3d, 0, targetNode.z3d);
    if (radialDir.lengthSq() < 0.01) {
      radialDir.set(1, 0, 1);
    }
    radialDir.normalize();

    const dist = targetNode.tier === 'skill' ? 9.5 : targetNode.tier === 'subject' ? 9.0 : 8.5;
    const goalTarget = new THREE.Vector3(targetNode.x3d, targetNode.y3d, targetNode.z3d);
    const goalPos = new THREE.Vector3(
      targetNode.x3d + radialDir.x * dist + 1.8,
      targetNode.y3d + 5.2,
      targetNode.z3d + radialDir.z * dist + 1.8
    );
    const height = ctx.renderer.domElement.clientHeight;
    if (bottomClearanceRef.current > 0 && height > 0) {
      const worldPerPx =
        (2 * goalPos.distanceTo(goalTarget) * Math.tan(THREE.MathUtils.degToRad(ctx.camera.fov / 2))) / height;
      const forward = goalTarget.clone().sub(goalPos).normalize();
      const right = new THREE.Vector3().crossVectors(forward, ctx.camera.up).normalize();
      const screenUp = new THREE.Vector3().crossVectors(right, forward).normalize();
      const shift = screenUp.multiplyScalar((-bottomClearanceRef.current / 2) * worldPerPx);
      goalTarget.add(shift);
      goalPos.add(shift);
    }
    ctx.transition.goalTarget.copy(goalTarget);
    ctx.transition.goalPos.copy(goalPos);
    ctx.transition.active = true;
    ctx.requestRender();
  }, [focusNodeRequest, topology.nodes]);

  const orderedLabelNodes = useMemo(() => topology.nodes, [topology.nodes]);

  useEffect(() => {
    labelSizesRef.current.clear();
    sceneCtxRef.current?.requestRender();
  }, [topology.nodes, theme]);

  const isDark = theme === 'sketchbook';

  return (
    <div className="relative isolate w-full h-full overflow-hidden select-none">
      {/* Isolated WebGL canvas mount (kept mounted so webglcontextrestored can recover) */}
      <div ref={canvasMountRef} className="w-full h-full" />

      {webglError && (
        <div
          role="alert"
          data-testid="webgl-error-overlay"
          className="absolute inset-0 z-30 flex items-center justify-center p-6 notebook-paper"
        >
          <div className="max-w-md ink-card rounded-xl p-6 text-center space-y-3">
            <h3 className="font-display text-2xl text-[var(--ink-primary)]">3D Sketchbook Unavailable</h3>
            <p className="text-sm text-[var(--ink-secondary)]">{webglError}</p>
            <button
              type="button"
              onClick={() => {
                setWebglError(null);
                setWebglEpoch((v) => v + 1);
              }}
              className="ink-btn-primary h-8 px-4 text-xs font-bold rounded-md"
            >
              Retry 3D Map
            </button>
          </div>
        </div>
      )}

      {/* Projected Paper Tag Overlay (opaque paper cards, zero backdrop-blur over WebGL) */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-label="Topic names on the 3D map"
      >
        {/* Handwritten Tier Annotations on the left edge of each sketched ring */}
        <div
          ref={(el) => {
            tierLabelRefs.current.skill = el;
          }}
          className="absolute top-0 left-0 px-2.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-ink)] font-display text-[15px] tracking-wide text-[var(--accent-blue)] whitespace-nowrap"
          style={{ opacity: 0 }}
        >
          Skills
        </div>
        <div
          ref={(el) => {
            tierLabelRefs.current.subject = el;
          }}
          className="absolute top-0 left-0 px-2.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-display text-[15px] tracking-wide text-[var(--ink-secondary)] whitespace-nowrap"
          style={{ opacity: 0 }}
        >
          Subjects
        </div>
        <div
          ref={(el) => {
            tierLabelRefs.current.resource = el;
          }}
          className="absolute top-0 left-0 px-2.5 py-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-display text-[15px] tracking-wide text-[var(--ink-muted)] whitespace-nowrap"
          style={{ opacity: 0 }}
        >
          Resources
        </div>

        {/* Apex Hub Notebook Card */}
        <div
          ref={hubLabelRef}
          data-testid="3d-apex-hub-label"
          className="absolute top-0 left-0 px-3.5 py-2 rounded-lg ink-card text-center whitespace-nowrap"
          style={{ opacity: 0 }}
        >
          <div className="font-display text-[14px] leading-none text-[var(--accent-blue)]">
            Study Notebook
          </div>
          <div className="font-mono tabular-nums text-[16px] font-bold text-[var(--ink-primary)] mt-0.5">
            {formatDuration(topology.center.totalMinutes)}
          </div>
          <div className="text-[11px] text-[var(--ink-secondary)] font-mono tabular-nums">
            {formatDuration(cadence.thisWeekMinutes)} this wk · {topology.center.completedResources}/
            {topology.center.resourceCount} done
          </div>
        </div>

        {/* Learn-first arrow legend */}
        {learnFirstLinks.length > 0 && (
          <div
            data-testid="learn-first-legend"
            className="absolute top-3 right-3 px-3 py-2 rounded-lg ink-card text-xs text-[var(--ink-secondary)] space-y-1"
          >
            {learnFlow ? (
              <>
                <div className="flex items-center gap-2">
                  <span
                    className="w-5 h-1 rounded-full"
                    style={{ backgroundColor: isDark ? ARROW_COLORS.needsDark : ARROW_COLORS.needs }}
                    aria-hidden="true"
                  />
                  <span className="font-medium text-[var(--ink-primary)]">Learn first</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className="w-5 h-1 rounded-full"
                    style={{ backgroundColor: isDark ? ARROW_COLORS.buildsOnDark : ARROW_COLORS.buildsOn }}
                    aria-hidden="true"
                  />
                  <span className="font-medium text-[var(--ink-primary)]">Builds on it</span>
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <span
                  className="w-5 h-1 rounded-full"
                  style={{ backgroundColor: isDark ? ARROW_COLORS.linkDark : ARROW_COLORS.link }}
                  aria-hidden="true"
                />
                <span>Arrows point from what to learn first</span>
              </div>
            )}
          </div>
        )}

        {/* Prominent, Easy-to-See Clickable Paper-Tag Labels */}
        {orderedLabelNodes.map((node) => {
          const isSelected = selectedNodeId === node.id;
          const isHovered = hoveredNodeId === node.id;
          const maxLen = node.tier === 'skill' ? 24 : node.tier === 'subject' ? 22 : 24;
          const timeText = formatDuration(node.totalMinutes);

          return (
            <button
              key={node.id}
              ref={(el) => {
                if (el) labelElsRef.current.set(node.id, el);
                else labelElsRef.current.delete(node.id);
              }}
              type="button"
              data-testid={`3d-node-label-${node.id}`}
              onClick={(e) => {
                e.stopPropagation();
                onSelectNode(node.id);
              }}
              onMouseEnter={() => onHoverNode(node.id)}
              onMouseLeave={() => onHoverNode(null)}
              style={{
                opacity: 0,
                borderColor: isSelected || isHovered ? node.color : 'var(--border-ink)',
                boxShadow: isSelected
                  ? `3px 3px 0px ${node.color}`
                  : isHovered
                  ? '3px 3px 0px var(--border-ink)'
                  : 'var(--shadow-ink-soft)',
              }}
              className={`group absolute top-0 left-0 px-3 py-1.5 rounded-lg text-left whitespace-nowrap border-[1.5px] cursor-pointer transition-colors ${
                isSelected
                  ? 'bg-[var(--bg-surface-soft)] text-[var(--ink-primary)]'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-surface-soft)]'
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-sm border border-[var(--border-ink)] shrink-0"
                  style={{ backgroundColor: node.color }}
                  aria-hidden="true"
                />
                <span
                  className={`leading-tight group-hover:underline decoration-2 underline-offset-2 ${
                    node.tier === 'skill'
                      ? 'text-[14px] font-bold text-[var(--ink-primary)]'
                      : node.tier === 'subject'
                      ? 'text-[13.5px] font-semibold text-[var(--ink-primary)]'
                      : 'text-[13px] font-semibold text-[var(--ink-primary)]'
                  }`}
                >
                  {truncateLabel(node.label, maxLen)}
                </span>
                {node.tier === 'resource' && node.status === 'completed' && (
                  <Check className="w-3.5 h-3.5 text-[var(--accent-sage)] shrink-0 stroke-[2.5]" aria-label="Completed" />
                )}
              </div>
              <div className="pl-4.5 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[var(--ink-secondary)] mt-0.5">
                <span className="font-semibold text-[var(--ink-primary)]">{timeText}</span>
                {node.tier !== 'resource' && node.totalResources > 0 && (
                  <span>
                    · {node.completedResources}/{node.totalResources} done
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

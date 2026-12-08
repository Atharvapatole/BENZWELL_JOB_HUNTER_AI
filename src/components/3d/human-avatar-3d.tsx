"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
  AvatarQualityMode,
  CoachGender,
  LiveInterviewState,
} from "@/types/database";

export interface HumanAvatar3DProps {
  gender: CoachGender;
  liveState: LiveInterviewState;
  mouthOpenness: number;
  mouthWide?: number;
  userMicLevel?: number;
  quality?: AvatarQualityMode;
  modelUrl?: string | null;
  onWebglError?: () => void;
  className?: string;
}

/**
 * Sculpts a human-proportioned cranium, cheekbones, brow, and jaw geometry
 * by smoothly displacing a dense sphere mesh per female vs male anatomy.
 */
function createSculptedHumanHeadGeometry(isFemale: boolean): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.62, 56, 44);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i += 1) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Normalize rough ratios
    const nx = x / 0.62;
    const ny = y / 0.62;
    const nz = z / 0.62;

    // Elongate head vertically to human cranial ratio
    y *= 1.18;

    // Slightly flatten side temples
    if (Math.abs(nx) > 0.65 && ny > -0.1) {
      x *= 0.9;
    }

    // Cheekbone projection (forward & outward midface)
    const cheekMask = Math.exp(-Math.pow((ny + 0.05) / 0.3, 2)) * Math.max(0, nz);
    x *= 1 + cheekMask * (isFemale ? 0.06 : 0.04);
    z += cheekMask * 0.045;

    // Subtle eye socket indentation
    if (nz > 0.35 && ny > 0.02 && ny < 0.32 && Math.abs(nx) > 0.14 && Math.abs(nx) < 0.62) {
      const socketDist =
        Math.exp(-Math.pow((Math.abs(nx) - 0.34) / 0.18, 2)) *
        Math.exp(-Math.pow((ny - 0.17) / 0.13, 2));
      z -= socketDist * 0.065;
    }

    // Female oval chin taper vs Male firmer square jawline
    if (ny < -0.15) {
      const lowerFactor = Math.min(1, (-ny - 0.15) / 0.75);
      if (isFemale) {
        x *= 1 - lowerFactor * 0.32;
        z *= 1 - lowerFactor * 0.12;
        y -= Math.max(0, nz) * lowerFactor * 0.04;
      } else {
        x *= 1 - lowerFactor * 0.18;
        if (Math.abs(nx) > 0.4 && ny < -0.35 && ny > -0.68) {
          x *= 1.07; // defined male jaw corner
        }
        y -= Math.max(0, nz) * lowerFactor * 0.055;
      }
    }

    // Slight male brow ridge prominence
    if (!isFemale && nz > 0.55 && ny > 0.24 && ny < 0.42) {
      z += 0.032 * Math.exp(-Math.pow((ny - 0.32) / 0.08, 2));
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds an organic 3D lip arch curve for upper or lower human lip.
 */
function createHumanLipCurve(isUpper: boolean, isFemale: boolean): THREE.TubeGeometry {
  const w = isFemale ? 0.125 : 0.132;
  const points = isUpper
    ? [
        new THREE.Vector3(-w, -0.008, -0.025),
        new THREE.Vector3(-w * 0.55, 0.012, 0.008),
        new THREE.Vector3(-w * 0.22, 0.022, 0.024), // Cupid's bow left peak
        new THREE.Vector3(0, 0.013, 0.026), // Cupid's bow center dip
        new THREE.Vector3(w * 0.22, 0.022, 0.024), // Cupid's bow right peak
        new THREE.Vector3(w * 0.55, 0.012, 0.008),
        new THREE.Vector3(w, -0.008, -0.025),
      ]
    : [
        new THREE.Vector3(-w * 0.96, 0.004, -0.022),
        new THREE.Vector3(-w * 0.45, -0.016, 0.012),
        new THREE.Vector3(0, -0.022, 0.024),
        new THREE.Vector3(w * 0.45, -0.016, 0.012),
        new THREE.Vector3(w * 0.96, 0.004, -0.022),
      ];
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, 24, isFemale ? 0.0155 : 0.0135, 10, false);
}

/**
 * Genuine real-time Three.js 3D Human Male / Female Interviewer.
 * Supports optional replaceable GLTF/GLB human blendshape models via `modelUrl`,
 * with sculpted anatomical skin, natural human hair, suit/blazer wardrobe, blinking eyelids,
 * conversational head gestures, and real-time audio-driven jaw/lips/teeth lip-sync.
 */
export default function HumanAvatar3D({
  gender,
  liveState,
  mouthOpenness,
  mouthWide = 0.2,
  userMicLevel = 0,
  quality = "balanced",
  modelUrl = null,
  onWebglError,
  className = "",
}: HumanAvatar3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const liveRef = useRef({
    liveState,
    mouthOpenness,
    mouthWide,
    userMicLevel,
    quality,
  });

  useEffect(() => {
    liveRef.current = { liveState, mouthOpenness, mouthWide, userMicLevel, quality };
  }, [liveState, mouthOpenness, mouthWide, userMicLevel, quality]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: quality !== "performance",
        alpha: true,
        powerPreference: quality === "performance" ? "low-power" : "high-performance",
      });
    } catch {
      onWebglError?.();
      return;
    }

    const gl = renderer.getContext();
    if (!gl) {
      renderer.dispose();
      onWebglError?.();
      return;
    }

    const width = Math.max(200, container.clientWidth);
    const height = Math.max(170, container.clientHeight);
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, quality === "high" ? 2 : 1.35)
    );
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(31, width / height, 0.1, 40);
    camera.position.set(0, 0.18, 3.65);

    // Warm Natural Corporate Interview Studio Lighting
    const hemi = new THREE.HemisphereLight(0xfff7ed, 0x1e293b, 1.3);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1e6, 2.0);
    keyLight.position.set(1.9, 2.5, 3.4);
    scene.add(keyLight);

    const windowFill = new THREE.DirectionalLight(0xe0f2fe, 0.85);
    windowFill.position.set(-2.6, 1.2, 2.2);
    scene.add(windowFill);

    const rimLight = new THREE.DirectionalLight(0xf8fafc, 0.9);
    rimLight.position.set(0.2, 2.2, -2.8);
    scene.add(rimLight);

    const isFemale = gender === "female";

    // Subtle Warm Blurred Office Wall Background Accent
    const backWallMat = new THREE.MeshBasicMaterial({
      color: isFemale ? 0x162238 : 0x131d30,
    });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(14, 9), backWallMat);
    backWall.position.set(0, 0.2, -4.5);
    scene.add(backWall);

    // Soft Warm Studio Bokeh Window Accent
    const windowGlowMat = new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.05,
    });
    const windowPane = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 4.2), windowGlowMat);
    windowPane.position.set(-2.4, 0.6, -4.2);
    scene.add(windowPane);

    // Human Root Rig
    const personRoot = new THREE.Group();
    scene.add(personRoot);

    // Realistic Warm Human Skin, Hair, Lip, Teeth, & Suit Materials
    const skinMat = new THREE.MeshPhysicalMaterial({
      color: isFemale ? 0xe5b293 : 0xdca17e,
      roughness: 0.56,
      metalness: 0.0,
      sheen: 0.35,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color(0xffd9c7),
      clearcoat: 0.04,
    });
    const skinShadeMat = new THREE.MeshPhysicalMaterial({
      color: isFemale ? 0xd49b79 : 0xc68966,
      roughness: 0.6,
      metalness: 0.0,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: isFemale ? 0x2b1b16 : 0x1c1e22,
      roughness: 0.42,
      metalness: 0.08,
    });
    const suitMat = new THREE.MeshStandardMaterial({
      color: isFemale ? 0x1e293b : 0x172030,
      roughness: 0.78,
      metalness: 0.04,
    });
    const lapelMat = new THREE.MeshStandardMaterial({
      color: isFemale ? 0x293548 : 0x222d40,
      roughness: 0.72,
      metalness: 0.05,
    });
    const shirtMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.65,
      metalness: 0.0,
    });
    const lipMat = new THREE.MeshPhysicalMaterial({
      color: isFemale ? 0xb56465 : 0xa5695d,
      roughness: 0.38,
      clearcoat: 0.18,
    });
    const teethMat = new THREE.MeshStandardMaterial({
      color: 0xf4f1ea,
      roughness: 0.25,
    });

    // === TORSO, SHOULDERS & CORPORATE WARDROBE ===
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, -1.06, -0.02);
    personRoot.add(torsoGroup);

    // Blazer Torso
    const chestGeo = new THREE.CylinderGeometry(
      isFemale ? 0.52 : 0.6,
      isFemale ? 0.42 : 0.48,
      1.05,
      32
    );
    const chestMesh = new THREE.Mesh(chestGeo, suitMat);
    chestMesh.scale.set(1.22, 1.0, 0.72);
    torsoGroup.add(chestMesh);

    // Shoulders smoothly rounded into blazer sleeves
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.24, 24, 18), suitMat);
      shoulder.scale.set(1.35, 0.78, 0.92);
      shoulder.position.set(side * (isFemale ? 0.58 : 0.68), 0.36, -0.02);
      torsoGroup.add(shoulder);

      // Tailored Suit Lapel
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.58, 0.05), lapelMat);
      lapel.position.set(side * 0.16, 0.24, 0.37);
      lapel.rotation.z = side * (isFemale ? 0.28 : 0.22);
      lapel.rotation.y = side * 0.18;
      torsoGroup.add(lapel);
    }

    // Inner Blouse (Female) or Collared Dress Shirt + Tie (Male)
    const innerShirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.22, 0.18, 0.6, 20),
      shirtMat
    );
    innerShirt.scale.set(1.05, 1, 0.85);
    innerShirt.position.set(0, 0.26, 0.19);
    torsoGroup.add(innerShirt);

    if (!isFemale) {
      const tieMat = new THREE.MeshStandardMaterial({ color: 0x0f5257, roughness: 0.48 });
      const tieKnot = new THREE.Mesh(new THREE.ConeGeometry(0.052, 0.09, 6), tieMat);
      tieKnot.rotation.x = Math.PI;
      tieKnot.position.set(0, 0.42, 0.38);
      torsoGroup.add(tieKnot);

      const tieBlade = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.44, 0.02), tieMat);
      tieBlade.position.set(0, 0.18, 0.395);
      torsoGroup.add(tieBlade);
    } else {
      // Minimalist gold necklace accent for Female interviewer
      const necklace = new THREE.Mesh(
        new THREE.TorusGeometry(0.19, 0.008, 8, 28, Math.PI * 0.9),
        new THREE.MeshStandardMaterial({ color: 0xeab308, metalness: 0.85, roughness: 0.22 })
      );
      necklace.rotation.set(Math.PI * 0.45, 0, Math.PI * 1.05);
      necklace.position.set(0, 0.54, 0.08);
      torsoGroup.add(necklace);
    }

    // Realistic Neck
    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(isFemale ? 0.155 : 0.185, isFemale ? 0.185 : 0.22, 0.44, 24),
      skinShadeMat
    );
    neckMesh.position.set(0, -0.44, -0.02);
    personRoot.add(neckMesh);

    // === HEAD & SCULPTED HUMAN FACE ===
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.2, 0.02);
    personRoot.add(headGroup);

    const headMesh = new THREE.Mesh(createSculptedHumanHeadGeometry(isFemale), skinMat);
    headGroup.add(headMesh);

    // Ears
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 14), skinShadeMat);
      ear.scale.set(0.42, 1.25, 0.65);
      ear.position.set(side * (isFemale ? 0.53 : 0.56), -0.02, -0.04);
      headGroup.add(ear);

      if (isFemale) {
        const stud = new THREE.Mesh(
          new THREE.SphereGeometry(0.024, 12, 10),
          new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.88, roughness: 0.18 })
        );
        stud.position.set(side * 0.545, -0.1, -0.01);
        headGroup.add(stud);
      }
    }

    // Realistic Human Nose
    const noseBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.044, 0.22, 14), skinMat);
    noseBridge.position.set(0, 0.01, 0.57);
    noseBridge.rotation.x = -0.22;
    headGroup.add(noseBridge);

    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(0.046, 16, 14), skinMat);
    noseTip.scale.set(1.08, 0.86, 1.0);
    noseTip.position.set(0, -0.085, 0.605);
    headGroup.add(noseTip);

    // === HUMAN EYES, IRISES, PUPILS & ARTICULATED EYELIDS ===
    const upperLids: THREE.Mesh[] = [];
    const irisGroups: THREE.Group[] = [];
    const brows: THREE.Mesh[] = [];

    for (const side of [-1, 1]) {
      const eyeX = side * 0.21;
      const eyeY = 0.105;
      const eyeZ = 0.505;

      // Natural Sclera
      const sclera = new THREE.Mesh(
        new THREE.SphereGeometry(0.088, 22, 18),
        new THREE.MeshPhysicalMaterial({ color: 0xfafaf9, roughness: 0.18, clearcoat: 0.85 })
      );
      sclera.scale.set(1.12, 0.82, 0.72);
      sclera.position.set(eyeX, eyeY, eyeZ);
      headGroup.add(sclera);

      // Iris + Pupil Group (tracks subtle gaze naturally!)
      const irisGroup = new THREE.Group();
      irisGroup.position.set(eyeX, eyeY, eyeZ);
      headGroup.add(irisGroup);
      irisGroups.push(irisGroup);

      const iris = new THREE.Mesh(
        new THREE.SphereGeometry(0.046, 18, 16),
        new THREE.MeshStandardMaterial({
          color: isFemale ? 0x452c1e : 0x2f4356,
          roughness: 0.25,
        })
      );
      iris.scale.set(1, 1, 0.45);
      iris.position.set(0, 0, 0.052);
      irisGroup.add(iris);

      const pupil = new THREE.Mesh(
        new THREE.SphereGeometry(0.024, 14, 12),
        new THREE.MeshBasicMaterial({ color: 0x090b10 })
      );
      pupil.scale.set(1, 1, 0.4);
      pupil.position.set(0, 0, 0.066);
      irisGroup.add(pupil);

      // Natural specular studio catchlight in eye
      const glint = new THREE.Mesh(
        new THREE.SphereGeometry(0.009, 8, 8),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      glint.position.set(0.015, 0.014, 0.074);
      irisGroup.add(glint);

      // Skin-colored Articulated Upper Eyelid (rotates closed on blink)
      const upperLid = new THREE.Mesh(
        new THREE.SphereGeometry(0.094, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
        skinShadeMat
      );
      upperLid.scale.set(1.14, 0.86, 0.75);
      upperLid.position.set(eyeX, eyeY + 0.005, eyeZ + 0.004);
      upperLid.rotation.x = -0.96; // natural open resting angle
      headGroup.add(upperLid);
      upperLids.push(upperLid);

      // Subtle Human Eyelashes for Female Coach
      if (isFemale) {
        const lashCurve = new THREE.TorusGeometry(0.088, 0.007, 6, 18, Math.PI * 0.65);
        const lash = new THREE.Mesh(lashCurve, hairMat);
        lash.position.set(eyeX, eyeY + 0.032, eyeZ + 0.048);
        lash.rotation.set(0.25, 0, Math.PI * 0.18);
        headGroup.add(lash);
      }

      // Expressive Human Eyebrow
      const browCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.075, -0.012, -0.01),
        new THREE.Vector3(0, isFemale ? 0.018 : 0.01, 0.012),
        new THREE.Vector3(0.075, -0.005, 0.005),
      ]);
      const brow = new THREE.Mesh(
        new THREE.TubeGeometry(browCurve, 12, isFemale ? 0.011 : 0.016, 8, false),
        hairMat
      );
      brow.position.set(eyeX, eyeY + 0.125, eyeZ + 0.045);
      brow.rotation.y = side * 0.14;
      headGroup.add(brow);
      brows.push(brow);
    }

    // === REAL ARTICULATED HUMAN MOUTH, TEETH, TONGUE & JAW ===
    const mouthAnchor = new THREE.Group();
    mouthAnchor.position.set(0, -0.255, 0.545);
    headGroup.add(mouthAnchor);

    // Dark interior oral cavity backdrop
    const oralCavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.115, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x3b1318 })
    );
    oralCavity.scale.set(1.05, 0.55, 0.45);
    oralCavity.position.set(0, -0.01, -0.025);
    mouthAnchor.add(oralCavity);

    // Upper Human Teeth Row
    const upperTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.028, 0.022), teethMat);
    upperTeeth.position.set(0, 0.005, -0.005);
    mouthAnchor.add(upperTeeth);

    // Upper Lip
    const upperLip = new THREE.Mesh(createHumanLipCurve(true, isFemale), lipMat);
    upperLip.position.set(0, 0.006, 0.008);
    mouthAnchor.add(upperLip);

    // Moving Lower Jaw Assembly (Chin + Lower Teeth + Tongue + Lower Lip)
    const lowerJawMouthGroup = new THREE.Group();
    lowerJawMouthGroup.position.set(0, 0, 0);
    mouthAnchor.add(lowerJawMouthGroup);

    const lowerLip = new THREE.Mesh(createHumanLipCurve(false, isFemale), lipMat);
    lowerLip.position.set(0, -0.006, 0.007);
    lowerJawMouthGroup.add(lowerLip);

    const lowerTeeth = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.024, 0.02), teethMat);
    lowerTeeth.position.set(0, -0.018, -0.008);
    lowerJawMouthGroup.add(lowerTeeth);

    const tongueMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.06, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xc26569, roughness: 0.45 })
    );
    tongueMesh.scale.set(1.1, 0.35, 1.1);
    tongueMesh.position.set(0, -0.024, -0.024);
    lowerJawMouthGroup.add(tongueMesh);

    // === DISTINCT REALISTIC HUMAN HAIR (FEMALE LAYERED WAVES vs MALE SHORT TAPER) ===
    if (isFemale) {
      // Main Crown Hair Volume
      const crownHair = new THREE.Mesh(
        new THREE.SphereGeometry(0.65, 36, 28, 0, Math.PI * 2, 0, Math.PI * 0.62),
        hairMat
      );
      crownHair.scale.set(0.96, 1.12, 1.04);
      crownHair.position.set(0, 0.08, -0.03);
      crownHair.rotation.x = -0.22;
      headGroup.add(crownHair);

      // Soft Parted Front Waves Framing Cheeks
      for (const side of [-1, 1]) {
        const bangWave = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.14, 0.45, 8, 16),
          hairMat
        );
        bangWave.scale.set(0.75, 1.0, 0.85);
        bangWave.position.set(side * 0.48, 0.16, 0.16);
        bangWave.rotation.z = side * 0.38;
        bangWave.rotation.x = 0.18;
        headGroup.add(bangWave);

        // Shoulder-length Flowing Hair Strands
        const shoulderStrand = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.16, 0.65, 10, 16),
          hairMat
        );
        shoulderStrand.scale.set(0.9, 1.1, 0.85);
        shoulderStrand.position.set(side * 0.46, -0.35, -0.18);
        shoulderStrand.rotation.z = side * 0.12;
        headGroup.add(shoulderStrand);
      }

      // Back Hair Curtain
      const backHair = new THREE.Mesh(
        new THREE.CylinderGeometry(0.54, 0.62, 0.95, 24),
        hairMat
      );
      backHair.scale.set(1.0, 1.0, 0.65);
      backHair.position.set(0, -0.32, -0.26);
      headGroup.add(backHair);
    } else {
      // Crisp Short Male Hair Cap + Textured Top Volume + Sideburns
      const shortCap = new THREE.Mesh(
        new THREE.SphereGeometry(0.635, 34, 26, 0, Math.PI * 2, 0, Math.PI * 0.56),
        hairMat
      );
      shortCap.scale.set(0.99, 1.1, 1.02);
      shortCap.position.set(0, 0.075, -0.025);
      shortCap.rotation.x = -0.24;
      headGroup.add(shortCap);

      const topStyle = new THREE.Mesh(new THREE.SphereGeometry(0.38, 22, 16), hairMat);
      topStyle.scale.set(1.18, 0.42, 1.15);
      topStyle.position.set(-0.04, 0.62, 0.08);
      topStyle.rotation.set(0.15, 0, 0.08);
      headGroup.add(topStyle);

      for (const side of [-1, 1]) {
        const sideburn = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.24, 0.14), hairMat);
        sideburn.position.set(side * 0.555, 0.05, 0.04);
        headGroup.add(sideburn);
      }
    }

    // === OPTIONAL REPLACEABLE GLB/VRM HUMAN BLENDSHAPE MODEL LOADER ===
    let loadedModelRoot: THREE.Object3D | null = null;
    const loadedMorphMeshes: THREE.Mesh[] = [];
    if (modelUrl && modelUrl.startsWith("http")) {
      const loader = new GLTFLoader();
      loader.load(
        modelUrl,
        (gltf) => {
          loadedModelRoot = gltf.scene;
          loadedModelRoot.position.set(0, -1.3, 0);
          loadedModelRoot.scale.setScalar(1.38);
          loadedModelRoot.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh && mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
              loadedMorphMeshes.push(mesh);
            }
          });
          torsoGroup.visible = false;
          headGroup.visible = false;
          neckMesh.visible = false;
          personRoot.add(loadedModelRoot);
        },
        undefined,
        () => {
          // Graceful fallback: keep sculpted 3D human interviewer visible
        }
      );
    }

    // Pointer Subtle Eye/Head Attention + Resize + Auto-Pause
    const pointerTarget = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      pointerTarget.x = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerTarget.y = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const onResize = () => {
      if (!container) return;
      const w = Math.max(200, container.clientWidth);
      const h = Math.max(170, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    let isVisible = true;
    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    observer.observe(container);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      onWebglError?.();
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);

    let nextBlinkAt = performance.now() + 2200 + Math.random() * 2000;
    let blinkPhase = 0;
    let smoothedOpen = 0;
    let smoothedWide = 0;
    let rafId = 0;
    const startMs = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      if (document.hidden || !isVisible) return;

      const {
        liveState: curState,
        mouthOpenness: targetOpen,
        mouthWide: targetWide,
        userMicLevel: micLvl,
      } = liveRef.current;

      const t = (now - startMs) / 1000;

      // 1. Natural Human Blinking (every ~2.7–5.1s)
      if (now >= nextBlinkAt && blinkPhase === 0) {
        blinkPhase = 0.01;
      }
      if (blinkPhase > 0) {
        blinkPhase += 0.18;
        if (blinkPhase >= Math.PI) {
          blinkPhase = 0;
          nextBlinkAt = now + 2600 + Math.random() * 2600;
        }
      }
      const blinkAmt = Math.sin(blinkPhase);
      for (const lid of upperLids) {
        lid.rotation.x = THREE.MathUtils.lerp(-0.98, 0.1, blinkAmt);
      }

      // 2. Real-Time Speech Lip & Jaw Articulation (closes cleanly to 0 when silent!)
      const isCoachTalking = curState === "COACH_SPEAKING" || curState === "FOLLOW_UP";
      const goalOpen = isCoachTalking ? Math.min(1, Math.max(0, targetOpen)) : 0;
      const goalWide = isCoachTalking ? Math.min(1, Math.max(0, targetWide)) : 0;

      smoothedOpen = THREE.MathUtils.lerp(smoothedOpen, goalOpen, 0.36);
      smoothedWide = THREE.MathUtils.lerp(smoothedWide, goalWide, 0.3);

      // Jaw & lower lip drop cleanly; corners widen subtly on smiling/vowels
      const smileLift =
        curState === "INTERVIEW_COMPLETED" || curState === "USER_SPEAKING" ? 0.14 : 0.04;
      lowerJawMouthGroup.position.y = -smoothedOpen * 0.052;
      lowerJawMouthGroup.position.z = -smoothedOpen * 0.012;
      lowerJawMouthGroup.rotation.x = smoothedOpen * 0.18;

      upperLip.scale.set(1 + smoothedWide * 0.12 + smileLift * 0.3, 1, 1);
      lowerLip.scale.set(1 + smoothedWide * 0.12 + smileLift * 0.3, 1 + smoothedOpen * 0.18, 1);

      oralCavity.scale.set(1.0 + smoothedWide * 0.12, 0.25 + smoothedOpen * 0.85, 0.45);
      oralCavity.position.y = -smoothedOpen * 0.022;
      upperTeeth.visible = smoothedOpen > 0.14;
      lowerTeeth.visible = smoothedOpen > 0.24;
      tongueMesh.visible = smoothedOpen > 0.22;

      // 3. Human Body Language, Head Gestures, Breathing & Eye Contact
      const breath = Math.sin(t * 1.45) * 0.012;
      torsoGroup.position.y = -1.06 + breath;

      let targetHeadX = pointerTarget.y * 0.05;
      let targetHeadY = pointerTarget.x * 0.08;
      let targetHeadZ = 0;
      let irisOffsetX = pointerTarget.x * 0.008;
      let irisOffsetY = -pointerTarget.y * 0.005;

      if (curState === "COACH_SPEAKING" || curState === "FOLLOW_UP") {
        // Natural conversational nods & brow emphasis while speaking
        targetHeadX += Math.sin(t * 2.5) * 0.032 * (0.45 + smoothedOpen);
        targetHeadY += Math.sin(t * 1.1) * 0.055;
        targetHeadZ = Math.sin(t * 0.8) * 0.025;
      } else if (curState === "USER_SPEAKING" || curState === "WAITING_FOR_USER") {
        // Attentive friendly listening nod + gentle tilt
        targetHeadX += 0.045 + Math.sin(t * 2.0) * (0.018 + micLvl * 0.035);
        targetHeadZ = 0.045;
      } else if (curState === "AI_THINKING" || curState === "TRANSCRIBING") {
        // Thoughtful slight upward/side human contemplation glance
        targetHeadX -= 0.05;
        targetHeadY += 0.09;
        targetHeadZ = -0.04;
        irisOffsetX = 0.014;
        irisOffsetY = 0.01;
      } else if (curState === "INTERVIEW_COMPLETED") {
        targetHeadX += Math.sin(t * 3.0) * 0.025;
      } else {
        // Calm resting presence
        targetHeadY += Math.sin(t * 0.55) * 0.035;
      }

      headGroup.rotation.x = THREE.MathUtils.lerp(headGroup.rotation.x, targetHeadX, 0.1);
      headGroup.rotation.y = THREE.MathUtils.lerp(headGroup.rotation.y, targetHeadY, 0.1);
      headGroup.rotation.z = THREE.MathUtils.lerp(headGroup.rotation.z, targetHeadZ, 0.1);

      for (const ig of irisGroups) {
        ig.position.z = 0.505;
        ig.rotation.y = THREE.MathUtils.lerp(ig.rotation.y, irisOffsetX * 8, 0.15);
        ig.rotation.x = THREE.MathUtils.lerp(ig.rotation.x, -irisOffsetY * 8, 0.15);
      }

      const browShift =
        curState === "AI_THINKING" ? -0.01 : isCoachTalking ? smoothedOpen * 0.016 : smileLift * 0.04;
      for (const b of brows) {
        b.position.y = THREE.MathUtils.lerp(b.position.y, 0.23 + browShift, 0.15);
      }

      // Bind Blendshapes cleanly if external GLB/VRM human avatar loaded
      for (const mesh of loadedMorphMeshes) {
        const dict = mesh.morphTargetDictionary;
        const inf = mesh.morphTargetInfluences;
        if (!dict || !inf) continue;
        const setMorph = (keys: string[], v: number) => {
          for (const k of keys) {
            if (dict[k] !== undefined) inf[dict[k]] = v;
          }
        };
        setMorph(["jawOpen", "mouthOpen", "viseme_aa"], smoothedOpen);
        setMorph(["viseme_I", "mouthStretchLeft", "mouthStretchRight"], smoothedWide * 0.5);
        setMorph(["eyeBlinkLeft", "eyeBlinkRight", "blink"], blinkAmt);
        setMorph(["mouthSmile", "mouthSmileLeft", "mouthSmileRight"], smileLift);
      }
      if (loadedModelRoot) {
        loadedModelRoot.rotation.y = THREE.MathUtils.lerp(loadedModelRoot.rotation.y, targetHeadY * 0.65, 0.1);
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (Array.isArray(mesh.material)) {
          for (const m of mesh.material) m.dispose();
        } else if (mesh.material) {
          mesh.material.dispose();
        }
      });
      renderer.dispose();
    };
  }, [gender, modelUrl, onWebglError, quality]);

  return (
    <div
      ref={mountRef}
      className={`h-full w-full ${className}`}
      aria-label={`3D ${gender === "female" ? "Female" : "Male"} Human AI Interviewer`}
    />
  );
}

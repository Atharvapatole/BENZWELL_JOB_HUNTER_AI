"use client";

import React, { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { AvatarQualityMode, CareerAgentState, CoachGender } from "@/types/database";

export interface CareerAvatar3DProps {
  state: CareerAgentState;
  gender: CoachGender;
  mouthOpenness: number;
  mouthWide?: number;
  userMicLevel?: number;
  quality?: AvatarQualityMode;
  modelUrl?: string | null;
  onWebglError?: () => void;
  className?: string;
}

/**
 * Genuine real-time Three.js 3D Digital Companion & Interviewer.
 * Supports replaceable GLTF/GLB/VRM models with facial blendshape morph targets,
 * paired with a sculpted procedural metallic/glass humanoid 3D avatar fallback.
 */
export default function CareerAvatar3D({
  state,
  gender,
  mouthOpenness,
  mouthWide = 0.2,
  userMicLevel = 0,
  quality = "balanced",
  modelUrl = null,
  onWebglError,
  className = "",
}: CareerAvatar3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);

  // Live mutable refs so the 60fps Three.js loop never tears down on prop updates
  const livePropsRef = useRef({
    state,
    gender,
    mouthOpenness,
    mouthWide,
    userMicLevel,
    quality,
  });

  useEffect(() => {
    livePropsRef.current = {
      state,
      gender,
      mouthOpenness,
      mouthWide,
      userMicLevel,
      quality,
    };
  }, [state, gender, mouthOpenness, mouthWide, userMicLevel, quality]);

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

    const width = Math.max(240, container.clientWidth);
    const height = Math.max(240, container.clientHeight);
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, quality === "high" ? 2 : 1.25)
    );
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 50);
    camera.position.set(0, 0.25, 4.1);

    // Cinematic Blue / Violet / Emerald Studio Lighting
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 1.1);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xe0f2fe, 1.9);
    keyLight.position.set(2.2, 3.0, 3.5);
    scene.add(keyLight);

    const rimBlue = new THREE.PointLight(0x38bdf8, 4.2, 9);
    rimBlue.position.set(-2.2, 1.3, -1.2);
    scene.add(rimBlue);

    const rimViolet = new THREE.PointLight(0x8b5cf6, 4.0, 9);
    rimViolet.position.set(2.3, 0.9, -1.3);
    scene.add(rimViolet);

    const statusGlow = new THREE.PointLight(0x10b981, 2.2, 6);
    statusGlow.position.set(0, -0.7, 1.6);
    scene.add(statusGlow);

    // Subtle Futuristic Particle Field (disabled in performance mode)
    const particleCount = quality === "high" ? 180 : quality === "balanced" ? 65 : 0;
    let particlesMesh: THREE.Points | null = null;
    if (particleCount > 0) {
      const pGeo = new THREE.BufferGeometry();
      const positions = new Float32Array(particleCount * 3);
      for (let i = 0; i < particleCount; i += 1) {
        positions[i * 3] = (Math.random() - 0.5) * 6.5;
        positions[i * 3 + 1] = (Math.random() - 0.5) * 4.5;
        positions[i * 3 + 2] = -1.0 - Math.random() * 4.0;
      }
      pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const pMat = new THREE.PointsMaterial({
        size: 0.032,
        color: 0x60a5fa,
        transparent: true,
        opacity: 0.55,
      });
      particlesMesh = new THREE.Points(pGeo, pMat);
      scene.add(particlesMesh);
    }

    // Root Avatar Rig
    const avatarRoot = new THREE.Group();
    scene.add(avatarRoot);

    const isFemale = gender === "female";

    // Materials (Metallic / Translucent Holographic Glass Companion)
    const armorMat = new THREE.MeshStandardMaterial({
      color: isFemale ? 0x1e293b : 0x172033,
      metalness: 0.78,
      roughness: 0.24,
    });
    const chromeTrimMat = new THREE.MeshStandardMaterial({
      color: isFemale ? 0x94a3b8 : 0x64748b,
      metalness: 0.92,
      roughness: 0.14,
    });
    const glassShellMat = new THREE.MeshPhysicalMaterial({
      color: isFemale ? 0xdbeafe : 0xcbd5e1,
      metalness: 0.15,
      roughness: 0.18,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
    });
    const energyAccentMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.4,
      metalness: 0.3,
      roughness: 0.2,
    });
    const eyeGlowMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: isFemale ? 0x38bdf8 : 0x10b981,
      emissiveIntensity: 1.9,
    });
    const lipMat = new THREE.MeshStandardMaterial({
      color: isFemale ? 0x7c3aed : 0x2563eb,
      emissive: isFemale ? 0x6d28d9 : 0x1d4ed8,
      emissiveIntensity: 0.85,
      metalness: 0.45,
      roughness: 0.25,
    });

    // Floating Torso / Shoulders Chassis
    const torsoGroup = new THREE.Group();
    torsoGroup.position.set(0, -1.05, 0);
    avatarRoot.add(torsoGroup);

    const chestMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(isFemale ? 0.56 : 0.64, 0.42, 0.95, 28),
      armorMat
    );
    torsoGroup.add(chestMesh);

    const collarRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.03, 12, 32),
      chromeTrimMat
    );
    collarRing.rotation.x = Math.PI / 2;
    collarRing.position.y = 0.48;
    torsoGroup.add(collarRing);

    const coreCrystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 1),
      energyAccentMat
    );
    coreCrystal.position.set(0, 0.18, 0.48);
    torsoGroup.add(coreCrystal);

    // Shoulder Plates
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Mesh(
        new THREE.SphereGeometry(0.24, 18, 16),
        chromeTrimMat
      );
      shoulder.scale.set(1.2, 0.72, 0.95);
      shoulder.position.set(side * (isFemale ? 0.62 : 0.72), 0.3, 0);
      torsoGroup.add(shoulder);
    }

    // Neck Gimbal
    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.19, 0.42, 20),
      chromeTrimMat
    );
    neckMesh.position.set(0, -0.45, -0.02);
    avatarRoot.add(neckMesh);

    // Head Group (articulated for nodding, tilting, gaze)
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.24, 0);
    avatarRoot.add(headGroup);

    const craniumGeo = new THREE.SphereGeometry(0.62, 36, 32);
    const cranium = new THREE.Mesh(craniumGeo, glassShellMat);
    cranium.scale.set(isFemale ? 0.88 : 0.94, 1.12, 0.96);
    headGroup.add(cranium);

    // Futuristic Metallic Brow / Crown Crest
    const crownBand = new THREE.Mesh(
      new THREE.TorusGeometry(0.56, 0.032, 14, 42, Math.PI * 1.15),
      armorMat
    );
    crownBand.position.set(0, 0.16, 0.04);
    crownBand.rotation.set(-0.25, 0, Math.PI * -0.075);
    headGroup.add(crownBand);

    // Acoustic Ear Transducers
    for (const side of [-1, 1]) {
      const earBase = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.13, 0.08, 20),
        chromeTrimMat
      );
      earBase.rotation.z = Math.PI / 2;
      earBase.position.set(side * (isFemale ? 0.54 : 0.58), 0.03, 0);
      headGroup.add(earBase);

      const earRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.11, 0.016, 10, 24),
        energyAccentMat
      );
      earRing.rotation.y = Math.PI / 2;
      earRing.position.set(side * (isFemale ? 0.585 : 0.625), 0.03, 0);
      headGroup.add(earRing);
    }

    // Eyes & Eyelids for natural blinking
    const eyelids: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const eyeSocket = new THREE.Mesh(
        new THREE.SphereGeometry(0.092, 18, 16),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1 })
      );
      eyeSocket.scale.set(1.15, 0.72, 0.45);
      eyeSocket.position.set(side * 0.21, 0.11, 0.51);
      headGroup.add(eyeSocket);

      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.052, 16, 14), eyeGlowMat);
      iris.scale.set(1, 1, 0.5);
      iris.position.set(side * 0.21, 0.11, 0.545);
      headGroup.add(iris);

      const lid = new THREE.Mesh(
        new THREE.SphereGeometry(0.095, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
        armorMat
      );
      lid.scale.set(1.16, 0.76, 0.5);
      lid.position.set(side * 0.21, 0.115, 0.515);
      lid.rotation.x = -0.95; // open position
      headGroup.add(lid);
      eyelids.push(lid);
    }

    // Articulated Brow Arcs
    const brows: THREE.Mesh[] = [];
    for (const side of [-1, 1]) {
      const brow = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.022, 0.04),
        armorMat
      );
      brow.position.set(side * 0.21, 0.23, 0.53);
      brow.rotation.z = side * (isFemale ? -0.1 : -0.05);
      headGroup.add(brow);
      brows.push(brow);
    }

    // Subtle Nose Bridge
    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(0.042, 0.18, 12),
      glassShellMat
    );
    nose.position.set(0, 0.01, 0.57);
    nose.rotation.x = 0.25;
    headGroup.add(nose);

    // Articulated Jaw & Lip-Synced Mouth Assembly
    const jawGroup = new THREE.Group();
    jawGroup.position.set(0, -0.2, 0.28);
    headGroup.add(jawGroup);

    const upperLip = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.018, 10, 24, Math.PI), lipMat);
    upperLip.position.set(0, -0.22, 0.51);
    upperLip.rotation.z = Math.PI;
    upperLip.scale.set(1, 0.45, 0.8);
    headGroup.add(upperLip);

    const lowerLip = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.018, 10, 24, Math.PI), lipMat);
    lowerLip.position.set(0, -0.03, 0.22);
    lowerLip.scale.set(1, 0.45, 0.8);
    jawGroup.add(lowerLip);

    const mouthInnerGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.17, 0.04),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.7 })
    );
    mouthInnerGlow.position.set(0, -0.23, 0.495);
    headGroup.add(mouthInnerGlow);

    // Orbital Holographic Halo Rings (subtle depth cue, reacts to THINKING/LISTENING)
    const orbitRingA = new THREE.Mesh(
      new THREE.TorusGeometry(1.18, 0.012, 10, 64),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.35 })
    );
    orbitRingA.rotation.set(1.2, 0.35, 0);
    avatarRoot.add(orbitRingA);

    const orbitRingB = new THREE.Mesh(
      new THREE.TorusGeometry(1.36, 0.01, 10, 64),
      new THREE.MeshBasicMaterial({ color: 0x8b5cf6, transparent: true, opacity: 0.28 })
    );
    orbitRingB.rotation.set(-1.1, 0.45, 0.2);
    avatarRoot.add(orbitRingB);

    // Optional External Replaceable GLB/GLTF Blendshape Model Loader
    let loadedModelRoot: THREE.Object3D | null = null;
    const loadedMorphMeshes: THREE.Mesh[] = [];
    if (modelUrl && modelUrl.startsWith("http")) {
      const loader = new GLTFLoader();
      loader.load(
        modelUrl,
        (gltf) => {
          loadedModelRoot = gltf.scene;
          loadedModelRoot.position.set(0, -1.1, 0);
          loadedModelRoot.scale.setScalar(1.35);
          loadedModelRoot.traverse((obj) => {
            const mesh = obj as THREE.Mesh;
            if (mesh.isMesh && mesh.morphTargetDictionary && mesh.morphTargetInfluences) {
              loadedMorphMeshes.push(mesh);
            }
          });
          // Replace procedural mesh visibility seamlessly only after GLB actually finishes loading
          torsoGroup.visible = false;
          headGroup.visible = false;
          neckMesh.visible = false;
          avatarRoot.add(loadedModelRoot);
        },
        undefined,
        () => {
          // Graceful fallback: keep built-in futuristic 3D companion active
        }
      );
    }

    // Pointer Parallax + Resize + Auto-Pause on Tab Hidden / Offscreen
    const mouseTarget = { x: 0, y: 0 };
    const handlePointerMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      mouseTarget.x = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
      mouseTarget.y = ((ev.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    window.addEventListener("pointermove", handlePointerMove, { passive: true });

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(240, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", handleResize);

    let isVisible = true;
    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    observer.observe(container);

    const handleWebglLost = (e: Event) => {
      e.preventDefault();
      onWebglError?.();
    };
    renderer.domElement.addEventListener("webglcontextlost", handleWebglLost);

    // Blink schedule inside animation loop
    let nextBlinkAt = performance.now() + 2600;
    let blinkProgress = 0; // 0 = open, >0 closing/opening
    let smoothedMouth = 0;
    let smoothedWide = 0;
    let rafId = 0;
    const t0 = performance.now();

    const animate = (now: number) => {
      rafId = window.requestAnimationFrame(animate);
      if (document.hidden || !isVisible) return;

      const {
        state: curState,
        mouthOpenness: targetMouth,
        mouthWide: targetWide,
        userMicLevel: micLvl,
      } = livePropsRef.current;

      const elapsed = (now - t0) / 1000;

      // 1. Natural blink driver
      if (curState !== "PAUSED") {
        if (now >= nextBlinkAt && blinkProgress === 0) {
          blinkProgress = 0.01;
        }
        if (blinkProgress > 0) {
          blinkProgress += 0.16;
          if (blinkProgress >= Math.PI) {
            blinkProgress = 0;
            nextBlinkAt = now + 2600 + Math.random() * 2800;
          }
        }
      }
      const blinkAmount = Math.sin(blinkProgress);
      for (const lid of eyelids) {
        lid.rotation.x = THREE.MathUtils.lerp(-0.98, 0.08, blinkAmount);
      }

      // 2. Smooth Lip-Sync & Jaw Articulation (strictly clamped to 0 when not speaking!)
      const activeTargetMouth = curState === "SPEAKING" ? Math.min(1, Math.max(0, targetMouth)) : 0;
      const activeTargetWide = curState === "SPEAKING" ? Math.min(1, Math.max(0, targetWide)) : 0;
      smoothedMouth = THREE.MathUtils.lerp(smoothedMouth, activeTargetMouth, 0.35);
      smoothedWide = THREE.MathUtils.lerp(smoothedWide, activeTargetWide, 0.3);

      jawGroup.rotation.x = smoothedMouth * 0.24;
      jawGroup.position.y = -0.2 - smoothedMouth * 0.035;
      upperLip.scale.set(1 + smoothedWide * 0.14, 0.45 + smoothedMouth * 0.3, 0.8);
      lowerLip.scale.set(1 + smoothedWide * 0.14, 0.45 + smoothedMouth * 0.4, 0.8);
      mouthInnerGlow.scale.set(0.6 + smoothedWide * 0.5, 0.15 + smoothedMouth * 1.9, 1);

      // 3. State-Driven Expressions & Lighting
      let headRotX = mouseTarget.y * 0.06;
      let headRotY = mouseTarget.x * 0.09;
      let headRotZ = 0;
      let torsoBob = Math.sin(elapsed * 1.5) * 0.018;
      let accentHex = 0x38bdf8;
      let orbitSpeed = 0.35;

      switch (curState) {
        case "LISTENING":
          headRotX += 0.07 + micLvl * 0.05;
          headRotZ = 0.04;
          accentHex = 0x2dd4bf;
          orbitSpeed = 0.5 + micLvl * 1.1;
          break;
        case "THINKING":
          headRotX -= 0.08;
          headRotY += 0.12 + Math.sin(elapsed * 1.1) * 0.06;
          headRotZ = -0.05;
          accentHex = 0x8b5cf6;
          orbitSpeed = 1.65;
          break;
        case "SPEAKING":
          headRotX += Math.sin(elapsed * 2.7) * 0.04 * (0.4 + smoothedMouth);
          headRotY += Math.sin(elapsed * 1.3) * 0.06;
          accentHex = 0x38bdf8;
          orbitSpeed = 0.85;
          break;
        case "SUCCESS":
          headRotX += Math.sin(elapsed * 4.2) * 0.05;
          accentHex = 0x10b981;
          orbitSpeed = 0.7;
          break;
        case "ERROR":
          accentHex = 0xf59e0b;
          orbitSpeed = 0.25;
          break;
        case "PAUSED":
          torsoBob = 0;
          orbitSpeed = 0.0;
          break;
        default:
          // IDLE
          headRotY += Math.sin(elapsed * 0.6) * 0.04;
          break;
      }

      if (curState !== "PAUSED") {
        headGroup.rotation.x = THREE.MathUtils.lerp(headGroup.rotation.x, headRotX, 0.12);
        headGroup.rotation.y = THREE.MathUtils.lerp(headGroup.rotation.y, headRotY, 0.12);
        headGroup.rotation.z = THREE.MathUtils.lerp(headGroup.rotation.z, headRotZ, 0.12);
        avatarRoot.position.y = torsoBob;
        orbitRingA.rotation.z += orbitSpeed * 0.01;
        orbitRingB.rotation.z -= orbitSpeed * 0.008;
        if (particlesMesh) {
          particlesMesh.rotation.y += 0.0008;
        }
      }

      // Eyebrow expression adjustment (positive lift on SUCCESS, focused focus on THINKING)
      const browLift =
        curState === "SUCCESS" ? 0.025 : curState === "THINKING" ? -0.015 : smoothedMouth * 0.012;
      for (const brow of brows) {
        brow.position.y = 0.23 + browLift;
      }

      energyAccentMat.color.setHex(accentHex);
      energyAccentMat.emissive.setHex(accentHex);
      statusGlow.color.setHex(accentHex);
      statusGlow.intensity = 2.0 + smoothedMouth * 1.4 + micLvl * 1.2;

      // Apply Blendshapes cleanly if external GLTF/VRM model loaded
      for (const mesh of loadedMorphMeshes) {
        const dict = mesh.morphTargetDictionary;
        const inf = mesh.morphTargetInfluences;
        if (!dict || !inf) continue;
        const setMorph = (names: string[], val: number) => {
          for (const n of names) {
            if (dict[n] !== undefined) inf[dict[n]] = val;
          }
        };
        setMorph(["jawOpen", "mouthOpen", "viseme_aa"], smoothedMouth);
        setMorph(["viseme_I", "mouthStretchLeft", "mouthStretchRight"], smoothedWide * 0.6);
        setMorph(["eyeBlinkLeft", "eyeBlinkRight", "blink"], blinkAmount);
        setMorph(["mouthSmile", "mouthSmileLeft", "mouthSmileRight"], curState === "SUCCESS" ? 0.65 : 0.15);
      }

      if (loadedModelRoot && curState !== "PAUSED") {
        loadedModelRoot.rotation.y = THREE.MathUtils.lerp(loadedModelRoot.rotation.y, headRotY * 0.7, 0.1);
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("resize", handleResize);
      renderer.domElement.removeEventListener("webglcontextlost", handleWebglLost);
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
      aria-label="BENZWELL 3D AI Career Companion Viewport"
    />
  );
}

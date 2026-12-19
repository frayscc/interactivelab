import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

// This module is injected only by the isolated experiment Vite server.
const mode = new URLSearchParams(location.search).get("wear");
const variant = mode === "D" ? "C" : mode;
export const termAsset =
  variant && /^[ABC]$/.test(variant)
    ? "./assets/experiments/electric-bell/build/rendering-spike/wear-" +
      variant +
      ".glb"
    : null;
type Light = { position: THREE.Vector3Tuple; color: string; intensity: number };
type Rig = {
  paper: string;
  paperSize: number;
  key: Light;
  fill: Light;
  exposure: number;
  hdr: string;
  env: number;
  table: string;
  tableRoughness: number;
};
export const termRig: Rig | null =
  mode === "D"
    ? await fetch("/scripts/rendering-spike/term.json").then((r) => r.json())
    : null;
export const termSky = termRig
  ? await new RGBELoader().loadAsync(termRig.hdr)
  : null;
if (termSky) termSky.mapping = THREE.EquirectangularReflectionMapping;

export const paper = termRig
  ? await new THREE.TextureLoader().loadAsync(termRig.paper)
  : null;
if (paper && termRig) {
  paper.colorSpace = THREE.SRGBColorSpace;
  paper.repeat.setScalar(1.8 / termRig.paperSize);
  paper.offset.setScalar((1 - paper.repeat.x) / 2);
}

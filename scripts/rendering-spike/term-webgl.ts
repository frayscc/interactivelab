import * as THREE from "three";
import { delivery, deliveryModel, directory } from "./delivery";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

// This module is injected only by the isolated experiment Vite server.
const mode = new URLSearchParams(location.search).get("wear");
const variant = mode === "D" ? "C" : mode;
export const termAsset = delivery
  ? deliveryModel
  : variant && /^[ABC]$/.test(variant)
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
const skyDownload = termRig ? new RGBELoader().loadAsync(termRig.hdr) : null;

if (!delivery) await skyDownload;
const paperDownload = termRig
  ? new THREE.TextureLoader().loadAsync(
      delivery ? directory + "paper.webp" : termRig.paper,
    )
  : null;
export const [termSky, paper] = await Promise.all([skyDownload, paperDownload]);
if (termSky) termSky.mapping = THREE.EquirectangularReflectionMapping;
if (paper && termRig) {
  paper.colorSpace = THREE.SRGBColorSpace;
  paper.repeat.setScalar(1.8 / termRig.paperSize);
  paper.offset.setScalar((1 - paper.repeat.x) / 2);
}

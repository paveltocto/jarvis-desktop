// Copies the OCR and gesture runtimes out of node_modules into public/vendor/,
// so the app loads them from itself: the CSP allows no CDN.
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const vendor = join(root, "public", "vendor");

const files = {
  tesseract: [
    "tesseract.js/dist/worker.min.js",
    // The worker picks one of these by what the processor supports.
    "tesseract.js-core/tesseract-core-lstm.wasm.js",
    "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
    "tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js",
    "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz",
    "@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz",
  ],
  mediapipe: [
    "@mediapipe/tasks-vision/wasm/vision_wasm_internal.js",
    "@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm",
  ],
};

rmSync(vendor, { recursive: true, force: true });
for (const [folder, sources] of Object.entries(files)) {
  const target = join(vendor, folder);
  mkdirSync(target, { recursive: true });
  for (const source of sources) {
    copyFileSync(join(root, "node_modules", source), join(target, source.split("/").pop()));
  }
}

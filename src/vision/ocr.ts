/**
 * Text recognition on this computer with tesseract.js. The worker, the engine
 * and the language data are served by the app (`scripts/vision-assets.mjs`).
 */
import type { Worker } from "tesseract.js";
import type { TextLine } from "../tools/types";
import { jpegBlob } from "./picture";

const ASSETS = "/vendor/tesseract";
const LANGUAGES = ["eng", "spa"];

let worker: Promise<Worker> | null = null;

function startWorker(): Promise<Worker> {
  worker ??= import("tesseract.js")
    .then(({ createWorker, OEM }) =>
      createWorker(LANGUAGES, OEM.LSTM_ONLY, {
        workerPath: `${ASSETS}/worker.min.js`,
        corePath: ASSETS,
        langPath: ASSETS,
        // A blob worker would need a looser CSP.
        workerBlobURL: false,
        cacheMethod: "none",
      }),
    )
    .catch((error: unknown) => {
      worker = null;
      throw new Error(`Text recognition could not start: ${String(error)}`);
    });
  return worker;
}

export async function readText(jpegBase64: string): Promise<TextLine[]> {
  const engine = await startWorker();
  const { data } = await engine.recognize(jpegBlob(jpegBase64), {}, { blocks: true });
  return (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.map((line) => ({
        words: line.words.map((word) => ({ text: word.text, ...word.bbox })),
      })),
    ),
  );
}

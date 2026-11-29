/** The hologram window. See `src-tauri/src/hologram.rs`. */
import { invoke } from "@tauri-apps/api/core";
import { frameDocument } from "./sanitize";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

const frame = element<HTMLIFrameElement>("content");
const closeButton = element<HTMLButtonElement>("close");
const error = element<HTMLParagraphElement>("error");

function showError(message: string): void {
  error.textContent = message;
  error.hidden = false;
}

function close(): void {
  invoke("hologram_close").catch((reason: unknown) => showError(String(reason)));
}

closeButton.addEventListener("click", close);
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") close();
});
// Keys pressed inside the sandboxed frame do not reach this page, so take the
// focus back from it for Escape to keep working. Scrolling does not need it.
window.addEventListener("blur", () => {
  setTimeout(() => {
    if (document.activeElement === frame) closeButton.focus();
  });
});

invoke<string | null>("hologram_content")
  .then((html) => {
    if (html === null) showError("There is nothing to show.");
    else frame.srcdoc = frameDocument(html);
    closeButton.focus();
  })
  .catch((reason: unknown) => showError(String(reason)));

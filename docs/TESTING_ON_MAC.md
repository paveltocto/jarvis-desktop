# Testing phase 1 on a Mac

Phase 1 was developed and unit-tested on Linux without a microphone. These checks need a real Mac. Write down the results (and any error text) so they can be fixed in the next iteration.

## Setup

```bash
xcode-select --install          # once
curl https://sh.rustup.rs -sSf | sh   # once
corepack enable                 # once, for pnpm
pnpm install
pnpm tauri dev
```

The first build takes several minutes (Rust dependencies are compiled with optimizations so the wake word runs in real time).

When run with `pnpm tauri dev`, macOS attributes microphone access to **your terminal app** (Terminal, iTerm, VS Code). Allow it when prompted, or enable it under System Settings › Privacy & Security › Microphone. A built app (`pnpm tauri build`) asks for itself.

You need a Gemini API key from https://aistudio.google.com/apikey.

## Checklist

### Window and shell

- [ ] The window is a rounded dark panel with no title bar, floating above other windows, and can be dragged by the top bar or the orb.
- [ ] The **—** button hides it; the menu bar icon › "Show/Hide JARVIS" brings it back.
- [ ] Launching the app a second time focuses the running one instead of opening another.
- [ ] Menu bar icon › "Quit JARVIS" exits.

### Onboarding

- [ ] The first launch shows Settings asking for the API key.
- [ ] Saving a key stores it in the Keychain: open **Keychain Access**, search for `com.jarvis.desktop`.
- [ ] macOS asks for microphone access. If you deny it, the panel shows "Microphone unavailable" with a button that opens the right System Settings page.

### "Hey JARVIS" (default mode)

- [ ] Idle shows "Standing by". Saying **"Hey JARVIS"** switches to "Listening…" within about half a second.
- [ ] Try different distances and volumes. If it rarely triggers, lower Settings › Voice › Wake-word threshold (for example 0.3). Note the value that works for your voice and accent.
- [ ] Normal conversation, TV or music for a few minutes does **not** trigger it (note any false triggers).
- [ ] "Hey JARVIS, what time is it?" in one breath: the question is not cut off.
- [ ] After about 12 seconds of silence, it returns to "Standing by".

### Conversation and tools

- [ ] Ask in Spanish: it answers in Spanish with the selected voice.
- [ ] "Abre Safari" (or another app): the app opens. Ask for an app that does not exist: JARVIS says it could not open it (it must not claim success).
- [ ] "¿Qué clima hace en Lima?": answers with real data.
- [ ] Audio plays without crackles or gaps. If the first response is silent, note it (WebKit audio autoplay).

### Other modes and controls

- [ ] **Push to talk**: hold **⌃⌥ Space**, speak, release; JARVIS answers. Holding again while it speaks interrupts it.
- [ ] **Always listening**: the conversation stays open without the wake word.
- [ ] In "Hey JARVIS" mode, **⌃⌥ Space** starts a conversation, and pressing it again ends it.
- [ ] The mic button (and menu bar › Mute) releases the microphone: the orange microphone indicator in the menu bar disappears.
- [ ] Pressing ⌃⌥ Space does not open Gemini or ChatGPT (both claim ⌥ Space by default).
- [ ] Changing **Voice shortcut** in Settings takes effect at once: the old shortcut stops working, the new one works and the hint shows it; the choice survives a restart.
- [ ] If the chosen shortcut cannot be registered, Settings shows the error and keeps the previous shortcut.

### Measurements (for the Electron vs Tauri decision)

Open **Activity Monitor**, search for "jarvis" and also include the "WebKit" processes that belong to it (_View › All Processes, Hierarchically_). Record:

| Measurement                                                                   | Value |
| ----------------------------------------------------------------------------- | ----- |
| Memory, idle in "Standing by" (app + its WebKit processes)                    |       |
| CPU %, idle in "Standing by"                                                  |       |
| CPU %, during a conversation                                                  |       |
| Time from the end of your question to the start of the answer (rough, by ear) |       |
| Mac model and macOS version                                                   |       |

For lower numbers, also measure a release build: `pnpm tauri build`, then open `src-tauri/target/release/bundle/macos/JARVIS.app`.

## Phase 3

Run the automated live checks first (they need Chrome and the network):

```bash
cd src-tauri && cargo test live_ -- --ignored
```

### Without any account

- [ ] "¿Qué noticias hay hoy?": answers using Google Search and the voice session still calls the app's tools.
- [ ] "¿Cómo está el sistema?": plausible CPU, memory and disk figures.
- [ ] "Pon un video de jazz en YouTube": a video opens.
- [ ] "Abre example.com en tu navegador y léeme la página". Then quit JARVIS: its Chrome window closes, and browsing works again after a restart.

### Files and documents

- [ ] The first access to Desktop, Documents or Downloads shows the macOS permission prompt.
- [ ] "Lista mis descargas" answers without a dialog.
- [ ] "Crea un archivo prueba.txt en el escritorio": a native dialog appears. **Cancel** creates nothing and JARVIS says so; **Allow** creates it.
- [ ] While a dialog is open, the app stays responsive. Leaving it open for two minutes closes the voice session.
- [ ] Delete moves the file to the Trash, where it can be restored.
- [ ] "Hazme un documento de Word / un Excel / una presentación sobre …": each file opens correctly.
- [ ] "Organiza mis descargas" (try it on a copy first): the dialog lists what will move.
- [ ] Asking for a file outside the three folders, for example in your home folder, is refused.

### Accounts (Settings › Services)

- [ ] Google: create an OAuth client of type **Desktop app**, enable the Gmail and Calendar APIs, add each of your addresses as a test user, then **Add account…** and tick every permission. Ask for unread email and today's events.
- [ ] Add a second account: Google shows its account chooser, and both appear with their own address.
- [ ] With two accounts, "¿Tengo correo nuevo?", "¿Qué tengo hoy?" and the morning brief cover both and say which account each result is from. "Solo el trabajo" (after giving that account the short name) covers one.
- [ ] With no default, "envía un correo a …" makes JARVIS ask which account. After choosing **Default for sending** it uses that one, and "envíalo desde personal" uses the other. The question in the window names the account, and the email arrives from it.
- [ ] **Reconnect…** on one account but choose the other in the browser: Settings says which one you signed in as.
- [ ] Reconnect leaving Calendar unticked: the account shows "Not allowed: calendar".
- [ ] Remove one account's access at https://myaccount.google.com/permissions, restart JARVIS, and ask for email: that account is reported as not available and the other still answers.
- [ ] The short names and the default survive a restart. **Disconnect** removes only that account.
- [ ] Sending an email and creating or deleting an event show a question in the window; nothing happens on **Cancel**.
- [ ] Spotify: create an app with the redirect URI `http://127.0.0.1:43821/callback`, **Connect…**, then play, pause, skip and set the volume (Premium).
- [ ] OpenRouter or DeepSeek: "Pregúntale a DeepSeek …".
- [ ] Discord webhook: a message arrives only after confirming.
- [ ] Telegram: save the bot token and chat id, tick **Answer my Telegram messages** and Save. A message gets a reply, also with the window hidden. A message from another account gets nothing.
- [ ] "Dame el resumen de la mañana".

## Phase 4: macOS integration

Grant permissions from Settings › Access when macOS asks. With `pnpm tauri dev`, macOS may attribute them to the terminal.

- [ ] Without Accessibility, "escribe hola" says it is not allowed and nothing is typed.
- [ ] Volume, mute and unmute work. On an HDMI or similar output, JARVIS says the volume cannot be controlled.
- [ ] Brightness up and down work on the built-in display.
- [ ] Do Not Disturb without the shortcuts explains how to create them; with "JARVIS Focus On" and "JARVIS Focus Off" it works.
- [ ] Low Power Mode shows the macOS password prompt; cancelling it is reported as not done.
- [ ] "¿Qué ventanas tengo abiertas?", then focus, minimize and maximize one. Closing asks first.
- [ ] With TextEdit in front, "escribe hola mundo": the dialog names TextEdit and shows the text. **Cancel** types nothing; **Allow** types it into TextEdit, and the JARVIS window comes back.
- [ ] Clicking at a position works on a Retina display and on a second display, including one to the left of the main one.
- [ ] A key shortcut such as `cmd+n` works, also with a non-US keyboard layout, and does not crash the app.
- [ ] Ask for two actions at once (a key press and a terminal command): two dialogs appear one after the other, and the first action does not answer the second.
- [ ] "Ejecuta `ls` en la terminal": the dialog shows the command; the output is read back. `sleep 120` is stopped after 60 s.
- [ ] A short AppleScript through `native_ui` runs only after **Allow**.
- [ ] WhatsApp: to your own number, the message is sent after **Allow**. With WhatsApp not installed, JARVIS says it was not sent.
- [ ] `actions.log` in the app data folder lists only what was allowed.

## Phase 5: vision and gestures

- [ ] Without Screen Recording, "¿qué hay en mi pantalla?" says it cannot see it. After allowing and restarting, it describes it.
- [ ] "Haz clic en <visible text>" clicks the right place on a Retina display. Repeated text asks which one.
- [ ] OCR works in the built app (no CSP errors in the Web Inspector console).
- [ ] "Vigila mi pantalla": a question appears. After confirming, the window shows the banner and the menu bar shows 👁. Provoke an error dialog: it is reported once, also with the window hidden. **Stop** removes both. After a restart it is off.
- [ ] "Enciende la cámara": the macOS prompt appears, the preview shows, and **Stop** turns off the camera light.
- [ ] "¿Qué ves?" with the camera on.
- [ ] Gestures: two fingers up starts a conversation, an open palm ends it, a closed fist mutes. Note the CPU use, and false positives while talking with your hands.
- [ ] Check the six Settings tabs and the banner at the smallest window size.

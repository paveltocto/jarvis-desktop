import type { DocumentStore } from "../data/document-store";
import type { Rule } from "../rules/model";
import { InvalidInput } from "../data/records";
import type { Capability, Os } from "../platform";

/**
 * JSON Schema subset accepted by Gemini function declarations.
 * Kept minimal on purpose; extend it when a tool needs more.
 */
export type JsonSchema =
  | { type: "string"; description?: string; enum?: readonly string[] }
  | { type: "number" | "integer" | "boolean"; description?: string }
  | { type: "array"; description?: string; items: JsonSchema }
  | {
      type: "object";
      description?: string;
      properties: Record<string, JsonSchema>;
      required?: readonly string[];
    };

export type ToolErrorCode = "unknown_tool" | "unsupported" | "invalid_arguments" | "failed";

/**
 * Result of a tool call. Tools must return `ok: false` when they could not
 * do the work. Never report success for something that did not happen.
 */
export type ToolResult =
  { ok: true; output: string } | { ok: false; code: ToolErrorCode; error: string };

/** OS operations implemented by the Rust backend. */
export interface SystemApi {
  openApp(name: string): Promise<void>;
  stats(sort: ProcessSort, processCount: number): Promise<SystemStats>;
}

export type ProcessSort = "cpu" | "memory";

/** Mirrors `services::system_stats::SystemStats`. */
export interface SystemStats {
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  disks: { mountPoint: string; totalBytes: number; freeBytes: number }[];
  processes: { name: string; cpuPercent: number; memoryBytes: number }[];
}

/** Mirrors `services::browser::Request`. */
export type BrowserRequest =
  | { action: "go_to"; url: string }
  | { action: "search"; query: string }
  | { action: "new_tab"; url?: string }
  | { action: "close_tab" }
  | { action: "scroll"; direction: "up" | "down" }
  | { action: "read" };

export interface WebApi {
  /** Opens a web or mail link in the user's default app. */
  openUrl(url: string): Promise<void>;
  /** URL of the first video for the search, or `null` when none was found. */
  youtubeSearch(query: string): Promise<string | null>;
  /** The browser window JARVIS controls. */
  browser(request: BrowserRequest): Promise<string>;
}

/** Mirrors `files::Query`. */
export type FileQuery =
  | { action: "list" | "read" | "info" | "duplicates"; path: string }
  | { action: "find"; path: string; name?: string; extension?: string }
  | { action: "largest"; path: string; count?: number };

/** Mirrors `files::Change`. */
export type FileChange =
  | { action: "create_folder" | "delete" | "open" | "organize"; path: string }
  | { action: "write"; path: string; content: string; overwrite: boolean }
  | {
      action: "edit";
      path: string;
      mode: "replace" | "append" | "prepend";
      oldText?: string;
      newText: string;
    }
  | { action: "move" | "copy"; path: string; destination: string }
  | { action: "rename"; path: string; newName: string }
  | { action: "create_document"; fileName: string; dataBase64: string };

/** Files in Desktop, Documents and Downloads (`files.rs`). */
export interface FilesApi {
  query(query: FileQuery): Promise<string>;
  /** Rust asks the user in a native dialog and rejects when they decline. */
  change(change: FileChange): Promise<string>;
}

/** Secrets the webview may read; mirrors `READABLE` in `secrets.rs`. */
export type ReadableSecret =
  "gemini_api_key" | "openrouter_api_key" | "deepseek_api_key" | "discord_webhook_url";

export type OAuthProvider = "google" | "spotify";

/** Mirrors `google_accounts::AccountView`. */
export interface GoogleAccount {
  id: string;
  email: string;
  /** The user's short name for it, such as "work". */
  alias: string | null;
  /** Used for sending and creating when no account is named. */
  isDefault: boolean;
  mailRead: boolean;
  mailSend: boolean;
  calendar: boolean;
}

export interface AccountsApi {
  /**
   * A short-lived access token. Google needs the account's id. Rejects when
   * the account is not connected.
   */
  accessToken(provider: OAuthProvider, accountId?: string): Promise<string>;
  googleAccounts(): Promise<GoogleAccount[]>;
}

export interface MessagingApi {
  /** Sends to the user's own Telegram chat. Ask the user first. */
  telegram(text: string): Promise<void>;
}

/** Something that leaves the machine or changes an account, waiting for the user. */
export interface Approval {
  /** The question, with everything the user needs to decide. */
  title: string;
  detail: string;
  confirmLabel: string;
  /** Runs only after the user confirms. Resolves with what happened. */
  run(): Promise<string>;
}

export interface ApprovalsApi {
  /** Shows the question in the window. Resolves once shown, not once answered. */
  request(approval: Approval): Promise<void>;
}

/** A reminder as stored by the Rust scheduler. */
export interface Reminder {
  id: string;
  message: string;
  /** Unix time in milliseconds. */
  dueAtMs: number;
}

/** Reminder operations implemented by the Rust backend (`reminders.rs`). */
export interface ReminderApi {
  add(message: string, dueAtMs: number): Promise<Reminder>;
  list(): Promise<Reminder[]>;
  cancel(id: string): Promise<boolean>;
}

/** App-level actions. Anything that closes the app asks the user first. */
export interface AppApi {
  /** Shows a confirmation in the JARVIS window. Resolves once it is shown, not once the user answers. */
  requestQuit(): Promise<void>;
}

/** Rule creation waits for the user's confirmation in the window. */
export interface RulesApi {
  requestCreate(rule: Rule): Promise<void>;
}

/** Widget visibility, changed by the user or by tools. */
export interface WidgetsApi {
  list(): { id: string; visible: boolean }[];
  setVisible(id: string, visible: boolean): Promise<void>;
}

/** Mirrors `commands::ComputerSetting`. */
export type ComputerSetting =
  | { type: "get_volume" }
  | { type: "set_volume"; percent: number }
  | { type: "set_muted"; muted: boolean }
  | { type: "brightness"; steps: number }
  | { type: "do_not_disturb"; enabled: boolean }
  | { type: "low_power"; enabled: boolean };

/** Mirrors `automation::InputRequest`. */
export type InputRequest =
  | {
      type: "click";
      x: number;
      y: number;
      button: "left" | "right";
      count: 1 | 2;
      /** What is at that position, shown to the user. */
      target?: string;
    }
  | { type: "move"; x: number; y: number }
  | { type: "scroll"; horizontal: number; vertical: number }
  | { type: "type"; text: string }
  | { type: "keys"; keys: string };

export type WindowAction = "focus" | "minimize" | "maximize" | "close";

export interface WindowInfo {
  id: number;
  appName: string;
  title: string;
}

export interface ShellOutput {
  status: number;
  stdout: string;
  stderr: string;
}

/**
 * Controlling the computer (`commands.rs`). Input, scripts, commands, WhatsApp
 * and closing a window ask the user in a native dialog that Rust opens, and
 * reject when they decline.
 */
export interface ComputerApi {
  /** Resolves with the volume for `get_volume`, otherwise `null`. */
  setting(setting: ComputerSetting): Promise<number | null>;
  listApps(): Promise<{ name: string; path: string }[]>;
  listWindows(): Promise<WindowInfo[]>;
  windowAction(id: number, action: WindowAction): Promise<void>;
  /** `open` names an app to bring to the front first. Resolves with what was done. */
  input(request: InputRequest, open?: string): Promise<string>;
  runScript(script: string): Promise<string>;
  runShell(command: string): Promise<ShellOutput>;
  /** `false`: the draft is open in WhatsApp but was not sent. */
  whatsapp(phone: string, text: string): Promise<boolean>;
}

/** Mirrors `automation::ScreenShot`. */
export interface ScreenShot {
  jpegBase64: string;
  imageWidth: number;
  imageHeight: number;
  /** The display in logical points, where clicks happen. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CaptureOptions {
  /** 0 is the main display. */
  monitor: number;
  /** Keeps the JARVIS window out of the picture. */
  hideSelf: boolean;
  maxWidth: number;
}

/** A line of text found in a picture, with the box of each word in pixels. */
export interface TextLine {
  words: { text: string; x0: number; y0: number; x1: number; y1: number }[];
}

export interface GuardianStatus {
  /** Seconds between looks, or `null` when off. */
  intervalSeconds: number | null;
  lastFinding: string | null;
}

export interface GuardianApi {
  status(): GuardianStatus;
  /** Ask the user first. */
  enable(seconds: number): Promise<number>;
  disable(): Promise<void>;
  /** Looks once. Resolves with the finding, or `null` when there is nothing to report. */
  checkNow(): Promise<string | null>;
  setInterval(seconds: number): Promise<number>;
}

export interface CameraApi {
  status(): { on: boolean; gestures: boolean };
  /** Ask the user first. */
  start(options: { gestures: boolean }): Promise<void>;
  stop(): Promise<void>;
  stopGestures(): void;
  /** The current picture as base64 JPEG. Rejects while the camera is off. */
  frame(): Promise<string>;
}

export interface VisionApi {
  capture(options: CaptureOptions): Promise<ScreenShot>;
  /** Asks the vision model about a picture. */
  describe(jpegBase64: string, question: string): Promise<string>;
  /** Reads the text in a picture on this computer. */
  readText(jpegBase64: string): Promise<TextLine[]>;
  guardian: GuardianApi;
  camera: CameraApi;
}

/** Mirrors `user_tools::Parameters`: what a saved tool declares to the model. */
export interface UserToolParameters {
  type: "object";
  properties: Record<
    string,
    { type: "string" | "number" | "integer" | "boolean"; description?: string; enum?: string[] }
  >;
  required: string[];
}

/** Mirrors `user_tools::ToolDraft`. */
export interface UserToolDraft {
  name: string;
  description: string;
  parameters: UserToolParameters;
  code: string;
}

/** Mirrors `user_tools::UserTool`. */
export interface UserTool extends UserToolDraft {
  updatedAtMs: number;
}

/**
 * Scripts written by the model, run in a sandbox without files, network or
 * other tools (`sandbox/`). Everything but `listTools` asks the user in a
 * native dialog that Rust opens, and rejects when they decline. Rust owns the
 * saved tools and checks every value again.
 */
export interface ScriptsApi {
  run(code: string, input: Record<string, unknown>): Promise<string>;
  listTools(): Promise<UserTool[]>;
  saveTool(tool: UserToolDraft, replace: boolean): Promise<void>;
  removeTool(name: string): Promise<void>;
  runTool(name: string, input: Record<string, unknown>): Promise<string>;
}

/** The only settings the model may ask to change. None affects privacy or security. */
export type SettingChange =
  | { key: "voice"; value: string }
  | { key: "weather_city"; value: string }
  | { key: "inactivity_timeout_seconds"; value: number };

export interface SettingsApi {
  /** Saves the change. Ask the user first. Resolves with what changed. */
  change(change: SettingChange): Promise<string>;
}

/** The window for visual content (`hologram.rs`). */
export interface HologramApi {
  /** Rejects while the user is being asked something. */
  show(html: string): Promise<void>;
  close(): Promise<void>;
}

/** Runtime information and services passed to every tool. */
export interface ToolContext {
  os: Os;
  capabilities: readonly Capability[];
  now: () => Date;
  fetch: typeof fetch;
  system: SystemApi;
  computer: ComputerApi;
  vision: VisionApi;
  store: DocumentStore;
  reminders: ReminderApi;
  app: AppApi;
  widgets: WidgetsApi;
  rules: RulesApi;
  web: WebApi;
  files: FilesApi;
  secrets: { get(name: ReadableSecret): Promise<string | null> };
  accounts: AccountsApi;
  messaging: MessagingApi;
  approvals: ApprovalsApi;
  scripts: ScriptsApi;
  hologram: HologramApi;
  settings: SettingsApi;
  /** Names of the tools rules may run (the registry's tools, minus the excluded ones). */
  knownTools: readonly string[];
}

export interface ToolDefinition {
  /** snake_case name exposed to the model. Must be unique. */
  name: string;
  /** English description written for the model. */
  description: string;
  parameters: Extract<JsonSchema, { type: "object" }>;
  /** Operating systems where the tool works. */
  platforms: readonly Os[];
  /** Platform capabilities the tool depends on. All must be present. */
  requires?: readonly Capability[];
  execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

/** Function declaration shape sent to the model. */
export interface ToolDeclaration {
  name: string;
  description: string;
  parameters: ToolDefinition["parameters"];
}

export const ok = (output: string): ToolResult => ({ ok: true, output });

export const fail = (code: ToolErrorCode, error: string): ToolResult => ({
  ok: false,
  code,
  error,
});

/** Maps an exception thrown inside a tool to a failed result. */
export function failureFrom(error: unknown): ToolResult {
  if (error instanceof InvalidInput) return fail("invalid_arguments", error.message);
  return fail("failed", error instanceof Error ? error.message : String(error));
}

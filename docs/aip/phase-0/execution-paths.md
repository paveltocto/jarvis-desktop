# Task 0.2: Execution paths

The AIP names three paths. All three end in `ToolRegistry.execute`, but each one builds context, filters tools, handles errors and reports results differently (AIP D-03: **confirmed**).

## A. Voice (Gemini Live)

1. Rust captures audio and detects the wake word (`src-tauri/src/audio/`), then emits `audio:wake-word`.
2. `App.#bindBackendEvents` ([main.ts](../../../src/main.ts#L900)) → `VoiceController.wakeWordDetected` → `#openSession`.
3. `createGeminiSessionFactory` ([gemini-live.ts](../../../src/voice/gemini-live.ts#L31)) opens the session with:
   - the system instruction from `App.#systemInstruction` ([main.ts](../../../src/main.ts#L753)): memory, profile, goals, protocol names and Google account list;
   - every available tool declaration, plus `googleSearch`.
4. Gemini decides intent, plan and tool calls. `toolCall` messages → `SessionHandlers.onToolCalls` → `VoiceController.#runTools` → `registry.execute` (all calls in parallel).
5. Results go back with `sendToolResponses`. Gemini decides whether the task succeeded and speaks.

## B. Telegram

1. `services/telegram.rs` `spawn_listener` long-polls only while `telegramRemote` is true in the `settings` document and the credentials exist. It accepts private-chat text from the configured chat id, at most 120 s old.
2. It emits `telegram:message` → `App.#onTelegramMessage`, which checks the setting again → `TelegramAgent.receive` (one message at a time).
3. [telegram-agent.ts](../../../src/remote/telegram-agent.ts) runs **its own agent loop**: DeepSeek first, then OpenRouter, through [chat.ts](../../../src/llm/chat.ts); at most 4 tool rounds; 12 history entries kept in memory only.
4. It offers only `REMOTE_TOOLS` and checks the list again before each call (`#run`, line 95).
5. The reply is sent with `ctx.messaging.telegram`, without a confirmation.

## C. Rules engine

- **Phrase rules:** Gemini input transcription → `onInputTranscript` → `App.#onSpeech` → `PhraseMatcher.feed` → `App.#runRule`. They therefore work only while a Gemini session is open.
- **Schedule rules:** Rust `rules::due` (15 s tick) emits `rule:due` → `App.#onRuleDue`. It checks the rule again, **advances `nextRunAtMs` before running**, skips runs more than 2 minutes late, then calls `#runRule`.
- `runRuleAction` ([runner.ts](../../../src/rules/runner.ts)) rejects excluded tools, then calls `registry.execute` with the stored arguments. No model is involved. The result is shown in a window notice and is not stored.

## Comparison

| Aspect         | Voice                               | Telegram                            | Rules                               |
| -------------- | ----------------------------------- | ----------------------------------- | ----------------------------------- |
| Planner        | Gemini Live                         | DeepSeek or OpenRouter, own loop    | None (stored action)                |
| Context        | System instruction with stored data | Short fixed prompt and 12 messages  | None                                |
| Tool filter    | Platform and capabilities           | Plus `REMOTE_TOOLS` allowlist       | Plus `RULE_EXCLUDED_TOOLS` denylist |
| Consent        | Inside each tool or in Rust         | Allowlist avoids tools that need it | Inside each tool or in Rust         |
| Limits         | 100 s session wait                  | 4 rounds, 4000 input characters     | 50 rules, 2-minute grace            |
| Parallelism    | All calls of a message              | Sequential                          | Unbounded across rules              |
| Cancellation   | Closes session; tools continue      | None                                | None                                |
| Record         | None                                | None                                | None (notice only)                  |
| Correlation id | None                                | None                                | None                                |

The remote channel uses an allowlist, but rules use a denylist: a **new tool is rule-eligible by default**.

## Other entry points the AIP does not list

Phase 7 must account for these:

| Entry point             | What it does                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------- |
| Reminders               | Rust emits `reminder:due`; the window shows a notice. Runs no tool.                |
| Vision guardian         | Rust emits `guardian:tick`; the webview captures the screen and sends it to Google |
| Camera gestures         | Start or end a conversation, or mute. Confirm nothing                              |
| Window approvals        | `ApprovalQueue.confirm` calls `approval.run()` directly, outside the registry      |
| Widgets and Settings UI | Call services directly (weather, protocol and rule removal, saved-tool removal)    |

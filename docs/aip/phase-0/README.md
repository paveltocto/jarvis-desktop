# AIP Phase 0: technical audit and baseline

Audit of commit `ee4cfbd`, 2026-11-29. It is read-only: no source, configuration, CSP or capability file was changed. Findings are recorded here and not fixed.

**Method:** static reading of the entry points and their dependencies, searches over the source, license metadata, and the automated checks. The app was not started.

The plan being audited is [AIP_PHASED_PLAN.md](../../AIP_PHASED_PLAN.md).

| Task | Document                                                 |
| ---- | -------------------------------------------------------- |
| 0.1  | [tool-contracts.md](tool-contracts.md)                   |
| 0.2  | [execution-paths.md](execution-paths.md)                 |
| 0.3  | [tasks-scheduler-storage.md](tasks-scheduler-storage.md) |
| 0.4  | [security-audit.md](security-audit.md)                   |
| 0.5  | [baseline.md](baseline.md)                               |
| 0.6  | [inventory.md](inventory.md)                             |
| 0.7  | [matrix.md](matrix.md)                                   |

## Gate

| Criterion                                  | Status      | Evidence                                                                                                 |
| ------------------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------- |
| Matrix available                           | Met         | [matrix.md](matrix.md) (repository documents as the claim source)                                        |
| All entry points and tool paths documented | Met         | [execution-paths.md](execution-paths.md), [tool-contracts.md](tool-contracts.md)                         |
| Security and egress risks inventoried      | Met, static | [security-audit.md](security-audit.md); attack chains not reproduced                                     |
| Build and test baseline known              | Met         | [baseline.md](baseline.md)                                                                               |
| Manual smoke tests on a Mac (task 0.5)     | **Not met** | None run. The plan allows this if recorded; see the [checklist](baseline.md#manual-smoke-tests-on-a-mac) |

**Recommendation:** the four gate criteria are met, so Phase 1 design can start. Task 0.5 stays open until someone runs the smoke tests; at least voice should be run before Phase 1 changes any model call, so there is behaviour to compare against.

## Findings

**Update:** F-01, F-03 and F-05 were addressed after the audit; see [MIGRATION_PLAN section 15](../../MIGRATION_PLAN.md#15-fixes-from-the-aip-phase-0-audit), which also lists what remains. Their text below, and the other audit documents, describe commit `ee4cfbd`. The fixes are not verified in the running app.

Severity reflects impact if the described path is taken. All come from static analysis unless stated.

### High

- **F-01: Rule confirmation hides the arguments.** The question shows name, trigger and tool only ([main.ts](../../../src/main.ts#L449)), and so does the Settings list. 28 tools are rule-eligible, including ones that send data out without asking. A model-chosen payload can run repeatedly after one click.
- **F-02: Data can leave without any confirmation.** `openrouter_agent`, `browser_control`, `show_hologram open_url` and `youtube_video` send model-chosen text; file and mail reads, `screen_vision` and `check_now` also ask nothing. Together they allow exfiltration through prompt injection. Partly documented in MIGRATION_PLAN sections 11 and 13.
- **F-03: Persistent prompt injection.** Memory, profile, goals and protocols are written without confirmation. Memory, profile, goals and protocol names enter later system instructions, and `activate_protocol` tells the model to follow the stored text.

### Medium

- **F-04: Rule exclusions differ from the documentation.** `computer_settings`, `list_apps` and `window_control` are rule-eligible, although MIGRATION_PLAN section 12 says its new tools cannot be run by rules, and `CLAUDE.md` says to exclude actions such as closing a window. Closing still asks in Rust; volume and mute changes do not. The guard test omits these three, so this may be intended and the documents wrong.
- **F-05: The audit trail is mostly missing.** No logger is initialized, so all 12 `log::` calls are discarded, including "file change allowed" ([commands.rs](../../../src-tauri/src/commands.rs#L380)) and scheduler errors. `actions.log` records only `with_consent` approvals: not file changes, window approvals, refusals, tool runs or results. It stores scripts, messages and phone numbers in plain text and is never rotated.
- **F-06: The webview can change the Telegram destination.** `secret_set` accepts `telegram_chat_id` and `telegram_bot_token`, and `data_write` can enable `telegramRemote`. No model tool does this, but the comment that the webview cannot send to another chat is wrong. It would matter if the webview were compromised.
- **F-07: Several confirmations exist only in the webview.** This covers messages, calendar changes, camera, screen watching, settings, rules and quitting. A central policy and approval engine (AIP Phase 4) cannot rely on these.
- **F-08: `googleSearch` bypasses the registry.** It runs inside Gemini, so no registry-based policy or audit can see it.
- **F-09: A QuickJS script can keep a CPU core busy** until JARVIS quits, and blocks later scripts. Documented; confirms AIP D-07.
- **F-10: Licensing blocks commercial distribution.** The wake-word model is CC BY-NC-SA 4.0. There is no project `LICENSE`, and the notices for Tesseract data and the openWakeWord feature models need checking.
- **F-12: No central argument validation.** The registry checks only that required names are present. AIP Phase 2 plan validation needs full schema checks.
- **F-16: The AIP phase order has a dependency gap** (planning risk). See the first Phase 1 input below.

### Low and informational

- **F-11: Reminders can be lost.** They are removed from disk before the event is delivered, with no acknowledgement.
- **F-13: Writes are atomic but not durable.** There is no `fsync`, backup or schema version.
- **F-14: Documentation is stale.** The clippy failure in MIGRATION_PLAN section 10 no longer occurs. `TESTING_ON_MAC.md` is titled as phase 1 only but covers phases 1 to 6.
- **F-15: Benchmark hardware differs.** The AIP names an M3 with 24 GB; this machine is an M3 Pro with 36 GB. Memory results here do not prove the 24 GB target.

## Inputs for Phase 1

1. **Gemini Live does not fit a text `LLMProvider`.** It is one speech-to-speech session that also picks the tools. A text interface can cover `llm/chat.ts` (OpenRouter, DeepSeek, new Ollama) and perhaps picture description. Local STT and TTS come only in AIP Phase 8, so Phase 2 task 2.8 cannot move voice flows through the orchestrator without a defined bridge. Decide this in ADR-002 and ADR-003. The Phase 1 gate "no direct SDK use in domain modules" should state that the Live session is a voice adapter.
2. **Where the provider and orchestrator run.** The webview CSP does not allow Ollama, and a webview request would also be subject to Ollama's origin checks (not tested). macOS throttles hidden-window timers, and the repository puts long-running work in Rust. Decide Rust or TypeScript before writing the interface.
3. **`Local Only` is wider than the text model.** Audio, vision, `googleSearch`, Telegram, wttr.in and every web tool leave the machine. Define whether the mode covers inference only or all egress, and test it in Rust as well as under the CSP.
4. **Reuse:** `src/llm/chat.ts` already defines messages, tool calls and a timeout in the OpenAI format. It lacks streaming, cancellation, health and structured output.
5. **Fix first:** F-01, F-03 and F-05 are small, independent changes that lower risk before any autonomy work (since addressed, see above). F-02 needs the Phase 4 data policy, or an interim confirmation.

## Open items for the owner

- Run the [manual smoke tests](baseline.md#manual-smoke-tests-on-a-mac) and record the results.
- Say whether F-04 is a code defect or a documentation defect.
- Confirm the benchmark hardware (F-15).
- Decide whether commercial distribution is intended (F-10).
- Add the AIP v1.0 HTML if the matrix should also be checked against it.

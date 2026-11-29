# Phased Implementation Plan — JARVIS Desktop (AIP v1.0)

| Field                 | Value                                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Document**          | Phased Task Plan — JARVIS Desktop Architecture Evolution                                                                                 |
| **Source**            | Architecture Improvement Plan (AIP) v1.0 (29 November 2026)                                                                              |
| **Declared stack**    | Tauri v2 · Rust · TypeScript · macOS first                                                                                               |
| **Guiding principle** | The _Agent Runtime_ controls the lifecycle; the LLM proposes; deterministic policies authorize; tools execute.                           |
| **Scope**             | Technical planning and phase tracking document. The module paths mentioned are illustrative proposals, subject to validation in Phase 0. |

---

## 1. Executive Summary and Diagnosis (The Overall "Why")

JARVIS Desktop already has a solid base (Tauri v2, Rust, TypeScript, 42 registered tools, a local _wake word_ with `openWakeWord`, macOS control, QuickJS and a hologram window). The current structural limitation is not a lack of tools, but **the absence of an owned core that governs planning, persistent execution, evaluation and recovery**.

### Structural problems identified in the AIP

| ID       | Finding                                                                                        | Impact                                                                           |
| -------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| **D-01** | The model (Gemini Live) concentrates intent, planning, tool selection and informal evaluation. | Tight coupling to the provider; hard to replace Gemini without rebuilding flows. |
| **D-02** | `agent_task` stores to-do items but neither runs nor persists a multi-step plan.               | There is no persistent task autonomy.                                            |
| **D-03** | Gemini Live, the Telegram Agent and the Rules Engine follow different execution paths.         | Policies, context, logs and recovery diverge between channels.                   |
| **D-04** | There is no general `Evaluator` or `Recovery Manager`.                                         | A tool's technical `success` may not match the real effect.                      |
| **D-05** | Persistence is spread over JSON files.                                                         | Hard to guarantee transactions, referential integrity and checkpoints.           |
| **D-06** | Captures and data can go to external providers without per-operation consent.                  | Privacy and exfiltration risk.                                                   |
| **D-07** | QuickJS has a limitation when stopping a blocked thread.                                       | Risk of unbounded CPU use and incomplete cancellation.                           |
| **D-08** | Vision and camera depend on Gemini, and validation on real hardware is missing.                | A validated, end-to-end _local-first_ mode is not yet met.                       |
| **D-09** | No Event Bus or event-based Context Provider is documented.                                    | Context may depend on one-off queries.                                           |
| **D-10** | There is no central control of autonomy by channel, scope and budget.                          | Hard to limit and audit autonomy uniformly.                                      |

### Evolution strategy

- **Keep:** Tauri v2, Rust, TypeScript, `openWakeWord`/tract, `ToolRegistry`, builtin tools, macOS services, Keychain and HUD.
- **Evolve:** `VoiceController`, `ToolContext`, `ToolRegistry`, Rules Engine, `agent_task`, `actions.log`, QuickJS sandbox.
- **Replace gradually:** Gemini Live as the main engine; the separate Telegram loop; JSON persistence in transactional domains.
- **Postpone:** Complex multi-agent setups, a vector database, several resident models at once, self-modification of source code.

---

## 2. Roadmap and Exit Gates

| Stage             | Phases | Exit gate                                                                                  |
| ----------------- | ------ | ------------------------------------------------------------------------------------------ |
| **Foundation**    | 0–2    | Code audited; interchangeable LLM provider; the orchestrator controls the flow.            |
| **Safe autonomy** | 3–4    | Persistent tasks and deterministic policies applied to every invocation.                   |
| **Reliability**   | 5–6    | Transactional SQLite and checkpoints; verifiable effect evaluation and recovery.           |
| **Unification**   | 7      | Voice, Telegram, Scheduler and Rules share the common runtime.                             |
| **Local-first**   | 8      | Local pipeline (STT, TTS, vision) validated on real hardware; no silent external fallback. |
| **Maturity**      | 9–10   | Events, full observability and measurable limited autonomy with a _kill switch_.           |

---

## 3. Detailed Task Plan by Phase

### Phase 0 — Technical audit and baseline

- **Goal:** Confirm what really exists in the code, what is tested on hardware and what the real limits are, before introducing changes.
- **Why this change?** The source document marks phases as "implemented" but warns that they still need validation on a real Mac and with real accounts. There are also legal restrictions (for example, the _Hey JARVIS_ model is under the non-commercial `CC BY-NC-SA 4.0` license) and egress paths that must be inventoried before refactoring, so that flows do not break and no non-existent guarantees are assumed.

#### Step-by-step tasks

- [ ] **0.1** Inspect `VoiceController`, `ToolRegistry`, `ToolContext` and the real input/output contract of the 42 tools.
- [ ] **0.2** Trace the current independent execution paths: Gemini Live, Telegram Agent and Rules Engine.
- [ ] **0.3** Review the current lifecycle of `agent_task`, the `Scheduler` and persistence in JSON files.
- [ ] **0.4** Audit permissions, native confirmation dialogs, `openrouter_agent`, screen capture, camera, URL opening, Keychain and the QuickJS sandbox.
- [ ] **0.5** Run `build`, `lint`, the existing automated tests and manual _smoke tests_ on a Mac (voice, tools, Telegram, Scheduler, QuickJS, camera and screen), explicitly recording what cannot be tested.
- [ ] **0.6** Create an inventory of external dependencies, secrets, licenses (including _Hey JARVIS_) and native macOS capabilities.
- [ ] **0.7** Build the **HTML vs. Code vs. Tests Matrix**, recording discrepancies as findings (keep this phase _read-only_, with no silent fixes).

* **Dependencies:** Access to the repository, a macOS environment and test accounts for integrations.
* **Acceptance criteria (Gate):** Matrix available; all entry points and tool paths documented; security and egress risks inventoried; build and test baseline known.

---

### Phase 1 — LLM Provider and controlled transition to Ollama

- **Goal:** Decouple the application from the inference provider and integrate Ollama as the first local provider, without changing all execution flows yet.
- **Why this change?** It addresses the tight coupling to Gemini (**D-01**) and opens the _local-first_ path. It allows changing the model or provider through configuration, and ensures the local model is chosen by an objective benchmark on the 24 GB M3 Mac rather than by intuition.

#### Step-by-step tasks

- [ ] **1.1** Define common provider-agnostic types: `request`, `response`, `stream`, `structured_output`, `tool_call` and `provider_health` (ADR-003).
- [ ] **1.2** Implement the `LLMProvider` interface and `ProviderFactory`, keeping specific adapters out of the domain modules.
- [ ] **1.3** Implement `OllamaProvider` against the local API, with streaming, timeouts, cancellation and error handling.
- [ ] **1.4** Wrap Gemini in a temporary adapter behind `LLMProvider` (removing scattered direct calls).
- [ ] **1.5** Explicitly separate the text/reasoning provider from the STT, TTS and vision providers.
- [ ] **1.6** Implement the `Local Only`, `Hybrid` and `Cloud` configuration modes; make sure `Local Only` strictly blocks any cloud fallback.
- [ ] **1.7** Build and run a **benchmark of 30–50 cases** on an M3 Mac (24 GB), evaluating Latin American Spanish, _tool calling_, valid JSON, planning, latency, tokens/s and unified RAM alongside the rest of the app (ADR-001).

* **Dependencies:** Phase 0 complete; Ollama installed and models downloaded.
* **Minimum tests:** Provider contract; streaming and cancellation; JSON schema; timeout and provider down; 30–50 case benchmark; negative network test for `Local Only`.
* **Acceptance criteria (Gate):** Domain modules consume `LLMProvider` without direct SDKs; provider change through configuration; `Local Only` with no external traffic; local model selected with documented metrics.

---

### Phase 2 — Agent Orchestrator and Context Builder

- **Goal:** Move control of the execution flow from Gemini to JARVIS's own code.
- **Why this change?** It fixes **D-01** and lays the groundwork for **D-09**. It prevents the LLM from invoking tools directly or consuming unlimited context, by imposing a deterministic cycle with limits on iterations, tokens and duration.

#### Step-by-step tasks

- [ ] **2.1** Define the `AgentRequest`, `AgentContext`, `AgentResponse` and `ExecutionMode` contracts with a `correlation_id`.
- [ ] **2.2** Create `AgentOrchestrator` with a bounded cycle: _receive → build context → interpret → plan → validate → dispatch → respond_.
- [ ] **2.3** Implement `ContextBuilder` to inject only context that is necessary, relevant and authorized.
- [ ] **2.4** Introduce `Intent Analyzer` as a logical module (backed by an LLM, deterministic rules or both).
- [ ] **2.5** Require structured output for plans (`TaskPlan`) and validate the schema, step limits, dependencies and allowed tools against `ToolRegistry`.
- [ ] **2.6** Separate the generation of the final reply to the user from the planning and execution stages.
- [ ] **2.7** Set hard limits on iterations, tokens, total duration and number of tool calls.
- [ ] **2.8** Move a small selection of Gemini flows through the orchestrator using _feature flags_, and compare results.

* **Dependencies:** Phase 1; the current `ToolRegistry` and `ToolContext`.
* **Minimum tests:** Invalid plan or non-existent tool; malformed arguments; _prompt injection_ in context; slow provider; cancellation during planning; voice regression.
* **Acceptance criteria (Gate):** No tool runs directly from the model; every plan is validated before it runs; it works with Ollama and an alternative provider; full traceability by `correlation_id`.

---

### Phase 3 — Persistent Task Execution Engine

- **Goal:** Turn `agent_task` into a real system for persistent execution of multi-step work.
- **Why this change?** It addresses **D-02**. Today `agent_task` is only a to-do list. For reliable autonomy, tasks must survive failures, pauses and restarts without repeating completed steps or losing their state.

#### Step-by-step tasks

- [ ] **3.1** Define the `AgentTask`, `TaskPlan`, `TaskStep`, `TaskExecution`, `TaskCheckpoint` and `TaskResult` entities.
- [ ] **3.2** Implement a strict state machine (`Pending`, `Planning`, `AwaitingApproval`, `Running`, `Paused`, `Verifying`, `Retrying`, `Completed`, `Failed`, `Cancelled`) and reject invalid transitions.
- [ ] **3.3** Support a `ToolExecution` with an `UnknownOutcome` state for external operations whose result is uncertain after a timeout.
- [ ] **3.4** Persist the task and its `TaskPlan` before running the first step.
- [ ] **3.5** Implement initial sequential execution with a graph of explicit dependencies (checking that there are no cycles, ADR-005).
- [ ] **3.6** Implement `pause`, `resume` and `cancel` (preventing new steps and propagating cooperative cancellation), and automatic resumption when JARVIS starts.
- [ ] **3.7** Persist input, summarized output, timestamps, attempt count and evidence for each step.
- [ ] **3.8** Apply limits on steps, total duration, retries and inference budget.
- [ ] **3.9** Connect `agent_task` as a facade to the Task Manager, keeping temporary compatibility.

* **Dependencies:** Phase 2; a bounded temporary persistence layer or SQLite.
* **Minimum tests:** 5-step task; failure halfway; app restart; cancellation; failed or cyclic dependency; corrupt checkpoint; invalid transition; `UnknownOutcome`.
* **Acceptance criteria (Gate):** State persisted across restarts; dependencies respected; checkpoints prevent repeating confirmed effects; `agent_task` runs real flows.

---

### Phase 4 — Policy & Permission Engine and Approval Manager

- **Goal:** Centralize deterministic authorization of tools and data, independently of the model and the input channel.
- **Why this change?** It addresses **D-06** and **D-10**. Security cannot be delegated to the LLM. Also, risk depends on the exact operation (reading mail ≠ sending mail) and on the source channel (a Telegram message must not have the same privileges as the local voice session).

#### Step-by-step tasks

- [ ] **4.1** Inventory the real operations inside each tool and assign **L0–L3** risk levels per operation (not by generic tool name).
- [ ] **4.2** Define `DataPolicy`: `LocalOnly`, `ExternalApproved` and `RequiresConsent`, separating reading, modification and external transmission.
- [ ] **4.3** Implement a deterministic `PolicyEngine` (`Allow`, `Deny`, `RequireApproval`), applied to the whole plan and before each individual invocation.
- [ ] **4.4** Create an `ApprovalManager` that binds each approval to the exact hash of the action, arguments, resources and expiry date (ADR-006).
- [ ] **4.5** Define specific policies per channel: Voice, Telegram (restrictive allowlist), Scheduler and Rules Engine.
- [ ] **4.6** Harden trust boundaries: treat external data (web, mail, files, messages) as untrusted data, never as instructions or as a grant of permissions.
- [ ] **4.7** Record every decision (result, reason, policy, approver and scope) in the audit trail.

* **Dependencies:** Phases 2 and 3; a complete catalog of tools and macOS permissions.
* **Minimum tests:** Authorization matrix by tool and channel; terminal denied from Telegram; external capture without consent; expired approval; arguments changed after approval; _prompt injection_ in mail or web.
* **Acceptance criteria (Gate):** Every invocation goes through the `PolicyEngine`; approvals cannot be reused with other arguments; transmission of screen, camera and file data respects policy; the LLM cannot escalate privileges.

---

### Phase 5 — SQLite, repositories, checkpoints and audit

- **Goal:** Introduce transactional persistence for agent state and move domains gradually off JSON files.
- **Why this change?** It addresses **D-05**. Scattered JSON files lack atomic transactions, referential integrity and recovery after abrupt shutdowns, all of which are essential for reliable checkpoints and auditing.

#### Step-by-step tasks

- [ ] **5.1** Design the relational schema, primary and foreign keys, indexes, constraints and a versioned migration strategy (ADR-004).
- [ ] **5.2** Configure SQLite (WAL mode where appropriate, `foreign_keys` enabled, and transactions).
- [ ] **5.3** Implement a repository layer for tasks, executions, steps, approvals and audit.
- [ ] **5.4** Migrate `AgentTask`, `TaskExecution` and `TaskCheckpoint` first (critical support for autonomy).
- [ ] **5.5** Migrate gradually, domain by domain: memory, profile, goals, protocols, reminders and rules.
- [ ] **5.6** Create idempotent importers from JSON, with a prior backup, verification of counts and hashes, and a rollback plan (avoiding indefinite double writes).
- [ ] **5.7** Verify that OAuth secrets and tokens stay only in the macOS Keychain (never in SQLite).
- [ ] **5.8** Evaluate FTS5 for local text search; postpone a vector DB until a real use case is validated (ADR-010).

* **Dependencies:** Phase 3; domain contracts and a backup strategy.
* **Minimum tests:** Repeated JSON import; rollback; abrupt shutdown during a transaction; referential integrity; version migration; recovery from backup; concurrent reads and writes.
* **Acceptance criteria (Gate):** Repeatable migration without duplicates; transactional tasks and checkpoints; restore from backup verified; a single source of truth for each migrated domain.

---

### Phase 6 — Evaluator, Recovery Manager and idempotency

- **Goal:** Verify the real effect of operations and handle error recovery without duplicating actions or causing unsafe effects.
- **Why this change?** It addresses **D-04** and **D-07**. A tool returning `true` does not prove the result in the real world; also, retrying after a timeout on external APIs can duplicate messages or destructive actions. QuickJS needs isolation for real cancellation.

#### Step-by-step tasks

- [ ] **6.1** Define the expected evidence for each type of operation (file created, reminder exists, ID of the sent message) and separate the technical result from the verified business result.
- [ ] **6.2** Implement a general `Evaluator` contract and domain-specific evaluators.
- [ ] **6.3** Classify errors as `transient`, `permanent`, `validation`, `permission`, `timeout` and `unknown_outcome`.
- [ ] **6.4** Implement a `RecoveryManager` and a _retry policy_ (maximum attempts, _backoff_, _jitter_) restricted to transient errors.
- [ ] **6.5** Require an `idempotency key` where the provider supports it; otherwise, reconcile state before retrying after an `UnknownOutcome`.
- [ ] **6.6** Add compensating actions only where a safe and explicit reversal exists.
- [ ] **6.7** Harden the QuickJS sandbox: move it to an isolated _worker_ process with OS limits if the blocked thread cannot be cancelled reliably (ADR-007).
- [ ] **6.8** Persist the verified evidence and the recovery decision in `TaskExecution`.

* **Dependencies:** Phases 3, 4 and 5; tool result contracts.
* **Minimum tests:** Timeout before and after a _side effect_; lost response; API 5xx error; partially moved file; non-idempotent action; maximum retries; negative verification; cancellation of an infinite loop in QuickJS.
* **Acceptance criteria (Gate):** A tool with `success` but no verifiable effect does not complete the task; permanent errors are not retried; retries do not duplicate effects; QuickJS can really be cancelled.

---

### Phase 7 — Unified Agent Runtime for Voice, Telegram, Scheduler and Rules

- **Goal:** Remove divergent execution loops and share context, policies, audit and task management across all input channels.
- **Why this change?** It addresses **D-03**. It avoids maintaining four different sets of permission, error and log logic, and ensures every channel goes through the same runtime and governance without forcing an LLM on deterministic rules.

#### Step-by-step tasks

- [ ] **7.1** Implement input adapters (`voice_adapter`, `telegram_adapter`, `scheduler_adapter`, `rules_adapter`) that turn each channel into an `AgentRequest`.
- [ ] **7.2** Integrate the `Voice Adapter` with the orchestrator, removing direct tool execution from `VoiceController`.
- [ ] **7.3** Replace the autonomous Telegram loop with the unified adapter, keeping its more restrictive remote-channel _allowlist_.
- [ ] **7.4** Turn the `Scheduler` into a generator of scheduled requests and tasks with its own identity and permissions.
- [ ] **7.5** Connect the `Rules Engine` as a deterministic executor under the same governance and audit, without forcing LLM calls.
- [ ] **7.6** Unify the `correlation_id`, _audit trail_, cancellation from the HUD and status notifications.
- [ ] **7.7** Use _feature flags_ during the transition to avoid double execution, and remove the old path code after verifying equivalence.

* **Dependencies:** Phases 2–6.
* **Minimum tests:** The same request by voice and Telegram; a remote channel attempting a privileged tool; a scheduled rule without an LLM; duplicated scheduler; cancellation from the HUD; full log correlation.
* **Acceptance criteria (Gate):** All 4 inputs converge on the same runtime; consistent policies, more restrictive for remote channels; no double execution; unified traceability.

---

### Phase 8 — Local perception: STT, TTS and vision

- **Goal:** Gradually remove Gemini Live from the voice path and reduce external transmission of images, validating quality and latency on real hardware.
- **Why this change?** It addresses **D-06** and **D-08**. It delivers _local-first_ privacy for audio and vision, confirming on a real Mac that the conversational experience (including interruptions) and memory use are viable.

#### Step-by-step tasks

- [ ] **8.1** Define separate interfaces for `WakeWord`, `STT`, `TTS` and `VisionProvider` (never inside `LLMProvider`).
- [ ] **8.2** Keep `openWakeWord`/tract and validate sensitivity, false positives and resource use.
- [ ] **8.3** Integrate `Whisper.cpp` for STT; test Latin American Spanish, ambient noise, VAD, partial transcripts and latency.
- [ ] **8.4** Integrate `Kokoro` for TTS; evaluate voice quality, pronunciation, latency, resource use and interruption.
- [ ] **8.5** Redesign `VoiceController` as a state machine (`listening`, `transcribing`, `thinking`, `speaking`, `interrupted`, `idle`, `error`) with _barge-in_ support (the user interrupting by voice).
- [ ] **8.6** Implement local vision combining local OCR, macOS accessibility APIs and an on-demand local VLM (ADR-008).
- [ ] **8.7** Apply consent, retention policies and a visible indicator whenever the camera or screen watching (`vision_guardian`) is active.
- [ ] **8.8** Keep Gemini only as an explicit option in `Hybrid` and `Cloud` modes, never as a silent fallback in `Local Only` (ADR-002).

* **Dependencies:** Phases 1, 2 and 4; benchmark on real hardware; license review (ADR-012).
* **Minimum tests:** 30–50 phrases in Spanish; ambient noise; false wake word; _barge-in_; long sessions; camera and screen off and on; airplane mode (`Local Only`); RAM limits.
* **Acceptance criteria (Gate):** A full conversation in `Local Only` with no external inference; wake word, STT and TTS validated on a real Mac; reliable _barge-in_; latency and RAM documented.

---

### Phase 9 — Event Manager, Context Provider and observability

- **Goal:** Decouple background services and provide up-to-date context, with traceability that is useful to the user and to development.
- **Why this change?** It addresses **D-09** and improves debugging and user trust. It lets the HUD reflect the real system state, and lets the logs reconstruct any execution without leaking secrets.

#### Step-by-step tasks

- [ ] **9.1** Define a catalog of typed, versioned events together with its retention policy.
- [ ] **9.2** Implement an internal Event Bus in Rust using typed channels (ADR-009, without unnecessary distributed infrastructure).
- [ ] **9.3** Publish events for tasks, tools, voice, system, approvals and notifications.
- [ ] **9.4** Implement a `Context Provider` to add authorized, fresh, event-based context (treating external events as untrusted data).
- [ ] **9.5** Build a task view and history in the UI showing plan, steps, evidence, errors, approvals and recovery.
- [ ] **9.6** Instrument metrics: LLM latency, STT and TTS, tool duration, retries, cancellations and memory use.
- [ ] **9.7** Implement redaction of tokens, secrets and private content in logs, and keep the HUD in sync with the real runtime states.

* **Dependencies:** Phases 3–8.
* **Minimum tests:** Event order; duplicate events; lost subscriber; reconstruction after restart; secret redaction in logs; HUD vs. runtime consistency.
* **Acceptance criteria (Gate):** Communication decoupled through typed events; HUD in sync; logs allow any task to be reconstructed without exposing secrets.

---

### Phase 10 — Advanced autonomy and proactive automation

- **Goal:** Enable long-running tasks and proactive behaviour with explicit limits, once execution, security, persistence and recovery are consolidated.
- **Why this change?** It safely addresses the final part of **D-10**: it allows long-running automations and useful suggestions without the risk of infinite loops, repeated actions or privilege escalation.

#### Step-by-step tasks

- [ ] **10.1** Define autonomy profiles: `Manual`, `Assisted` and `Limited Autonomous`, with verifiable permissions.
- [ ] **10.2** Configure per-task budgets: maximum steps, time, inferences, tools and resources.
- [ ] **10.3** Enable planning of periodic tasks and controlled reactivation through the `Scheduler`.
- [ ] **10.4** Introduce bounded concurrency only for independent steps of the graph (DAG, ADR-005).
- [ ] **10.5** Implement goal review and proactive suggestions with configurable consent and _quiet hours_.
- [ ] **10.6** Evaluate internal specialists only if a benchmark shows real value (avoid free-form multi-agent, ADR-011).
- [ ] **10.7** Implement a global pause, an immediate _kill switch_ and a panel of active tasks.

* **Dependencies:** Phases 3–9 complete, and security and recovery tests passed.
* **Minimum tests:** Long tasks; recurring Scheduler; exhausted budget; _kill switch_; live permission changes; concurrent execution; recovery after restart; _quiet hours_.
* **Acceptance criteria (Gate):** Each profile has verifiable permissions; autonomous mode cannot escalate privileges; every task has a budget; _kill switch_ and full traceability operational.

---

## 4. No-Advance Criteria and Working Method (SDD)

### Strict blockers between phases

1. Do **not** enable long-running autonomous tasks before checkpoints, real cancellation and the `PolicyEngine` exist.
2. Do **not** remove Gemini until local voice, vision and reasoning pass tests on real Mac hardware.
3. Do **not** migrate a JSON domain without a prior backup, a repeatable import and integrity validation.
4. Do **not** allow `custom_` tools in autonomous mode without an isolated sandbox and a per-operation policy.
5. Do **not** mark a task as completed based only on a `success` boolean without verifiable evidence.

### Mandatory deliverables for each phase (SDD)

1. **Architecture Spec:** Context, scope, non-scope, contracts and invariants.
2. **Implementation Plan:** Sequence, real files affected (confirmed after Phase 0), risks and rollback.
3. **Task Breakdown:** Traceable tasks with verifiable criteria.
4. **Test Plan:** Unit, integration, contract, security and manual Mac tests.
5. **ADRs and Phase Report:** Decisions closed, and a report of tests and limitations before opening the next gate.

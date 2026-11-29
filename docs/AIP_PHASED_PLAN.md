# Plan de Implementación por Fases — JARVIS Desktop (AIP v1.0)

| Campo | Valor |
| --- | --- |
| **Documento** | Plan de Tareas por Fases — Evolución de Arquitectura JARVIS Desktop |
| **Fuente base** | Architecture Improvement Plan (AIP) v1.0 (29 de noviembre de 2026) |
| **Stack declarado** | Tauri v2 · Rust · TypeScript · macOS primero |
| **Principio rector** | El *Agent Runtime* controla el ciclo de vida; el LLM propone; las políticas deterministas autorizan; las herramientas ejecutan. |
| **Alcance** | Documento de planificación técnica y seguimiento por fases. Las rutas de módulos mencionadas son propuestas ilustrativas sujetas a validación en la Fase 0. |

---

## 1. Resumen Ejecutivo y Diagnóstico (El "Porqué" Global)

JARVIS Desktop ya posee una base sólida (Tauri v2, Rust, TypeScript, 42 herramientas registradas, *wake word* local con `openWakeWord`, control de macOS, QuickJS y ventana holográfica). La limitación estructural actual no es la falta de herramientas, sino **la ausencia de un núcleo propio que gobierne la planificación, ejecución persistente, evaluación y recuperación**.

### Problemas estructurales detectados en el AIP

| ID | Hallazgo | Impacto |
| --- | --- | --- |
| **D-01** | El modelo (Gemini Live) concentra intención, planificación, selección de tools y evaluación informal. | Alto acoplamiento al proveedor; difícil sustituir Gemini sin rehacer flujos. |
| **D-02** | `agent_task` almacena pendientes pero no ejecuta ni persiste un plan multi-paso. | No existe autonomía persistente de tareas. |
| **D-03** | Gemini Live, Telegram Agent y Rules Engine siguen caminos de ejecución distintos. | Políticas, contexto, logs y recuperación divergen entre canales. |
| **D-04** | No existe `Evaluator` general ni `Recovery Manager`. | El `success` técnico de una tool puede no equivaler al efecto real. |
| **D-05** | Persistencia distribuida en archivos JSON. | Difícil garantizar transacciones, integridad referencial y checkpoints. |
| **D-06** | Capturas y datos pueden salir a proveedores externos sin consentimiento por operación. | Riesgo de privacidad y exfiltración. |
| **D-07** | QuickJS tiene limitación para detener un hilo bloqueado. | Riesgo de consumo indefinido de CPU y cancelación incompleta. |
| **D-08** | Visión/cámara dependen de Gemini y falta validación en hardware real. | No cumple aún un modo *local-first* integral validado. |
| **D-09** | No se documenta un Event Bus o Context Provider basado en eventos. | El contexto puede depender de consultas puntuales. |
| **D-10** | No existe control central de autonomía por canal, alcance y presupuesto. | Difícil limitar y auditar la autonomía de manera uniforme. |

### Estrategia de evolución

* **Conservar:** Tauri v2, Rust, TypeScript, `openWakeWord`/tract, `ToolRegistry`, herramientas builtin, servicios macOS, Keychain y HUD.
* **Evolucionar:** `VoiceController`, `ToolContext`, `ToolRegistry`, Rules Engine, `agent_task`, `actions.log`, sandbox QuickJS.
* **Reemplazar gradualmente:** Gemini Live como motor principal; loop independiente de Telegram; persistencia JSON en dominios transaccionales.
* **Posponer:** Multi-agente complejo, base de datos vectorial, múltiples modelos residentes simultáneos, auto-modificación de código fuente.

---

## 2. Roadmap y Gates de Salida

| Tramo | Fases | Gate de salida |
| --- | --- | --- |
| **Fundación** | 0–2 | Código auditado; proveedor LLM intercambiable; orquestador controla el flujo. |
| **Autonomía segura** | 3–4 | Tareas persistentes y políticas deterministas aplicadas a todas las invocaciones. |
| **Confiabilidad** | 5–6 | SQLite/checkpoints transaccionales; evaluación de efectos y recuperación verificables. |
| **Unificación** | 7 | Voz, Telegram, Scheduler y Rules comparten el runtime común. |
| **Local-first** | 8 | Pipeline local (STT/TTS/visión) validado en hardware real; cero fallback externo silencioso. |
| **Madurez** | 9–10 | Eventos, observabilidad completa y autonomía limitada medible con *kill switch*. |

---

## 3. Plan Detallado de Tareas por Fases

### Fase 0 — Auditoría técnica y línea base

* **Objetivo:** Confirmar qué existe realmente en el código, qué está probado en hardware y cuáles son los límites reales antes de introducir cambios.
* **¿Por qué este cambio?** El documento fuente marca fases como «implementadas» pero advierte que falta validarlas en un Mac real y con cuentas reales. Además, hay restricciones legales (ej. modelo *Hey JARVIS* bajo licencia `CC BY-NC-SA 4.0` no comercial) y rutas de egress que deben inventariarse antes de refactorizar para no romper flujos ni asumir garantías inexistentes.

#### Tareas paso a paso
- [ ] **0.1** Inspeccionar `VoiceController`, `ToolRegistry`, `ToolContext` y el contrato real de entrada/salida de las 42 herramientas.
- [ ] **0.2** Trazar los caminos de ejecución independientes actuales: Gemini Live, Telegram Agent y Rules Engine.
- [ ] **0.3** Revisar el ciclo de vida actual de `agent_task`, `Scheduler` y la persistencia en archivos JSON.
- [ ] **0.4** Auditar permisos, diálogos nativos de confirmación, `openrouter_agent`, captura de pantalla, cámara, apertura de URLs, Keychain y sandbox QuickJS.
- [ ] **0.5** Ejecutar `build`, `lint`, tests automatizados existentes y *smoke tests* manuales en Mac (voz, tools, Telegram, Scheduler, QuickJS, cámara/pantalla), registrando explícitamente lo que no pueda probarse.
- [ ] **0.6** Crear inventario de dependencias externas, secretos, licencias (incluyendo *Hey JARVIS*) y capacidades nativas de macOS.
- [ ] **0.7** Construir la **Matriz HTML vs. Código vs. Pruebas** documentando discrepancias como hallazgos (mantener esta fase *read-only*, sin correcciones silenciosas).

* **Dependencias:** Acceso al repositorio, entorno macOS y cuentas de prueba para integraciones.
* **Criterios de aceptación (Gate):** Matriz disponible; todos los puntos de entrada y rutas de tools documentados; riesgos de seguridad/egress inventariados; línea base de build y pruebas conocida.

---

### Fase 1 — LLM Provider y transición controlada a Ollama

* **Objetivo:** Desacoplar la aplicación del proveedor de inferencia e integrar Ollama como primer proveedor local sin alterar todavía todos los flujos de ejecución.
* **¿Por qué este cambio?** Resuelve el alto acoplamiento con Gemini (**D-01**) y habilita la ruta *local-first*. Permite cambiar de modelo o proveedor mediante configuración y garantiza elegir el modelo local mediante un benchmark objetivo en el Mac M3 de 24 GB en lugar de hacerlo por intuición.

#### Tareas paso a paso
- [ ] **1.1** Definir tipos comunes agnósticos al proveedor: `request`, `response`, `stream`, `structured_output`, `tool_call` y `provider_health` (ADR-003).
- [ ] **1.2** Implementar la interfaz `LLMProvider` y `ProviderFactory`, manteniendo los adaptadores específicos fuera de los módulos de dominio.
- [ ] **1.3** Implementar `OllamaProvider` contra la API local, soportando streaming, timeouts, cancelación y manejo de errores.
- [ ] **1.4** Encapsular Gemini en un adaptador temporal detrás de `LLMProvider` (eliminando llamadas directas dispersas).
- [ ] **1.5** Separar explícitamente el proveedor de texto/razonamiento de los proveedores de STT, TTS y visión.
- [ ] **1.6** Implementar modos de configuración `Local Only`, `Hybrid` y `Cloud`; asegurar que `Local Only` bloquee estrictamente cualquier fallback a la nube.
- [ ] **1.7** Construir y ejecutar un **benchmark de 30–50 casos** en Mac M3 (24 GB) evaluando español latinoamericano, *tool calling*, JSON válido, planificación, latencia, tokens/s y RAM unificada junto al resto de la app (ADR-001).

* **Dependencias:** Fase 0 completa; Ollama instalado y modelos descargados.
* **Pruebas mínimas:** Contrato de provider; streaming/cancelación; JSON schema; timeout y proveedor caído; benchmark 30–50 casos; prueba negativa de red para `Local Only`.
* **Criterios de aceptación (Gate):** Módulos de dominio consumen `LLMProvider` sin SDKs directos; cambio de proveedor por configuración; `Local Only` sin tráfico externo; modelo local seleccionado con métricas documentadas.

---

### Fase 2 — Agent Orchestrator y Context Builder

* **Objetivo:** Trasladar el control del flujo de ejecución desde Gemini al código propio de JARVIS.
* **¿Por qué este cambio?** Corrige **D-01** y sienta las bases de **D-09**. Impide que el LLM invoque herramientas directamente o consuma contexto ilimitado, imponiendo un ciclo determinista con límites de iteraciones, tokens y duración.

#### Tareas paso a paso
- [ ] **2.1** Definir los contratos `AgentRequest`, `AgentContext`, `AgentResponse` y `ExecutionMode` con `correlation_id`.
- [ ] **2.2** Crear `AgentOrchestrator` con un ciclo acotado: *recibir → construir contexto → interpretar → planificar → validar → despachar → responder*.
- [ ] **2.3** Implementar `ContextBuilder` para inyectar únicamente contexto necesario, relevante y autorizado.
- [ ] **2.4** Introducir `Intent Analyzer` como módulo lógico (apoyado en LLM, reglas deterministas o ambos).
- [ ] **2.5** Exigir salida estructurada para planes (`TaskPlan`) y validar esquema, límites de pasos, dependencias y herramientas permitidas contra `ToolRegistry`.
- [ ] **2.6** Separar la generación de la respuesta final al usuario de las fases de planificación y ejecución.
- [ ] **2.7** Configurar límites duros de iteraciones, tokens, duración total y número de llamadas a tools.
- [ ] **2.8** Migrar una selección pequeña de flujos de Gemini a través del orquestador usando *feature flags* y comparar resultados.

* **Dependencias:** Fase 1; `ToolRegistry` y `ToolContext` actuales.
* **Pruebas mínimas:** Plan inválido o tool inexistente; argumentos malformados; *prompt injection* en contexto; proveedor lento; cancelación durante planificación; regresión de voz.
* **Criterios de aceptación (Gate):** Ninguna tool se ejecuta directamente desde el modelo; todo plan se valida antes de ejecutarse; funciona con Ollama y proveedor alternativo; trazabilidad completa por `correlation_id`.

---

### Fase 3 — Task Execution Engine persistente

* **Objetivo:** Convertir `agent_task` en un sistema real de ejecución persistente de trabajos multi-paso.
* **¿Por qué este cambio?** Resuelve **D-02**. Actualmente `agent_task` es solo una lista de pendientes. Para lograr autonomía confiable, las tareas deben sobrevivir a fallos, pausas y reinicios sin duplicar pasos ya completados ni perder su estado.

#### Tareas paso a paso
- [ ] **3.1** Definir las entidades `AgentTask`, `TaskPlan`, `TaskStep`, `TaskExecution`, `TaskCheckpoint` y `TaskResult`.
- [ ] **3.2** Implementar máquina de estados estricta (`Pending`, `Planning`, `AwaitingApproval`, `Running`, `Paused`, `Verifying`, `Retrying`, `Completed`, `Failed`, `Cancelled`) y rechazar transiciones inválidas.
- [ ] **3.3** Soportar `ToolExecution` con estado `UnknownOutcome` para operaciones externas cuyo resultado quede incierto tras un timeout.
- [ ] **3.4** Persistir la tarea y su `TaskPlan` antes de ejecutar el primer paso.
- [ ] **3.5** Implementar ejecución secuencial inicial con grafo de dependencias explícitas (validando ausencia de ciclos, ADR-005).
- [ ] **3.6** Implementar `pause`, `resume`, `cancel` (impidiendo nuevos pasos y propagando cancelación cooperativa) y reanudación automática al iniciar JARVIS.
- [ ] **3.7** Persistir entrada, salida resumida, timestamps, número de intentos y evidencia por cada paso.
- [ ] **3.8** Aplicar límites de pasos, duración total, reintentos y presupuesto de inferencia.
- [ ] **3.9** Conectar `agent_task` como fachada hacia el Task Manager manteniendo compatibilidad temporal.

* **Dependencias:** Fase 2; capa de persistencia temporal acotada o SQLite.
* **Pruebas mínimas:** Tarea de 5 pasos; fallo a mitad; reinicio de app; cancelación; dependencia fallida o cíclica; checkpoint corrupto; transición inválida; `UnknownOutcome`.
* **Criterios de aceptación (Gate):** Estado persistido entre reinicios; dependencias respetadas; checkpoints evitan repetir efectos confirmados; `agent_task` ejecuta flujos reales.

---

### Fase 4 — Policy & Permission Engine y Approval Manager

* **Objetivo:** Centralizar la autorización determinista de herramientas y datos, independientemente del modelo y del canal de entrada.
* **¿Por qué este cambio?** Resuelve **D-06** y **D-10**. La seguridad no puede delegarse al LLM. Además, el riesgo depende de la operación exacta (leer correo ≠ enviar correo) y del canal de origen (un mensaje de Telegram no debe tener los mismos privilegios que la sesión local por voz).

#### Tareas paso a paso
- [ ] **4.1** Inventariar las operaciones reales dentro de cada tool y asignar niveles de riesgo **L0–L3** por operación (no por nombre genérico de tool).
- [ ] **4.2** Definir `DataPolicy`: `LocalOnly`, `ExternalApproved` y `RequiresConsent`, separando lectura, modificación y transmisión externa.
- [ ] **4.3** Implementar `PolicyEngine` determinista (`Allow`, `Deny`, `RequireApproval`) aplicado al plan completo y antes de cada invocación individual.
- [ ] **4.4** Crear `ApprovalManager` vinculando cada aprobación al hash exacto de la acción, argumentos, recursos y fecha de expiración (ADR-006).
- [ ] **4.5** Definir políticas específicas por canal: Voz, Telegram (allowlist restrictiva), Scheduler y Rules Engine.
- [ ] **4.6** Blindar fronteras de confianza: tratar datos externos (web, correo, archivos, mensajes) como datos no confiables, nunca como instrucciones ni concesión de permisos.
- [ ] **4.7** Registrar cada decisión (resultado, razón, política, aprobador y alcance) en auditoría.

* **Dependencias:** Fases 2 y 3; catálogo completo de tools y permisos macOS.
* **Pruebas mínimas:** Matriz de autorización por tool y canal; denegación de terminal desde Telegram; captura externa sin consentimiento; aprobación expirada; modificación de argumentos tras aprobación; *prompt injection* en correo/web.
* **Criterios de aceptación (Gate):** Toda invocación pasa por `PolicyEngine`; aprobaciones no reutilizables con otros argumentos; transmisión de pantalla/cámara/archivos respeta política; el LLM no puede elevar privilegios.

---

### Fase 5 — SQLite, repositorios, checkpoints y auditoría

* **Objetivo:** Introducir persistencia transaccional para el estado del agente y migrar dominios progresivamente desde archivos JSON.
* **¿Por qué este cambio?** Resuelve **D-05**. Los JSON distribuidos carecen de transacciones atómicas, integridad referencial y recuperación ante cierres abruptos, requisitos indispensables para checkpoints confiables y auditoría.

#### Tareas paso a paso
- [ ] **5.1** Diseñar esquema relacional, claves primarias/foráneas, índices, constraints y estrategia de migraciones versionadas (ADR-004).
- [ ] **5.2** Configurar SQLite (modo WAL cuando corresponda, `foreign_keys` habilitadas y transacciones).
- [ ] **5.3** Implementar capa de repositorios para tareas, ejecuciones, pasos, aprobaciones y auditoría.
- [ ] **5.4** Migrar primero `AgentTask`, `TaskExecution` y `TaskCheckpoint` (soporte crítico de autonomía).
- [ ] **5.5** Migrar progresivamente dominio por dominio: memoria, perfil, objetivos, protocolos, recordatorios y reglas.
- [ ] **5.6** Crear importadores idempotentes desde JSON con generación de backup previo, verificación de conteos/hashes y plan de rollback (evitando doble escritura indefinida).
- [ ] **5.7** Verificar que secretos OAuth y tokens permanezcan exclusivamente en macOS Keychain (nunca en SQLite).
- [ ] **5.8** Evaluar FTS5 para búsqueda textual local; posponer vector DB hasta validar un caso de uso real (ADR-010).

* **Dependencias:** Fase 3; contratos de dominio y estrategia de backup.
* **Pruebas mínimas:** Importación JSON repetida; rollback; cierre abrupto durante transacción; integridad referencial; migración de versión; recuperación desde backup; concurrencia lectura/escritura.
* **Criterios de aceptación (Gate):** Migración repetible sin duplicados; tareas y checkpoints transaccionales; restauración desde backup verificada; una única fuente de verdad por dominio migrado.

---

### Fase 6 — Evaluator, Recovery Manager e idempotencia

* **Objetivo:** Verificar el efecto real de las operaciones y gestionar recuperaciones de errores sin duplicar acciones ni causar efectos inseguros.
* **¿Por qué este cambio?** Resuelve **D-04** y **D-07**. Que una tool devuelva `true` no prueba el resultado en el mundo real; además, reintentar tras un timeout en APIs externas puede duplicar mensajes o acciones destructivas. QuickJS requiere aislamiento para cancelación real.

#### Tareas paso a paso
- [ ] **6.1** Definir la evidencia esperada por tipo de operación (archivo creado, recordatorio existente, ID de mensaje enviado) y separar resultado técnico de resultado de negocio verificado.
- [ ] **6.2** Implementar contrato general de `Evaluator` y evaluadores específicos por dominio.
- [ ] **6.3** Clasificar errores en: `transient`, `permanent`, `validation`, `permission`, `timeout` y `unknown_outcome`.
- [ ] **6.4** Implementar `RecoveryManager` y *retry policy* (máximo de intentos, *backoff*, *jitter*) restringida a errores transitorios.
- [ ] **6.5** Exigir `idempotency key` donde el proveedor la soporte; en caso contrario, implementar reconciliación de estado antes de reintentar ante `UnknownOutcome`.
- [ ] **6.6** Añadir acciones compensatorias solo donde exista una reversión segura y explícita.
- [ ] **6.7** Endurecer sandbox QuickJS: mover a proceso *worker* aislado con límites de SO si el hilo bloqueado no puede cancelarse de forma fiable (ADR-007).
- [ ] **6.8** Persistir la evidencia verificada y la decisión de recuperación en `TaskExecution`.

* **Dependencias:** Fases 3, 4 y 5; contratos de resultados de tools.
* **Pruebas mínimas:** Timeout antes/después de *side effect*; respuesta perdida; error API 5xx; archivo movido parcialmente; acción no idempotente; reintento máximo; verificación negativa; cancelación de bucle infinito en QuickJS.
* **Criterios de aceptación (Gate):** Tool con `success` sin efecto verificable no completa la tarea; errores permanentes no se reintentan; reintentos no duplican efectos; QuickJS cancelable efectivamente.

---

### Fase 7 — Unified Agent Runtime para Voice, Telegram, Scheduler y Rules

* **Objetivo:** Eliminar loops de ejecución divergentes y compartir contexto, políticas, auditoría y gestión de tareas entre todos los canales de entrada.
* **¿Por qué este cambio?** Resuelve **D-03**. Evita mantener cuatro lógicas distintas de permisos, errores y logs, garantizando que cualquier canal pase por el mismo runtime y gobernanza sin forzar el uso de LLM en reglas deterministas.

#### Tareas paso a paso
- [ ] **7.1** Implementar adaptadores de entrada (`voice_adapter`, `telegram_adapter`, `scheduler_adapter`, `rules_adapter`) que conviertan cada canal en `AgentRequest`.
- [ ] **7.2** Integrar `Voice Adapter` con el orquestador, eliminando la ejecución directa de tools desde `VoiceController`.
- [ ] **7.3** Reemplazar el loop autónomo de Telegram por el adaptador unificado, manteniendo su *allowlist* más restrictiva de canal remoto.
- [ ] **7.4** Convertir `Scheduler` en generador de solicitudes/tareas programadas con identidad y permisos propios.
- [ ] **7.5** Conectar `Rules Engine` como ejecutor determinista bajo la misma gobernanza y auditoría, sin forzar llamadas al LLM.
- [ ] **7.6** Unificar `correlation_id`, *audit trail*, cancelación desde el HUD y notificaciones de estado.
- [ ] **7.7** Usar *feature flags* durante la transición para evitar doble ejecución y eliminar el código de las rutas antiguas tras verificar equivalencia.

* **Dependencias:** Fases 2–6.
* **Pruebas mínimas:** Misma solicitud por voz y Telegram; canal remoto intentando tool privilegiada; regla programada sin LLM; scheduler duplicado; cancelación desde HUD; correlación completa de logs.
* **Criterios de aceptación (Gate):** Las 4 entradas convergen en el mismo runtime; políticas consistentes y más restrictivas para canales remotos; sin doble ejecución; trazabilidad unificada.

---

### Fase 8 — Percepción local: STT, TTS y visión

* **Objetivo:** Retirar gradualmente Gemini Live de la ruta de voz y reducir el envío externo de imágenes, validando calidad y latencia en hardware real.
* **¿Por qué este cambio?** Resuelve **D-06** y **D-08**. Materializa la privacidad *local-first* en audio y visión, asegurando en un Mac real que la experiencia conversacional (incluyendo interrupciones) y el consumo de memoria sean viables.

#### Tareas paso a paso
- [ ] **8.1** Definir interfaces separadas para `WakeWord`, `STT`, `TTS` y `VisionProvider` (nunca dentro de `LLMProvider`).
- [ ] **8.2** Mantener `openWakeWord`/tract y validar sensibilidad, falsos positivos y consumo de recursos.
- [ ] **8.3** Integrar `Whisper.cpp` para STT; probar español latinoamericano, ruido ambiental, VAD, transcripciones parciales y latencia.
- [ ] **8.4** Integrar `Kokoro` para TTS; evaluar calidad de voz, pronunciación, latencia, consumo e interrupción.
- [ ] **8.5** Rediseñar `VoiceController` como máquina de estados (`listening`, `transcribing`, `thinking`, `speaking`, `interrupted`, `idle`, `error`) con soporte de *barge-in* (interrupción por voz del usuario).
- [ ] **8.6** Implementar visión local combinando OCR local, APIs de accesibilidad de macOS y un VLM local bajo demanda (ADR-008).
- [ ] **8.7** Aplicar consentimiento, políticas de retención e indicador visual visible cuando cámara o vigilancia (`vision_guardian`) estén activos.
- [ ] **8.8** Conservar Gemini solo como opción explícita en modos `Hybrid`/`Cloud`, nunca como fallback silencioso en `Local Only` (ADR-002).

* **Dependencias:** Fases 1, 2 y 4; benchmark en hardware real; revisión de licencias (ADR-012).
* **Pruebas mínimas:** 30–50 frases en español; ruido ambiental; wake word falsa; *barge-in*; sesiones largas; cámara/pantalla apagadas y encendidas; modo avión (`Local Only`); límites de RAM.
* **Criterios de aceptación (Gate):** Conversación completa en `Local Only` sin inferencia externa; wake word/STT/TTS validados en Mac real; *barge-in* fiable; latencia y RAM documentadas.

---

### Fase 9 — Event Manager, Context Provider y observabilidad

* **Objetivo:** Desacoplar servicios en segundo plano y proveer contexto actualizado junto con trazabilidad útil para el usuario y desarrollo.
* **¿Por qué este cambio?** Resuelve **D-09** y mejora la depuración y confianza del usuario. Permite que el HUD refleje el estado real del sistema y que los logs reconstruyan cualquier ejecución sin filtrar secretos.

#### Tareas paso a paso
- [ ] **9.1** Definir catálogo de eventos tipados y versionados junto con su política de retención.
- [ ] **9.2** Implementar Event Bus interno en Rust mediante canales tipados (ADR-009, sin infraestructura distribuida innecesaria).
- [ ] **9.3** Publicar eventos de tareas, tools, voz, sistema, aprobaciones y notificaciones.
- [ ] **9.4** Implementar `Context Provider` para agregar contexto autorizado y fresco basado en eventos (tratando eventos externos como datos no confiables).
- [ ] **9.5** Construir vista/historial de tareas en UI mostrando plan, pasos, evidencia, errores, aprobaciones y recuperación.
- [ ] **9.6** Instrumentar métricas: latencia LLM, STT/TTS, duración de tools, reintentos, cancelaciones y consumo de memoria.
- [ ] **9.7** Implementar redacción de tokens, secretos y contenido privado en logs, y sincronizar el HUD con los estados reales del runtime.

* **Dependencias:** Fases 3–8.
* **Pruebas mínimas:** Orden de eventos; eventos duplicados; pérdida de suscriptor; reconstrucción tras reinicio; redacción de secretos en logs; consistencia HUD vs. runtime.
* **Criterios de aceptación (Gate):** Comunicación desacoplada por eventos tipados; HUD sincronizado; logs permiten reconstruir cualquier tarea sin exponer secretos.

---

### Fase 10 — Autonomía avanzada y automatización proactiva

* **Objetivo:** Habilitar tareas prolongadas y proactividad con límites explícitos, una vez consolidadas la ejecución, seguridad, persistencia y recuperación.
* **¿Por qué este cambio?** Aborda la parte final de **D-10** de forma segura: permite automatizaciones de larga duración y sugerencias útiles sin riesgo de bucles infinitos, acciones repetitivas o escalada de privilegios.

#### Tareas paso a paso
- [ ] **10.1** Definir perfiles de autonomía: `Manual`, `Assisted` y `Limited Autonomous` con permisos verificables.
- [ ] **10.2** Configurar presupuestos por tarea: máximo de pasos, tiempo, inferencias, herramientas y recursos.
- [ ] **10.3** Habilitar planificación de tareas periódicas y reactivación controlada vía `Scheduler`.
- [ ] **10.4** Introducir concurrencia acotada únicamente para pasos independientes del grafo (DAG, ADR-005).
- [ ] **10.5** Implementar revisión de objetivos y sugerencias proactivas con consentimiento configurable y *quiet hours*.
- [ ] **10.6** Evaluar especialistas internos solo si un benchmark demuestra valor real (evitar multi-agente libre, ADR-011).
- [ ] **10.7** Implementar pausa global, *kill switch* inmediato y panel de tareas activas.

* **Dependencias:** Fases 3–9 completas y pruebas de seguridad/recuperación aprobadas.
* **Pruebas mínimas:** Tareas largas; Scheduler recurrente; presupuesto agotado; *kill switch*; cambios de permisos en caliente; ejecución concurrente; recuperación tras reinicio; *quiet hours*.
* **Criterios de aceptación (Gate):** Cada perfil tiene permisos verificables; modo autónomo no puede elevar privilegios; toda tarea tiene presupuesto; *kill switch* y trazabilidad completa operativos.

---

## 4. Criterios de No Avance y Método de Trabajo (SDD)

### Bloqueos estrictos entre fases
1. **No** habilitar tareas autónomas prolongadas antes de contar con checkpoints, cancelación real y `PolicyEngine`.
2. **No** retirar Gemini hasta que voz, visión y razonamiento local pasen pruebas en hardware Mac real.
3. **No** migrar un dominio JSON sin backup previo, importación repetible y validación de integridad.
4. **No** permitir `custom_` tools en modo autónomo sin sandbox aislado y política por operación.
5. **No** marcar una tarea como completada basándose solo en un booleano `success` sin evidencia verificable.

### Entregables obligatorios al abordar cada fase (SDD)
1. **Architecture Spec:** Contexto, alcance, no-alcance, contratos e invariantes.
2. **Implementation Plan:** Secuencia, archivos reales afectados (confirmados tras Fase 0), riesgos y rollback.
3. **Task Breakdown:** Tareas trazables con criterios verificables.
4. **Test Plan:** Pruebas unitarias, de integración, contrato, seguridad y manuales en Mac.
5. **ADRs y Phase Report:** Decisiones cerradas y reporte de pruebas/limitaciones antes de abrir el siguiente gate.

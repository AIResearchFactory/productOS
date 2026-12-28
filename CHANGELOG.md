# Changelog

All notable changes to this project will be documented in this file.

## [0.5.2] - 2026-12-28

### Added
- **Blog Artifact Type**: Added `blog` (`blogs/`) as a first-class artifact type across backend storage, manifest reconciliation, quality guardrails, workspace UI, and documentation.
- **Artifact Sub-folders**: Added nested subfolder support within artifact categories, including creating/renaming/deleting subfolders, moving artifacts between folders, and hierarchical sidebar navigation.
- **Landing & SEO Improvements**: Added the ProductOS vs Claude comparison page (`vs-claude.html`), `1200x630` Open Graph card, `llms-full.txt`, updated SEO/disclosure metadata, and download event tracking continuity.

### Fixed
- **Artifact, Enrichment & Comment Reliability**: Guarded sidecar collisions, switched to atomic manifest writes, locked artifact import flow, merged latest sidecar state under lock during relational enrichment, preserved canonical `artifactType` on enrichment and moves, isolated canonical v2 comment storage from legacy namespaces, guarded stale folder refreshes, and drained pending editor saves before folder deletion.
- **Chat File Mentions**: Added support for file mention paths containing spaces, encoded parentheses in peek URLs, stripped escaped trailing punctuation, and handled `#` inside quoted mentions.
- **UI & Sidebar**: Kept dropdown menus within viewport bounds, guarded chat file refresh races, and preserved sidebar rename paths.
- **Security**: Resolved `semver` and transitive npm audit vulnerabilities via scoped dependency overrides.

### Maintenance
- Bumped version to `0.5.2` in `package.json`, `package-lock.json`, `CREDITS.md`, and landing page JSON-LD metadata.

## [0.5.1] - 2026-11-22

### Added
- **Ephemeral Chat Image References**:
  - Attach up to 4 temporary images (`PNG`, `JPEG`, `WebP`, `GIF`, max 10 MB each; client-downscaled above `2048px`) using the chat add button, drag-and-drop onto the Chat panel (both split and chat-focused layouts), or clipboard paste (`Cmd/Ctrl+V`).
  - Supports sending images without accompanying text using a default analysis prompt, queued message attachment preservation, and retry support.
  - Added thumbnail preview cards with pending/queued spinner indicators, red error indicators that block sending on confirmed non-vision models (e.g., text-only Ollama models), and amber warning indicators for Custom CLI models until marked as image-capable via **Supports Images (CLI)** in **Settings → AI & Models**.
  - Added global window drag-and-drop interception outside active dropzones to prevent accidental browser tab takeover.
  - Logged compact attachment headers (`1 attachment: <name>` / `<n> attachments: ...`) in saved chat context and Research Log entries without importing image files into project folders.
- **Hybrid Voice-to-Text Chat Dictation**:
  - Added voice recording in Chat using browser-native Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) as primary STT, with hybrid `MediaRecorder` fallback via configured **OpenAI**, **Google (AGY / Gemini)**, or local **Whisper CLI** (`POST /api/chat/transcribe`).
  - Inserts transcribed text directly into the editable chat composer before sending, defaults dictation language to the browser locale with an inline language switcher, and logs messages strictly as plain text.
  - Added **Voice-to-Text (Speech Recognition)** fallback configuration in **Settings → AI & Models**, plus clear unsupported-browser guidance (for example on Firefox when neither OpenAI nor AGY/Gemini is configured).

### Security & Privacy
- Ephemeral image uploads undergo magic-byte validation and filename sanitization; image payloads and audio recordings are never written to project Markdown files, `research_log.md`, `CostLog`, `SilentLearner`, or console traces.
- CLI temp image directories (`.metadata/.tmp-chat/`) are deterministically deleted on turn `finally` completion/abort, active project switch, project deletion, server startup orphan sweeps, and application shutdown.

### Documentation & Telemetry
- Added `chat.image_attached` (`count`, `source`) and `chat.voice_dictated` (`mode`, `locale`) to the non-PII telemetry catalog and updated `TELEMETRY.md`.
- Updated user, settings, data portability, and Silent Learner documentation under `docs/`.

### Maintenance
- Bumped version to `0.5.1` in `package.json`, `package-lock.json`, and `CREDITS.md`.

## [0.4.5] - 2026-11-13

### Added
- Added Socratic PM Harness M1 with Socratic PM Intelligence, Adversarial Critic Board (Devil's Advocate, Scope Police, Engineering Pragmatist), and Decision Health Card UI.
- Added session resume capability and friendly agent names in the Research Log, including automatic chat panel restoration.
- Added intra-project Markdown hyperlink navigation support in the workspace editor.
- Added React ErrorBoundary protection around workspace revision and chat views.

### Changed
- Improved Chat Panel header responsiveness and layout on smaller viewports.
- Extracted shared `jsonUtils` for robust LLM JSON extraction and repair across services.
- Increased AI request timeouts and refined abort lifecycle handling for long-running background agents.

### Fixed
- Resolved high, critical, and moderate npm audit security vulnerabilities across direct and transitive dependencies.
- Anchored editor comment highlights to exact text ranges and disambiguated AI comment resolution context.
- Fixed workspace file-watcher storms, duplicate PWA socket exhaustion, revision card crashes, and empty project state recovery.
- Fixed process group termination on chat abort to cleanly stop the main agent and all child sub-agents.
- Fixed false-positive authentication error detection on `agy` CLI response content.
- Bumped version to 0.4.5 in package.json, package-lock.json, and CREDITS.md.

## [0.4.4] - 2026-08-24

### Added
- Added Brand-Aware Presentation Engine v2 with POTX template layout preservation, custom theme colors, typography mapping, logo asset extraction, and corporate template export.
- Added PPTX sample deck uploader UI and backend template extraction service.
- Added native Mermaid diagram rendering in Markdown Document Editor and Chat Panel.
- Added Hybrid Model Router support for intelligent local/cloud LLM routing.
- Added Web Share API support with clipboard copy fallback for productOS download links on landing pages.
- Expanded GA4 telemetry coverage for UI views, error codes, user interactions, and presentation export tracking.

### Changed
- Redesigned landing page with modern graphic theme, enhanced mobile responsiveness, and updated copy.
- Improved Custom CLI streaming and robustly suppressed echoed system prompts.
- Refactored presentation tag parsing with safe text tag injection and slide classification logic.

### Fixed
- Resolved high-severity `image-size` DoS vulnerabilities via patched vendored package and dependency overrides.
- Fixed PPTX ordering to preserve interleaved body text, speaker notes, and sub-bullet hierarchy.
- Fixed landing page mobile hamburger navigation accessibility (`aria-expanded`, `aria-controls`) and dialog focus traps.
- Bumped version to 0.4.4 in package.json, package-lock.json, and CREDITS.md.

## [0.4.3] - 2026-08-01

### Added
- Added Silent Learner mode with local-first knowledge capture, semantic retrieval, memory packs, privacy controls, and health diagnostics.
- Added an OKF context layer that generates product context files and steers agent prompts from project settings.
- Added Google Antigravity (`agy`) support under the Google provider, including model discovery, auth guidance, and setup improvements.
- Added workspace recovery/recent-file sorting improvements and PPTX export enhancements.

### Changed
- Optimized prompt/context injection to reduce redundant token usage.
- Improved editor comments and revision handling for more targeted AI fixes.
- Hardened provider CLI invocation, environment detection, and large-prompt handling.

### Fixed
- Fixed chat reset/abort lifecycle issues, stale context regeneration, artifact sidecar reconciliation, transcript import privacy boundaries, and multiple UI responsiveness issues.
- Resolved dependency/security audit findings across frontend and backend dependencies.
- Bumped version to 0.4.3 in package.json and package-lock.json.
- Updated CREDITS.md to match the package.json version.

## [0.4.2] - 2026-06-04

### Changed
- Refreshed the UI of the application making it more intuitive and user friendly based on user feedback.
- The editor enabled wrking with comments and allowing the user to fix these comments with the selected AI model.
- Bumped version to 0.4.2 in package.json.
- Updated CREDITS.md to match the package.json version.

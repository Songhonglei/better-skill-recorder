# Changelog

All notable user-facing changes are recorded here. The project follows Semantic Versioning
while it remains pre-1.0.

## Preview V0.1.2

- Update Electron to 43.10.1, Sharp to 0.35.6, libvips to 8.18.8 and get-windows to 10.0.0.
- Refresh reviewed source and license digests. Check unpacked Apple Silicon components during packaging.
- Run tests, type checks, the application build and npm audit on Linux independently of the Apple Silicon queue.
- Use Node 24 Actions, default to macOS 26 ARM64 and offer macOS 15 ARM64 for manual runs.

## Preview V0.1.1

- Check outgoing model text in analysis and both builders. Bind credentials to endpoint origins.
- Carry cancellation through transcription and scanning. Report partial recordings and failed saves.
- Resume session status on navigation, retry failed processing and pause cleanup on unreadable retention settings.
- Validate image transport, configuration and export placeholders. Separate new plans from existing results.
- Reduce library I/O and validate documentation separately. Retire historical Copilot-based installers.

## Preview V0.1.0 — 2026-09-08

Internal version: `0.1.0-preview.1`. This starts the independent Better Skill Recorder
preview numbering; previous 0.5.0 builds were development builds based on the upstream version.

- Add advanced recording settings, short-recording discard, audio size checks, shortcut denylist and 30-day retention
- Harden renderer sandbox, trusted IPC, bounded audio reads and unfinished processing recovery
- Improve macOS permission diagnostics and recorder layout
- Publish a download and onboarding website with Chinese installation instructions

- Prepare a macOS Apple Silicon unsigned-preview release channel
- Replace the bundled Copilot runtime with user-configured OpenAI-compatible models
- Add preset and custom model configuration with secure API-key storage
- Add light and dark themes and streamlined language controls
- Add share-safe and personal Skill export modes
- Bundle verified English OCR data while excluding unused platform runtimes
- Refresh application identity, iconography, Skill wording, and export flows
- Limit the current build and CI scope to macOS ARM64

## 0.5.0

First Better Skill Recorder preview based on the upstream Skill Recorder project.

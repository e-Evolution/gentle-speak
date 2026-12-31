# Changelog

## 0.3.0 - 2026-12-30

### Changes

- **Utterances queue instead of cutting each other.** In a session, a new answer, `speak` call, speak-last or copied text now waits until the current utterance ends. The stop key cuts the current one and empties the queue; turning auto-speak off drops the queued answers.
- **`/speak stop`** does what the stop key does, in any session. Gentle Shell Desktop, Rex and Gentle Dot sessions have no shortcuts, so they had no way to stop the voice.

### Fixes

- **Automatic speech no longer holds the prompt.** It plays in the background: a prompt sent while an answer is being spoken runs at once instead of waiting for the end of the audio. This also covers `summary` mode, whose model call was awaited too.
- **A Qwen answer no longer loses its last sentence.** When the audio prepared ahead ended while the last sentence was still being synthesized, the answer ended there without a notice.
- **A frozen audio process no longer holds the queue.** If a Qwen voice's audio process stops answering for 150 seconds, it is closed with a notice and the queued speech goes on.
- **Tables and special characters no longer stall speech.** Text is cleaned before any voice speaks it: tables are read row by row without pipes or separators, links become "un enlace a github.com", paths become the file name, symbols such as ✅ ❌ → ≥ % are converted to words, the common emoji are said as a short interjection (🎉 "¡genial!", 🚀 "¡vamos!") and other emoji and decoration are removed; separators between phrases become a pause and C++, C# and F# are spoken by name.
- **About 80 common emoji are spoken as a short interjection.** A fixed table grouped by emotion (🤔 "mmm", 😂 "jaja", 💡 "¡idea!", 🙏 "gracias", 👀 "¡mirá!"); skin-tone and gendered variants read like their base, and any other emoji is removed.
- **Gentle Shell Desktop speaks only the tab you are looking at.** Desktop does not set `PI_SESSION_FILE`, so every tab used to speak at once with its project prefix. The session is now matched to its tab through Pi's own session file: the active tab speaks at once, other tabs keep their latest answer until you open them, and a session that is in no tab stays quiet.
- **A Qwen voice no longer loops on incoherent sound.** Each generation is now capped in proportion to its text (`min(4096, max(75, tokens × 6, 1.1 × the duration budget))` codec frames, based on mlx-audio's batch heuristic) instead of the default of about five minutes. A part whose audio outgrows about twice the duration its text needs is cut once it runs well past the expected length (about twice), so some noise can still be heard (a few seconds in prose, longer in a list of amounts), and a warning is sent; speech continues with the next part. The frame cap is never tighter than that length budget. Digits count as the words they are read as, so lists of amounts are not cut.
- **Symbols that change the meaning are spoken.** ≠ "distinto de", = "igual a", − and a spaced hyphen between numbers "menos", × and * between numbers "por", ÷ "entre", ≈ and ~ before a number "aproximadamente", ^ "elevado a", ≤ "menor o igual que", < "menor que", > "mayor que" (also glued to a number, `<100`), ± "más o menos", + "más", & "y", @ "arroba", € "euros" (after the amount: `€10` is "10 euros"), °C "grados centígrados", °F "grados Fahrenheit" and ° after a number "grados". 0.2.0 passed these symbols to the voice as they were, and each voice read or skipped them in its own way. `$` can mean pesos or dollars, so it is not translated: next to an amount (`$100`, `US$100`, `100 $`) it reaches the voice unchanged, and elsewhere it is removed; £ and ¥ work the same way. A slash between words or numbers (`km/h`, `y/o`, `30/12/2026`) is kept, so only real paths are reduced to the file name, and a negative amount keeps its sign. Inline code with a line reference (`File.java:12`) is now said as the file name, and orphan line references (`:12-14`) are no longer read as numbers.

## 0.2.0 - 2026-12-06

### Features

- **Universal interactive host support.** gentle-speak now works in:
  - **Gentle Shell GPUI Desktop** — detects via `GENTLE_SHELL_GPUI_INSTANCE`, reads `workspaces.json` for tab focus
  - **Rex terminal multiplexer** — detects via `REX_BLOCK` + `REX_SERVER`, uses `rex block get --json` for focus
  - **Herdr pane management** — already supported, now part of unified detection
  - Terminal TUI and Gentle Dot continue to work as before

- **New settings** in `speak-settings.json`:
  - `gpuiSpeech` (default: true) — enable/disable speech in GPUI Desktop
  - `rexSpeech` (default: true) — enable/disable speech in Rex
  - `herdrSpeech` (default: true) — enable/disable speech in Herdr

- **Focus-aware speech** across all hosts: speech defers while your tab/pane is unfocused and plays when you return.

### Fixes

- Long Qwen replies no longer fall back to the system voice with "Audio playback failed": prepared audio now reaches the playback worker through a small window instead of overflowing its queue, and every playback failure names its real cause.

### Internal

- New `lib/speak-host.ts` with `InteractiveHost` types, `detectInteractiveHost()`, and `canSpeak()`
- New focus probes: `probeGpuiFocus()`, `probeRexFocus()`, `createUniversalFocusCheck()`
- 50 new unit tests for host detection and focus probes
- Documentation: new Hosts page, `docs/hosts.md` (Spanish: `docs/es/anfitriones.md`)

## 0.1.0 - 2026-11-17

First public release.

### Features

- Opt-in automatic speech. When an agent run settles, the final assistant prose is spoken in one of three modes: `questions-and-results` (default), `all`, or `summary` (one short Spanish sentence written by a model you choose). Code blocks, diffs, tool output and turns that call tools are never spoken. Automatic speech is off until you turn it on.
- A model-callable `speak` tool and rebindable keys: speak the last message (`ctrl+alt+v`), stop (`ctrl+alt+.`), toggle auto-speech (`ctrl+alt+m`), next voice (`ctrl+alt+n`) and toggle copy speech (`ctrl+alt+c`). Keys reserved by Pi or Gentle Shell, and duplicates, are refused.
- `/speak` configures auto-speech, mode, voice, speed and keys. Settings live in a validated JSON file; a missing or malformed file means off.
- Three kinds of voices:
  - Piper `es_MX` (default) and `es_ES` through sherpa-onnx;
  - Qwen3-TTS voices cloned from your own recording («Importar mi grabación…», with explicit consent) or designed from a text description («Crear voz propia…»);
  - the system voice (`say` on macOS, `spd-say` or `espeak-ng` on Linux, SAPI on Windows), as an extra voice and as an automatic fallback.
- A one-confirmation first-start setup («Instalar todo») lists what is missing with its size and installs it in the background. `/speak doctor` runs read-only checks with fix hints.
- One shared local Qwen service per user keeps the model loaded while any session is open, unloads it after a configurable grace period (`qwenIdleMinutes`, default 10 minutes), and is replaced automatically when its code changes. Completed sentences are synthesized ahead while the answer streams, so Qwen audio starts sooner.
- Sessions take turns through a cross-process voice lock, so voices never overlap. While your pane is unfocused, only the latest result is kept and spoken when you come back. Focus comes from the terminal's focus reports, Herdr or the frontmost app.
- Gentle Dot support with its own settings, connected from `/speak` → Gentle Dot.
- A SPEAK status row in Gentle Shell's INTEGRATIONS section.
- Opt-in copy speech: text you select and copy in this Gentle Shell is spoken (macOS, fullscreen TUI).
- Playback uses the output device's own sample rate and tolerates Bluetooth buffer glitches; a failure reports its cause.

### Security

- Nothing downloads, loads or starts at Pi startup. RPC, print, JSON and delegated child sessions never speak. Reload and shutdown stop audio and drop pending speech.
- Every download is explicit and confirmed. The native runtime and Piper bundles are verified against pinned sha256 hashes, and the Python environment installs a hash-locked set of PyPI packages (`scripts/requirements-qwen.txt`, `--require-hashes`).
- No network request happens before the setup confirmation: the sizes it shows are pinned approximate values.
- Every child that installs, downloads or runs Python or the Qwen service starts in `~/.gentle-speak` or a private temporary directory, never in your project. `uv` runs with `--no-config`, Python runs isolated (`-I`), and relative `PATH` entries are ignored, so a project's files cannot change what is installed.
- The Qwen service listens on a private unix socket (0600 in a 0700 directory) and accepts only verified voice references under `~/.gentle-speak/voices/custom/`.
- The system voice receives text on stdin, never in arguments. Clipboard text is never stored or logged, and concealed or password-manager copies are skipped.
- Everything runs locally. Only `summary` mode sends sanitized final prose, never tool output, to the model you choose.

### Platforms

- CI runs the test suite on macOS, Linux and Windows.
- Live checks were done on macOS Apple Silicon only. The Linux and Windows speech paths (`spd-say`, `espeak-ng`, SAPI) are verified with fakes only, and Intel macOS is untested.
- Qwen3-TTS needs macOS on Apple Silicon. Copy speech needs macOS. Linux native binaries need glibc ≥ 2.34.
- Requires Gentle Shell (Pi) and Node.js ≥ 24.

### Documentation

- The README doubles as the Gentle Hub instruction page. Install from GitHub with `gentle-shell install git:github.com/e-Evolution/gentle-speak`; the npm package will be `@e-evolution/gentle-speak`.
- A user manual on GitHub Pages: https://e-evolution.github.io/gentle-speak/ (installation, usage, voices, configuration, Gentle Dot, architecture, platforms, troubleshooting, privacy and licenses).
- The manual is also available in Spanish, at https://e-evolution.github.io/gentle-speak/es/, with an English / Español switch on every page.
- After installing, restart Gentle Shell (for example `gentle-shell -r` to resume your session). `/reload` can crash Gentle Shell 4.7.0 (gentle-shell#2580).
- MIT license. THIRD_PARTY_NOTICES.md records every component's license, including the GPL-3.0 note for espeak-ng inside the sherpa-onnx runtime that users download.

# DSH Go Voice Input

[简体中文](README.zh-CN.md) · [Windows download](https://github.com/lscatfish/dsh-go-voice-input/releases/latest)

Add **Dictate** above the DSH Go composer on Windows x64. Click **Start recording** on the PC, speak, then choose **Stop and transcribe**. The result goes into your draft. Only you can send the message.

This independent plugin uses [DSH Go composer actions](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/docs/plugins/en/slots.md), a small Win32 recorder and your own OpenAI-compatible transcription service. The Windows app stays unchanged. No model download, npm publication or DeepSeek voice bundle is required.

## Install on Windows

1. Start a **local** DSH session in DSH Go once. This release targets Windows x64, DSH Go 2.3.0, its local DSH **web** profile and `dsh-go-bridge` 0.5.0. The installer expects DSH in the app's `data\node` directory. The tested Host is `0.4.0-rc.2`. The manifest also accepts `0.4.1-alpha.1`.
2. Download `dsh-go-voice-input-0.1.0-windows-x64.zip` from [Releases](https://github.com/lscatfish/dsh-go-voice-input/releases/latest). Verify it against the release's `SHA256SUMS`, extract it and review `Install.ps1`. Both the script and the native executable are unsigned. Run **Install.cmd**. For a portable install, run `.\Install.ps1 -DshGoDir 'path to the app folder'` in PowerShell.
3. If the bridge is missing, the installer asks before installing it. The public ZIP fetches the [upstream bridge source](https://github.com/ccch1mneyyy/dsh-Go/tree/6887ed0eb319a85e6316b33834aa3fe3e88939b0/runtime/bridge/dsh-go-bridge) with Git and packs it with npm. DSH may also need registry access for dependencies. The bridge adds other host integrations and the Companion preset. Only install it on a trusted Host.
4. Configure transcription below. Restart the local DSH web engine and open a chat on **This computer**. Look for **Dictate** above the input. When using an external agent, open a local DSH session first to bring the bridge online.

If the bridge is already installed, you can instead keep the release tarball in a permanent directory and run the following with the same DSH CLI that the app uses.

```powershell
dsh plugin --profile web add ./dsh-go-voice-input-0.1.0.tgz
```

The installer keeps packages under `%LOCALAPPDATA%\dsh-go-voice-input\packages`. Keep those files while installed. The installer leaves existing plugin registrations and ASR settings in place. To remove just this plugin, run `dsh plugin --profile web remove dsh-go-voice-input` and restart the local engine.

## Connect an ASR service

The format and default file are shared with [dsh-custom-asr](https://github.com/lscatfish/dsh-custom-asr). Copy [config.example.json](config.example.json) to `%LOCALAPPDATA%\dsh-custom-asr\config.json` on the Windows Host or set `DSH_ASR_CONFIG` to an absolute file path in its environment. Use a real model ID and full transcription URL. Save the raw API key in a separate file. The plugin reads the configuration on every invocation.

```json
{
  "model": "whisper-1",
  "primary": {
    "url": "https://asr.example.org/v1/audio/transcriptions",
    "apiKeyFile": "api.key",
    "connectTimeoutMs": 1000
  },
  "fallback": {
    "url": "https://backup.example.org/v1/audio/transcriptions",
    "apiKeyEnv": "BACKUP_ASR_KEY"
  }
}
```

- Omit `fallback` for a single server. Each endpoint has its own optional `apiKeyFile` or `apiKeyEnv`, optional `caFile` for a private TLS certificate, and `connectTimeoutMs` (100–60,000, default 10,000). File paths are relative to the config file unless absolute.
- HTTPS is required except for loopback IPs. Use no credentials, query string or fragment in the URL. The request uses multipart fields `model`, `response_format=json` and `file` (mono 16 kHz PCM16 WAV). The expected JSON response has a string field named `text`.
- Connection failures and HTTP 502, 503 or 504 can resend the same recording **once** to the optional fallback. Only configure endpoints you trust. No redirects, fallback on authentication errors, or retries after cancellation. A timeout or cancellation cannot recall audio already sent.

## Limits and privacy

The recorder runs on the Windows Host with a visible prompt. It waits 15 seconds for local approval. **Esc** or closing the window discards the recording. The countdown automatically ends recording and starts transcription. The [bridge limits](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/runtime/bridge/dsh-go-bridge/lib/native/limits.js) allow 60 seconds for an action and 2,000 characters per insert. Recording lasts up to 40 seconds, less if approval is delayed. Use multiple clips for a longer draft.

The plugin asks for no chat text, stores no recording on disk, and never sends a chat message. The configured ASR service receives the recording. The bridge and client receive the resulting text. Use a trusted interactive Windows account. A relay, a pure agent-only connection or a remote server without the local Windows microphone cannot provide this workflow.

If the button is missing, check that the active Host runs the web profile, both bundles are enabled, and the bridge's HTTP and WebSocket routes are reachable. Check **Windows Settings → Privacy & security → Microphone** if capture fails. The DeepSeek Harness desktop profile has separate plugins and settings.

## Build from source

Use an x64 Developer Command Prompt with MSVC, the Windows SDK, Node.js 22.19+ and npm. The package has no third-party runtime dependencies. The host bridge is installed separately.

```powershell
npm ci --ignore-scripts
npm test
npm run build
npm run bundle
powershell -NoProfile -File scripts/package-release.ps1
```

The build checks the recorder's architecture, a silent WAV and a hidden window lifecycle without activating a microphone. Packaging writes the tarball, ZIP and checksums to `dist`. Use a separate `DSH_HOME` for integration tests.

[MIT](LICENSE) · Independent project, unaffiliated with DSH Go or DeepSeek.

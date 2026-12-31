# DSH Go Voice Input

[简体中文](README.zh-CN.md) · [Windows download](https://github.com/lscatfish/dsh-go-voice-input/releases/latest)

Dictate into the DSH Go composer on Windows x64 with an OpenAI-compatible transcription service. The transcript goes into the draft. You decide when to send.

Version 0.2.0 uses a [native composer dock](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/app/lib/ui/plugins/native/native_dock_slot.dart). A single npm tarball includes the plugin and `recorder.node`. The Host loads the Windows x64 recorder directly into Node.js. No separate recorder executable, pop-up, model download, DeepSeek voice bundle or custom app build is needed.

## Dictate

1. In a local chat, click **Start** in the **Dictation** dock or click **Voice · F8** above the input.
2. Keep the local DSH Go window in front and tap **F8** within 10 seconds. Start speaking when the status changes to **Recording** and the level display starts moving. Some laptops need **Fn + F8**.
3. Press **F8** again or click **Transcribe**. Click **Cancel** or switch windows while recording to discard the clip. At the time limit, transcription starts automatically.

F8 is checked only during a request and only in the original foreground DSH Go window. Pressing F8 alone cannot start a recording. Only the initiating connection receives the result. Confirm only your own requests and keep untrusted clients off your microphone Host.

## Install on Windows

1. Start a **local** DSH session in DSH Go once. This release targets Windows x64, DSH Go 2.3.0, its local DSH **web** profile and `dsh-go-bridge` 0.5.0. The installer expects DSH in the app's `data\node` directory. The tested Host is `0.4.0-rc.2`. The manifest also accepts `0.4.1-alpha.1`.
2. Download `dsh-go-voice-input-0.2.0-windows-x64.zip` from [Releases](https://github.com/lscatfish/dsh-go-voice-input/releases/latest). Verify it against the release's `SHA256SUMS`, extract it and review `Install.ps1`. Both the script and the native module are unsigned. Run **Install.cmd**. For a portable install, run `.\Install.ps1 -DshGoDir 'path to the app folder'` in PowerShell.
3. If the bridge is missing, the installer asks before installing it. The public ZIP fetches the [upstream bridge source](https://github.com/ccch1mneyyy/dsh-Go/tree/6887ed0eb319a85e6316b33834aa3fe3e88939b0/runtime/bridge/dsh-go-bridge) with Git and packs it with npm. DSH may also need registry access for dependencies. The bridge adds other host integrations and the Companion preset. Only install it on a trusted Host.
4. Configure transcription below. Restart the local DSH web engine and open a chat on **This computer**. When using an external agent, open a local DSH session first to bring the bridge online. The installer upgrades v0.1.0 in place and preserves the ASR configuration.

If the bridge is already installed, you can instead keep the release tarball in a permanent directory and run the following with the same DSH CLI that the app uses.

```powershell
dsh plugin --profile web add ./dsh-go-voice-input-0.2.0.tgz
```

The installer keeps packages under `%LOCALAPPDATA%\dsh-go-voice-input\packages`. Keep those files while installed. To remove just this plugin, run `dsh plugin --profile web remove dsh-go-voice-input` and restart the local engine.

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

The [bridge limits](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/runtime/bridge/dsh-go-bridge/lib/native/limits.js) allow 60 seconds per action and 2,000 characters per insert. Each clip is limited to 40 seconds with a combined confirmation and recording budget of 45 seconds. Use multiple clips for a longer draft.

The plugin requests no chat text and stores no recording on disk. The selected ASR service receives the audio. The bridge and client receive the transcript. The plugin uses the Windows Host's default input device. It registers no global hotkey. Cancelling while transcribing stops the request but cannot recall audio already sent.

If the dock is missing, check that the active Host runs the web profile, both bundles are enabled, and the bridge's HTTP and WebSocket routes are reachable. Expand the dock or use **Voice · F8**. A relay or pure agent-only connection may lack these controls. Check the default input device and Windows microphone permissions if capture fails. DeepSeek Harness Desktop has its own profile.

## Build from source

Use an x64 Developer Command Prompt with MSVC, the Windows SDK, Node.js 22.19+ and npm. The native module uses Node-API v8. The default SDK comes from the node-gyp cache for Node 24.11.1. Alternatively, set `NODE_SDK_DIR` to a directory containing `include/node/node_api.h` and `x64/node.lib` and skip the first command.

```powershell
npx --yes node-gyp@11.5.0 install 24.11.1 --arch=x64
npm ci --ignore-scripts
npm test
npm run build
npm run bundle
powershell -NoProfile -File scripts/package-release.ps1
```

The build loads the native module and checks its architecture, F8 press detection and a silent WAV. Tests use a simulated recording device. Packaging writes the tarball, ZIP and checksums to `dist`. Use an isolated `DSH_HOME` for Host tests.

[MIT](LICENSE) · Independent project, unaffiliated with DSH Go or DeepSeek.

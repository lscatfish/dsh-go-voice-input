# DSH Go Voice Input

[简体中文](README.zh-CN.md) · [Windows download](https://github.com/lscatfish/dsh-go-voice-input/releases/latest)

Dictate into the DSH Go composer on Windows x64 with an OpenAI-compatible transcription service. The transcript goes into the draft. You decide when to send.

Version 0.2.1 uses a [native composer dock](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/app/lib/ui/plugins/native/native_dock_slot.dart). A single npm tarball includes the plugin and `recorder.node`. The Host loads the Windows x64 recorder directly into Node.js. No separate recorder executable, pop-up, model download, DeepSeek voice bundle or custom app build is needed.

## Dictate

1. In a local chat, click **Start** in **Dictation** and speak. The button becomes **Stop** and the dock shows the microphone level.
2. Click **Stop** to close the microphone and transcribe into your draft. Review the text before sending.

You can also click **Voice** above the composer twice, once to start and once to stop. Keep DSH Go in front and finish in the same chat. Clicking **Cancel**, switching windows during capture or disconnecting discards the recording.

## Install on Windows

1. Start a **local** DSH session in DSH Go once. This release targets Windows x64, DSH Go 2.3.0, its local DSH **web** profile and `dsh-go-bridge` 0.5.0. The installer expects DSH in the app's `data\node` directory. The tested Host is `0.4.0-rc.2`. The manifest also accepts `0.4.1-alpha.1`.
2. Download `dsh-go-voice-input-0.2.1-windows-x64.zip` from [Releases](https://github.com/lscatfish/dsh-go-voice-input/releases/latest). Verify it against the release's `SHA256SUMS`, extract it and review `Install.ps1`. Both the script and the native module are unsigned. Run **Install.cmd**. For a portable install, run `.\Install.ps1 -DshGoDir 'path to the app folder'` in PowerShell.
3. If the bridge is missing, the installer asks before installing it. The public ZIP fetches the [upstream bridge source](https://github.com/ccch1mneyyy/dsh-Go/tree/6887ed0eb319a85e6316b33834aa3fe3e88939b0/runtime/bridge/dsh-go-bridge) with Git and packs it with npm. DSH may also need registry access for dependencies. The bridge adds other host integrations and the Companion preset. Only install it on a trusted Host.
4. Configure transcription below. Restart the local DSH web engine and open a chat on **This computer**. When using an external agent, open a local DSH session first to bring the bridge online. The installer upgrades v0.1.0 or v0.2.0 in place and preserves the ASR configuration.

If the bridge is already installed, you can instead keep the release tarball in a permanent directory and run the following with the same DSH CLI that the app uses.

```powershell
dsh plugin --profile web add ./dsh-go-voice-input-0.2.1.tgz
```

The installer keeps packages under `%LOCALAPPDATA%\dsh-go-voice-input\packages`. Keep those files while installed. To remove just this plugin, run `dsh plugin --profile web remove dsh-go-voice-input` and restart the local engine.

## Connect an ASR service

The format and default file are shared with [dsh-custom-asr](https://github.com/lscatfish/dsh-custom-asr). Copy [config.example.json](config.example.json) to `%LOCALAPPDATA%\dsh-custom-asr\config.json` on the Windows Host or set `DSH_ASR_CONFIG` to an absolute file path in its environment. Use a real model ID and full transcription URL. Save the raw API key in a separate file. The plugin reads the configuration when each recording starts.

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

Recording and transcription use separate taps. There is no countdown. The [bridge's 60-second wait](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/runtime/bridge/dsh-go-bridge/lib/native/limits.js) starts only after you click Stop. Audio grows in memory up to 64 MiB (about 35 minutes). At capacity the microphone closes. Click **Stop** to submit what was recorded. Your service may have a smaller upload limit.

Results normally appear automatically. If transcription takes over 55 seconds, it continues in the background. Click **Insert** when ready. A tap can insert four sections of up to 2,000 characters each. For transcripts over 8,000 characters, click **Insert** again for the remainder.

The plugin requests no chat text and stores no recording on disk. It uses the default Windows input device. Your ASR service receives the audio. The bridge and client receive the transcript. Cancellation cannot recall audio that has already been uploaded.

Use a direct local connection from the Windows DSH Go client. The plugin checks the foreground window, recent user activity and whether the same DSH Go process owns both loopback connections for the tap and native stream. It does not read keystrokes or other HTTP payloads. If the controls are missing or unresponsive, restart the local DSH web engine and open a local chat. Check both bundles, the WebSocket connection, Windows microphone permissions and the default input device. DeepSeek Harness Desktop has its own profile.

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

The build loads the native module and checks its architecture, invalid client rejection and a silent WAV. Tests use a simulated recording device. Packaging writes the tarball, ZIP and checksums to `dist`. Use an isolated `DSH_HOME` for Host tests.

[MIT](LICENSE) · Independent project, unaffiliated with DSH Go or DeepSeek.

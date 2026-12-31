# DSH Go 语音输入

[English](README.md) · [下载 Windows 安装包](https://github.com/lscatfish/dsh-go-voice-input/releases/latest)

在 Windows 版 DSH Go 输入框上方增加 **语音输入**。点一下，电脑会弹出录音窗口。点 **开始录音**，说完点 **停止并转写**，文字会填进当前草稿，由你检查后发送。

插件通过 [DSH Go 输入框扩展](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/docs/plugins/slots.md) 调用随包提供的 Windows 录音程序，语音交给你配置的 OpenAI 兼容转写服务。无需改客户端、下载模型或启用 DeepSeek 官方语音包。

## 安装

1. 在 Windows x64 的 DSH Go 里先打开一次「本机」的 DSH 会话。已用 DSH Go 2.3.0 附带的 DSH `0.4.0-rc.2` 和 `dsh-go-bridge` 0.5.0 验证主机协议。清单同时允许 DSH `0.4.1-alpha.1`。
2. 到 [发布页](https://github.com/lscatfish/dsh-go-voice-input/releases/latest) 下载 `dsh-go-voice-input-0.1.0-windows-x64.zip`，对照发布页的 `SHA256SUMS` 校验后解压。脚本和录音程序未签名。核对来源并查看脚本后，双击 **Install.cmd**。便携版可在 PowerShell 执行 `.\Install.ps1 -DshGoDir '应用所在目录'`。脚本需要应用目录下的 `data\node` 已装有 DSH。
3. 如果提示缺少桥接组件，按 **Y** 同意安装，回车确认。公开版安装程序用 Git 下载[固定版本的上游源码](https://github.com/ccch1mneyyy/dsh-Go/tree/6887ed0eb319a85e6316b33834aa3fe3e88939b0/runtime/bridge/dsh-go-bridge)，用 npm 打包，DSH 安装依赖时可能还需联网。桥接也会带来其他主机功能和「伙伴」预设，请只装在可信主机上。
4. 按下文配置转写服务，重启本机的 DSH Web 引擎，打开本机会话，输入框上方就能看到 **语音输入**。在其他 Agent 会话里使用时，先打开一次本机 DSH 会话，让桥接上线。

已有桥接组件时，也可以把发布页的 `.tgz` 保存在固定目录，再用 DSH Go 所用的 DSH 命令行安装。

```powershell
dsh plugin --profile web add ./dsh-go-voice-input-0.1.0.tgz
```

安装器把包放在 `%LOCALAPPDATA%\dsh-go-voice-input\packages`，安装期间请保留此目录。安装器保留已注册的插件与已有 ASR 配置。要卸载语音插件，执行 `dsh plugin --profile web remove dsh-go-voice-input` 并重启本机引擎。

## 配置转写服务

与 [dsh-custom-asr](https://github.com/lscatfish/dsh-custom-asr) 共用配置。把 [config.example.json](config.example.json) 复制到 Windows 主机的 `%LOCALAPPDATA%\dsh-custom-asr\config.json`。也可以在主机环境中用 `DSH_ASR_CONFIG` 指定绝对路径。填写实际的模型名和完整转写地址，密钥单独存放。插件每次点击都会重新读取配置。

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

- 只用一台服务时省略 `fallback`。两个地址分别配置密钥，`apiKeyFile` 指向纯文本密钥文件，`apiKeyEnv` 填环境变量名，二选一。无需鉴权时都省略。私有证书用 `caFile`，相对路径从配置文件所在目录计算。连接超时 `connectTimeoutMs` 范围为 100 至 60,000 毫秒，默认 10,000。
- 除回环 IP 外要求 HTTPS。地址中不能放账号、查询串或片段。插件用 multipart 提交 `model`、`response_format=json` 和 `file`，文件为 16 kHz 单声道 PCM16 WAV，服务返回含字符串字段 `text` 的 JSON。
- 主服务连接失败或返回 502、503、504 时，插件最多向备用地址重发一次原录音。请只配置可信的服务。插件拒绝跟随跳转，鉴权失败、限流和取消均不会触发备用请求。已经发出的音频无法撤回。

## 时长、隐私和排查

- 录音窗口等待本机确认 15 秒。按 **Esc** 或关窗丢弃录音。录音倒计时归零会自动转写。[桥接协议](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/runtime/bridge/dsh-go-bridge/lib/native/limits.js) 限制一次操作最多 60 秒，单次回填最多 2,000 个字符。录音最长 40 秒，确认较晚时会缩短。长段落可以分次录入同一草稿。
- 插件不申请读取聊天内容，录音在内存中传递，不写入磁盘。配置的转写服务接收音频，桥接与客户端接收识别文字。使用的是运行插件的 Windows 电脑麦克风，需要可交互的桌面。
- 按钮没出现时，确认当前主机已运行 DSH 的 `web` 配置，插件与桥接都已启用，桥接的 HTTP 和 WebSocket 路由可达。只启动 Agent 主机或通过中转连接时，按钮可能不可用。录音失败时检查 Windows 的麦克风权限。
- DeepSeek Harness 桌面端有独立的 `desktop` 配置。本项目装在 DSH Go 本机的 `web` 配置中。

## 构建

在装有 MSVC、Windows SDK、Node.js 22.19+ 和 npm 的 x64 开发者命令行里执行以下命令。

```powershell
npm ci --ignore-scripts
npm test
npm run build
npm run bundle
powershell -NoProfile -File scripts/package-release.ps1
```

构建时会验证录音程序架构、静音 WAV 和隐藏窗口的创建与关闭，不启用麦克风。产物在 `dist` 下。宿主联调请使用独立的 `DSH_HOME`。

[MIT 许可证](LICENSE) · 社区独立项目。

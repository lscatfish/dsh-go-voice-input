# DSH Go 语音输入

[English](README.md) · [下载 Windows 安装包](https://github.com/lscatfish/dsh-go-voice-input/releases/latest)

在 Windows 版 DSH Go 的聊天输入框上方录音和转写。语音发到你自己的 OpenAI 兼容转写服务，识别结果插入当前草稿，由你检查后发送。

v0.2.1 将录音放进了[原生聊天栏](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/app/lib/ui/plugins/native/native_dock_slot.dart)。一个 npm 格式的 `.tgz` 包含插件和 Windows x64 的 `recorder.node`。录音模块由主机的 Node.js 直接加载，整个过程留在聊天页内。无需独立录音程序、客户端重编译、模型下载或 DeepSeek 官方语音包。

## 使用

1. 在本机会话的 **语音输入** 栏点 **开始**，直接说话。按钮会原位切换为 **结束**，旁边显示录音状态和音量。
2. 说完点 **结束**。麦克风立即关闭，识别结果填入草稿，确认后再发送。

也可以直接点输入框上方的 **语音**，再点一次结束。录音中点 **取消**、切出 DSH Go 窗口或断开本机连接，会丢弃这段录音。保持 DSH Go 在前台，并在同一会话中结束。

## 安装

1. 在 Windows x64 的 DSH Go 里先打开一次「本机」的 DSH 会话。已用 DSH Go 2.3.0 附带的 DSH `0.4.0-rc.2` 和 `dsh-go-bridge` 0.5.0 验证主机协议。清单同时允许 DSH `0.4.1-alpha.1`。
2. 到 [发布页](https://github.com/lscatfish/dsh-go-voice-input/releases/latest) 下载 `dsh-go-voice-input-0.2.1-windows-x64.zip`，对照发布页的 `SHA256SUMS` 校验后解压。脚本和原生模块未签名。核对来源并查看脚本后，双击 **Install.cmd**。便携版可在 PowerShell 执行 `.\Install.ps1 -DshGoDir '应用所在目录'`。脚本需要应用目录下的 `data\node` 已装有 DSH。
3. 如果提示缺少桥接组件，按 **Y** 同意安装，回车确认。公开版安装程序用 Git 下载[固定版本的上游源码](https://github.com/ccch1mneyyy/dsh-Go/tree/6887ed0eb319a85e6316b33834aa3fe3e88939b0/runtime/bridge/dsh-go-bridge)，用 npm 打包，DSH 安装依赖时可能还需联网。桥接也会带来其他主机功能和「伙伴」预设，请只装在可信主机上。
4. 按下文配置转写服务，重启本机的 DSH Web 引擎，打开本机会话。其他 Agent 会话需要本机 DSH 的桥接保持在线。已有 v0.1.0 或 v0.2.0 时安装器会直接升级该插件，保留原 ASR 配置。

已有桥接组件时，也可以把发布页的 `.tgz` 保存在固定目录，再用 DSH Go 所用的 DSH 命令行安装。

```powershell
dsh plugin --profile web add ./dsh-go-voice-input-0.2.1.tgz
```

安装器把包放在 `%LOCALAPPDATA%\dsh-go-voice-input\packages`，安装期间请保留此目录。要卸载语音插件，执行 `dsh plugin --profile web remove dsh-go-voice-input` 并重启本机引擎。

## 配置转写服务

与 [dsh-custom-asr](https://github.com/lscatfish/dsh-custom-asr) 共用配置。把 [config.example.json](config.example.json) 复制到 Windows 主机的 `%LOCALAPPDATA%\dsh-custom-asr\config.json`。也可以在主机环境中用 `DSH_ASR_CONFIG` 指定绝对路径。填写实际的模型名和完整转写地址，密钥单独存放。每次开始录音都会重新读取配置。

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

- 开始录音与结束转写分开处理。录音没有倒计时，也不受[桥接协议](https://github.com/ccch1mneyyy/dsh-Go/blob/v2.3.0/runtime/bridge/dsh-go-bridge/lib/native/limits.js)的 60 秒等待限制。音频按需占用内存，单次最多 64 MiB（约 35 分钟）。达到容量后自动关闭麦克风，点 **结束** 才会上传已录内容。服务端可能另设上传限制。
- 点 **结束** 后通常自动回填。若识别超过 55 秒，会在后台继续等待服务，完成后请点 **填入草稿**。桥接每次最多插入四段、每段 2,000 个字符。超过 8,000 个字符时，再点 **填入草稿** 插入余下内容。
- 插件使用 Windows 默认麦克风，不申请读取聊天内容，不把录音写入文件。转写服务接收音频，桥接与客户端接收识别文字。转写阶段取消可停止等待，已经上传的音频无法撤回。
- 只支持这台电脑上的 DSH Go 直接连接本机 DSH 主机。插件核验前台窗口、最近的本机操作，以及按钮请求和语音栏连接是否属于同一 DSH Go 进程。核验只使用本机回环连接信息，不读取按键、聊天内容或其他请求的正文。
- 找不到入口或点击无响应时，重启本机 DSH Web 引擎，打开本机会话，确认桥接、语音插件和 WebSocket 正常，检查 Windows 麦克风权限和默认输入设备。DeepSeek Harness 桌面端使用独立的 `desktop` 配置。

## 构建

使用 Windows x64、MSVC、Windows SDK、Node.js 22.19+ 和 npm。构建使用稳定的 Node-API v8。默认读取 node-gyp 缓存中的 Node.js 24.11.1 开发文件，也可以设置 `NODE_SDK_DIR` 指向含 `include/node/node_api.h` 与 `x64/node.lib` 的目录。在 x64 开发者命令行执行以下命令。

```powershell
npx --yes node-gyp@11.5.0 install 24.11.1 --arch=x64
npm ci --ignore-scripts
npm test
npm run build
npm run bundle
powershell -NoProfile -File scripts/package-release.ps1
```

构建会检查 `.node` 架构、加载、本机连接校验和静音 WAV。单元测试使用模拟录音设备，不启用麦克风。产物在 `dist` 下。宿主联调请使用独立的 `DSH_HOME`。

[MIT 许可证](LICENSE) · 社区独立项目。

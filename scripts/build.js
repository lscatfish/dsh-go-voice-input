import { existsSync, mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Use an x64 Windows build host.')
const sdk = resolve(process.env.NODE_SDK_DIR || join(process.env.LOCALAPPDATA, 'node-gyp', 'Cache', '24.11.1'))
const include = join(sdk, 'include', 'node')
const lib = join(sdk, 'x64', 'node.lib')
if (!existsSync(join(include, 'node_api.h')) || !existsSync(lib)) {
  throw new Error('Set NODE_SDK_DIR to an x64 Node SDK containing include/node/node_api.h and x64/node.lib.')
}
for (const dir of ['bin', 'build', 'dist']) mkdirSync(dir, { recursive: true })
const build = spawnSync('cl.exe', [
  '/nologo', '/W4', '/WX', '/std:c++17', '/EHsc', '/O2', '/MT', '/utf-8', '/permissive-',
  '/DNAPI_VERSION=8', '/DUNICODE', '/D_UNICODE', '/LD', '/I' + include,
  '/Fo:build/recorder.obj', 'native/recorder.cpp',
  '/link', '/OUT:bin/recorder.node', '/IMPLIB:build/recorder.lib', '/MACHINE:X64',
  '/INCREMENTAL:NO', '/MANIFEST:EMBED', '/Brepro', lib, 'user32.lib', 'winmm.lib', 'iphlpapi.lib', 'ws2_32.lib',
], { stdio: 'inherit', windowsHide: true })
if (build.error) throw new Error('Use an x64 Developer Command Prompt with MSVC and the Windows SDK.')
if (build.status !== 0) process.exit(build.status ?? 1)
await import('./verify-binary.js')

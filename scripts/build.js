import { mkdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Use an x64 Windows build host.')
for (const dir of ['bin', 'build', 'dist']) mkdirSync(dir, { recursive: true })
const build = spawnSync('cl.exe', [
  '/nologo', '/W4', '/WX', '/std:c++17', '/EHsc', '/O2', '/MT', '/utf-8', '/permissive-',
  '/DUNICODE', '/D_UNICODE', '/Fo:build/main.obj', '/Fe:bin/dsh-go-recorder.exe', 'native/main.cpp',
  '/link', '/SUBSYSTEM:WINDOWS', '/MACHINE:X64', '/INCREMENTAL:NO', '/MANIFEST:EMBED', '/Brepro',
  'user32.lib', 'gdi32.lib', 'winmm.lib',
], { stdio: 'inherit', windowsHide: true })
if (build.error) throw new Error('Use an x64 Developer Command Prompt with MSVC and the Windows SDK.')
if (build.status !== 0) process.exit(build.status ?? 1)
await import('./verify-binary.js')

# DSH Go Voice Input

- Read both READMEs. Verify the Git root and working tree before editing. Keep the English and Chinese install steps aligned.
- Keep this project independent of any private ASR setup. Use reserved examples in docs and tests. Keep keys, certificates, real endpoints, recordings, transcripts, tokens and local paths out of Git, build logs and public archives.
- The plugin contributes one composer action and one live dock. Keep capture in the Node-API module. Require a fresh local F8 press with DSH Go in the foreground, and stop on focus loss, disconnect or unload. Return inserts only to the initiating action and never submit drafts. Keep TLS checks, separate endpoint credentials, cancellation and the bridge time limits intact.
- Run npm ci --ignore-scripts and npm test. On Windows build with an x64 MSVC environment, then run npm run build, npm run bundle and scripts/package-release.ps1. Use an isolated DSH_HOME and user data directories for Host and installer tests. Use public fixtures for authorized service checks.
- Keep generated artifacts, local settings and upstream sources outside Git. Before publication check the full history, tagger, author and committer identities, file allowlists, PE metadata and release archives. Publish only the reviewed public files.

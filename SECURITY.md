# Security

## Reporting a vulnerability

Please do not open a public issue. Use [private vulnerability reporting](https://github.com/Archeos-Project/Archeos/security/advisories/new) on GitHub, with the steps to reproduce the problem and the version concerned.

Only the latest version receives fixes.

## What to expect from Archeos

- The studied file is read, never run.
- The application makes no network request and has no automatic update.
- Rules and presets are data. They cannot run code, but a costly rule can slow a project down; Archeos turns off a rule that stopped it.
- The page runs isolated from Node.js, with a strict content security policy.

A way around any of these is a vulnerability. The installer is not signed: check the SHA-256 checksums given with each release.

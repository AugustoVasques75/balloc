# Balloc monorepo

[![CodeQL](https://img.shields.io/badge/CodeQL-analysis%20enabled-blue?logo=github)](https://github.com/AugustoVasques75/balloc/security/code-scanning)

This repository uses npm Workspaces. The Balloc package is maintained in `packages/balloc`.

## Requirements

- Node.js >= 18
- npm with Workspaces support

## Commands

```sh
npm install
npm run build
npm test
```

To run a package-specific command, use `npm run <script> --workspace=balloc`.

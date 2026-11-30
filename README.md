# Balloc monorepo

[![CodeQL](https://github.com/AugustoVasques75/balloc/actions/workflows/github-code-scanning/codeql/badge.svg?branch=main)](https://github.com/AugustoVasques75/balloc/actions/workflows/github-code-scanning/codeql)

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

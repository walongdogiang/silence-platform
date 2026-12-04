---
paths:
  - "packages/protocol/**"
  - "apps/studio/src/renderer/types.ts"
  - "apps/studio/src/renderer/global.d.ts"
---

# Protocol

- Source of truth: `packages/protocol` (TS). The Rust copy (`crates/protocol`) was removed in T-035.
- Studio does not import `@silence/protocol` yet. `apps/studio/src/renderer/types.ts` and `global.d.ts` are copies — do not update only those files.
- RPC methods are registered in `packages/core/src/core.ts` (`server.register`); Studio main routes them in `apps/studio/src/main/coreRoute.ts`. A new method or field changes the core handler, the protocol type and the renderer caller together.

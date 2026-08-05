---
name: OpenAPI integer compatibility
description: Compatibility lesson for generated Zod schemas in the current workspace.
---

When authoring OpenAPI contracts in this workspace, prefer `type: number` for values that need to flow through the generated Zod package. The current generator emits `zod.int()` for OpenAPI integer fields, while the installed Zod runtime does not expose that helper.

**Why:** Code generation succeeds, but the chained workspace typecheck fails after generation if an integer schema is present.

**How to apply:** Use numeric schemas and enforce whole-number semantics explicitly in handwritten route validation when a field truly must be integral; revisit this rule if the generator or Zod version changes.
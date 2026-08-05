---
name: Gemini model availability
description: Provider compatibility lesson for the server-side Gemini integration.
---

The API key can be valid while an older Gemini model is unavailable to new users. The server should use a currently supported flash model, validate its JSON output, and retain a safe local response when the provider is unavailable.

**Why:** A live request initially returned a provider 404 specifically because the older model was no longer available to new users; switching models restored Gemini-generated advisory output without changing the client contract.

**How to apply:** Treat model availability errors separately from invalid credentials, keep the model configurable in the server adapter, and never expose provider errors or secrets to the browser.
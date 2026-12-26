---
name: Promises passed from server pages to client components
description: A server-streamed promise is only a thenable, so chaining on its then() crashes the page.
---
A promise passed as a prop from a server page to a client component has a `then` that returns nothing. Wrap it in `Promise.resolve(...)` before chaining `.then().catch()`.

**Why:** chaining directly threw a TypeError and took down both staff calendar pages ("Unable to load this page", Dec 2026), while server logs looked healthy.

**How to apply:** tests for such props must pass a thenable whose `then` returns undefined; a real promise hides the bug.

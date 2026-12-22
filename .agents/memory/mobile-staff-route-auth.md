---
name: Phone access to portal staff routes
description: How to let the mobile app call a portal route without breaking web or agent access
---

To let the phone call a cookie-only staff route, add a separate path that runs only when an Authorization header is present. Leave the web path's existing session helper untouched.

**Why:** delegated agents (MCP, Ask or jump) run these same handlers through the existing helpers, and route tests stub them. Swapping in one shared bearer-or-cookie helper broke both (Dec 22, 2026).

**How to apply:** any time a portal route is opened to mobile.

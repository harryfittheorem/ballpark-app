---
name: Workflow process lifecycle
description: Removing a temporary workflow may leave its server process holding the preview port.
---

Workflow configuration state is not proof of process termination. Confirm
that a temporary server released the preview port before restoring the app.

**Why:** A removed workflow can leave a server process holding its port.

**How to apply:** Verify process identity before stopping a leftover server;
never kill arbitrary processes merely because they hold a port.

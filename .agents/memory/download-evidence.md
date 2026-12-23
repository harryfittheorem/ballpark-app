---
name: Browser download evidence
description: Distinguishing a remote browser instrumentation gap from a failed CSV download.
---
Do not infer success or failure from a remote browser toast or missing download event alone.

**Why:** The remote Stagehand session did not expose completed downloads or CDP file access even when the same synthetic component downloaded successfully in isolated Chromium.

**How to apply:** For file verification use a download-capable offline browser test with synthetic data, register the event before clicking, await saveAs and read the file back.

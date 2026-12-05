---
name: Meta reporting priorities
description: User's reason for preferring stored reports over live Facebook fetching
---

Ads Manager should prioritize minimizing Facebook API calls. Revisiting the
screen must reuse stored reporting data rather than trigger a provider refresh
on every visit, and users should see when it was last successfully synced.

Campaign, ad-set and ad relationships should also be saved during the regular
reporting import, so drilling into a campaign does not start a separate Facebook
import for each level.

Opening an ad should show saved details by default, with a separate explicit
Live Meta preview action. The user approved this to avoid live calls during
ordinary ad inspection.

**Why:** The user is concerned about Facebook throttling or blocking excessive
requests, as well as the delay caused by fetching reports while navigating.

**How to apply:** Preserve this behavior when adding reporting tabs or agent
tools. Sharing saved results is preferable to adding independent live fetches.

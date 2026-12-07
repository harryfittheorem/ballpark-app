---
name: CRM contact projection composition
description: Avoid recursive optional-fixture wrappers when sales and custom data are installed in different orders.
---
Compose optional Contacts annotations from stable base projections, not by capturing another optional feature's mutable public wrapper.

**Why:** Installing the custom-data registry after sales can capture the sales wrapper; capturing the custom wrapper again on sales upgrade creates an indirect recursion. Each feature works alone, so isolated feature tests do not catch this.

**How to apply:** Verify both installation orders and repeated upgrades when changing Contacts projections. Preserve workspace profile enrichment, custom values and independent sales links without making ordinary opportunities require the optional registry.

---
name: Staff attendance and Manage Session
description: How phone and web check-in, no-show, cancel and coach assignment should behave; read first for follow-up bug screenshots.
---
Scope: phone Today ("Who's coming"), Who's Here, Manage Session (GM/admin/owner) and the web check-in board and calendar. As of 2026-12-24 it was tested only with faked server calls and sample data; the user planned to test it live on the phone and report problems with screenshots.

- Check-in is staff-only. Parent self check-in is deliberately hidden (user decision, 2026-12-24): the web has none and its database function was not installed. It was once a planned feature, so restoring it needs the user's approval.
- The action is labelled "Check In" on phone and web (user decision). A completed member booking reads "Checked in"; lead and sales surfaces keep "Showed".
- A member no-show can be undone until the session day ends at the gym (user approved, applied to the shared database). Undo is a correction: it must not start CRM appointment automations.
- Who cancelled decides the credit (user approved, applied to the shared database): gym cancellations and whole-session cancels always return it through the gym-cancel function; a member's request follows the tenant cut-off. Every new staff cancel path must carry that choice and never write the cancelled status directly.
- A row changes only after the server saves; show a loader while saving and a plain-language result, never an internal code.
- The database alone decides credit return on cancel (by the cancellation window), so offer no refund switch.
- Cancelled bookings must not create session cards, unless someone is on the waitlist.
- Lead appointments record outcomes through the web calendar path, not the member booking calls.

**Why:** the phone used to change the screen before saving and built cards from cancelled bookings, which looked like dead buttons and cards that came back.

**How to apply:** for a new report, first ask whether the phone app was updated (republishing the web portal does not update it), then read the request logs and the live booking statuses before changing code.

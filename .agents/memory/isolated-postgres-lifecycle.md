---
name: Isolated PostgreSQL lifecycle
description: Keep development rehearsal databases inside managed workflows, not detached one-off shells.
---

An isolated PostgreSQL rehearsal that must survive between browser/API requests
must run under a managed workflow with a foreground process kept alive. A
successful `pg_ctl start` from a one-off shell is not proof the database remains
available after that tool call.

**Why:** Process lifetime from a one-off tool is not guaranteed to extend to
later requests; a readiness result alone does not establish service lifetime.

**How to apply:** Use a managed rehearsal workflow and confirm the Unix socket
from a subsequent tool call before starting browser tests. Keep cluster files
under ignored generated output, separate from the shared Supabase target.

`pg_ctl status` can report a stopped rehearsal as running after sandbox resume
when the PID in `postmaster.pid` has been reused by an unrelated process.

**Why:** A resumed private rehearsal had no PostgreSQL socket, but its recorded
PID belonged to a Node/libuv worker. Restarting the workflow alone did not help.

**How to apply:** Check the socket and actual process identity before trusting
the PID marker. Never signal an unrelated PID. Remove only a proven stale
marker after confirming no PostgreSQL process owns that exact data directory;
preserve database files and restart through the managed workflow.

A task fork's private-database checks do not verify the main workspace's
already-running rehearsal schema after merge.

**Why:** Calendar code merged successfully while the persistent main rehearsal
still lacked its required database functions, so the first calendar load failed.

**How to apply:** Reconcile required schema against the exact running private
profile after merge. Verify its socket and data-directory identity, apply only
missing upgrades, and test the affected query with the intended role. Do not
reseed fixtures, reset the rehearsal, or apply private CRM schema to shared
Supabase merely to repair a staging mismatch.

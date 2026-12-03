---
name: Training Playbook uploads
description: Where Training Playbook videos and documents are stored, and the storage size cap that forced the split.
---
The Supabase storage project rejects any single object or bucket limit above 50 MB (the bucket's own 250 MB setting does not help), so Training Playbook videos upload directly to Mux and documents/images go to the private storage bucket (≤50 MB).

**Why:** a 250 MB video upload to storage fails with "object exceeded the maximum allowed size"; Mux also gives adaptive streaming like Trainual.
**How to apply:** new upload types for training should follow the same split; deleting a training video should also delete its Mux asset, not only the database row.

---
'crashdummy': minor
---

Rules can ship off until their precision is measured. The config now accepts `"on"` for a rule (`{ "rules": { "oracle/weak-matcher": "on" } }`) next to `"off"` and `{ "penalty": n }`, and `crashdummy explain <rule>` says when a rule ships off. Every rule is still on by default; which ones ship off will come from the labelled corpus (see `docs/precision.md`).

---
'@crashdummy/docs': patch
---

A file copied whole into another agent folder (for example the same skill in `.claude/skills`, `.cursor/skills` and `.agents/skills`) is now reported once per copy instead of once per section. Scores and dead tokens do not change. The agent format advises deleting a copied file only when every tool that loads it already reads each of its sections elsewhere (json: `removable: true`); a copy with a live section is kept and linked instead. A whole copy's json finding lists its dead sections as `deadLines`.

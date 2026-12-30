---
'@crashdummy/docs': minor
---

Token counts are now a range, such as `~74-100`, because AI models split the same text differently. The low end is a closer estimate than the old characters / 4, and the high end covers current Claude models. The json format keeps integer token fields (the low end) and adds `tokenHighFactor`.

The default output is now a summary with the findings. Run with `--verbose` to list every file with its tokens.

---
'sh-codemod': minor
---

`format` and `createEditor` now accept long flat command chains that previously hit the parser's depth limit. The parser still limits nested shell constructs.

---
'sh-codemod': minor
---

Pin `sh-ast` to `0.13.0`. `format` and `createEditor` now accept long flat command chains that previously hit the parser's depth limit. The parser still limits nested shell constructs.

In the Zsh dialect, reverse-subscript patterns such as `${a[(r)foo*]}` now parse. `createEditor().ast` represents reverse-subscript patterns as literal text, including any substitution syntax inside them.

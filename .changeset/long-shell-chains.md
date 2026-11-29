---
'sh-codemod': minor
---

Pin `sh-ast` to `0.13.0`. `format` and `createEditor` now accept long flat command chains that previously hit the parser's depth limit. The parser still limits nested shell constructs.

In the Zsh dialect, reverse-subscript patterns such as `${a[(r)foo*]}` now parse. `createEditor().ast` represents reverse-subscript patterns as literal text, including any substitution syntax inside them.

This upgrade inherits two known Zsh parser changes from `sh-ast@0.13.0`:

- In `${a[(r)${b[1]}]}`, the outer `Index` range stops immediately before the inner `]` in `${b[1]}`. Replacing that `Index` with `createEditor` leaves an extra `]}` in the source. The same cutoff causes `format` and `createEditor` to reject bracket classes in reverse subscripts, such as `${a[(r)foo[ab]]}`.
- `format` and `createEditor` reject an escaped closing bracket in a reverse-subscript pattern such as `${a[(r)foo\]bar]}`.

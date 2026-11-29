---
'sh-codemod': minor
---

Pin `sh-ast` to `0.13.0`. `format` and `createEditor` now accept long flat command chains that previously hit the parser's depth limit. The parser still limits nested shell constructs.

Since `sh-ast@0.11.0`, the Zsh parser reads the pattern after reverse-subscript flags as raw text up to the first `]` or `,`, or the end of input. The scan does not track bracket nesting, quotes, escapes, or command substitutions, so a delimiter inside any of them can end the pattern early. `format` and `createEditor` can reject the resulting syntax, and an accepted input can have a truncated `Index` range in the editor AST.

For patterns that parse, including some wildcard patterns that previously failed, the AST stores the scanned pattern as literal text. Any substitutions inside that text are opaque in the AST. `format` also prints two backslashes before an escaped comma where `sh-ast@0.10.0` preserved one.

- `${a[(r)${b[1]}]}` has an outer `Index` range that ends before the inner `]`. Replacing that `Index` leaves an extra `]}` in the source.
- `${a[(r)foo[ab]]}` is rejected because the scan stops at the bracket class's closing `]`.
- `${a[(r)$(printf a,b)]}` is rejected because the scan stops at the comma inside the substitution.

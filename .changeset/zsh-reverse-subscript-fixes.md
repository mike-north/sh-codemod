---
'sh-codemod': patch
---

Pin `sh-ast` to `0.14.0`. `format` and `createEditor` now support Zsh reverse-subscript patterns with bracket classes and substitutions, including `${a[(r)foo[ab]]}` and `${a[(r)$(printf a,b)]}`. Formatting preserves glob patterns, and editor traversal reaches substitutions inside them. Replacing the index in `${a[(r)${b[1]}]}` now replaces the complete index.

Here-document body edits use the closing position from `sh-ast`, so they preserve the closing word with escaped and quoted delimiters, including ANSI-C quoted delimiters. Editor replacements include literal carriage returns after a backslash. `format` preserves literal carriage returns in quoted here-document bodies and handles more line continuations in parameter expansions.

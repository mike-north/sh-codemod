# sh-codemod

## 0.3.0

### Minor Changes

- [#16](https://github.com/mike-north/sh-codemod/pull/16) [`09b4c94`](https://github.com/mike-north/sh-codemod/commit/09b4c9498441e66048cc92f158df5466c3e1a703) Thanks [@mike-north](https://github.com/mike-north)! - `format` and `createEditor` now accept long flat command chains that previously hit the parser's depth limit. The parser still limits nested shell constructs.

### Patch Changes

- [#19](https://github.com/mike-north/sh-codemod/pull/19) [`202c3b1`](https://github.com/mike-north/sh-codemod/commit/202c3b1ed28197d0741f7fd9be91fe0bfda6a5f4) Thanks [@mike-north](https://github.com/mike-north)! - Pin `sh-ast` to `0.14.0`. `format` and `createEditor` now support Zsh reverse-subscript patterns with bracket classes and substitutions, including `${a[(r)foo[ab]]}` and `${a[(r)$(printf a,b)]}`. Formatting preserves glob patterns, and editor traversal reaches substitutions inside them. Replacing the index in `${a[(r)${b[1]}]}` now replaces the complete index.

  Here-document body edits use the closing position from `sh-ast`, so they preserve the closing word with escaped and quoted delimiters, including ANSI-C quoted delimiters. Editor replacements include literal carriage returns after a backslash. `format` preserves literal carriage returns in quoted here-document bodies and handles more line continuations in parameter expansions.

## 0.2.0

### Minor Changes

- [#14](https://github.com/mike-north/sh-codemod/pull/14) [`43b1040`](https://github.com/mike-north/sh-codemod/commit/43b1040b9601c9bdd5e2543d6a351169a99d591e) Thanks [@mike-north-bot](https://github.com/mike-north-bot)! - Require the original AST objects when editing comments on statements, case items, and array elements. Read those objects from their owner's `Comments` array. Comments copied by `sh-ast`'s `walk` now throw `ForeignNodeError` when passed to the editor.

  Preserve statement terminators, including when replacement text supplies the same terminator. Refuse here-document body replacements when the closing delimiter cannot be located safely, and count a leading BOM when reporting UTF-16 syntax-error positions.

## 0.1.3

### Patch Changes

- [#9](https://github.com/mike-north/sh-codemod/pull/9) [`cb6ec62`](https://github.com/mike-north/sh-codemod/commit/cb6ec625f83aafc6d315f1370dc94d5f2913970b) Thanks [@mike-north](https://github.com/mike-north)! - Point the README at eslint-sh by name rather than by a repository link.

## 0.1.2

### Patch Changes

- [#3](https://github.com/mike-north/sh-codemod/pull/3) [`34b2c90`](https://github.com/mike-north/sh-codemod/commit/34b2c90039dc0973be56af42455267b763392e8f) Thanks [@mike-north](https://github.com/mike-north)! - Rewrite the README for users: what the package does, installation, a quickstart with real output, and the format and createEditor APIs.

## 0.1.1

### Patch Changes

- Standalone extraction. `dialect` now imports `LangVariant` from sh-ast and accepts its native numeric values, with Bash as the default. String labels are removed. Parser operation constraints remain authoritative: zero selects legacy Bash, while LangAuto is rejected. Error codes now use SH_CODEMOD. Formatting, source-preserving edits and ESM/CommonJS consumers retain their behavior.

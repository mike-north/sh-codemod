/** Zsh reverse-subscript patterns retain their syntax and expose editable nested nodes. */
import { LangZsh, walk } from 'sh-ast';
import { describe, expect, it } from 'vitest';
import { createEditor, format } from '../src/index.js';

describe('Zsh reverse subscripts', () => {
  /** Use the producer's dialect for both formatting and editor sessions. */
  const options = { dialect: LangZsh };

  /** Patterns exercise nested syntax, bracket classes and a plain wildcard. */
  const patterns = [
    '${a[(r)${b[1]}]}',
    '${a[(r)foo[ab]]}',
    '${a[(r)$(printf a,b)]}',
    '${a[(r)foo*]}',
    '${a[(r)foo[0-9]]}',
    '${a[(r)foo\\,bar]}',
  ];

  it.each(patterns)('formats %s without changing the pattern', (expansion) => {
    const source = `echo   ${expansion}  # keep\n`;
    const expected = `echo ${expansion} # keep\n`;
    expect(format(source, options)).toBe(expected);
    expect(format(expected, options)).toBe(expected);
  });

  it.each(patterns)('replaces the entire index of %s', (expansion) => {
    const source = `echo   ${expansion}  # keep\n`;
    const editor = createEditor(source, options);
    expect(editor.apply()).toBe(source);
    walk(editor.ast, (node) => {
      if (
        node?.Type === 'ParamExp' &&
        node.Param?.Value === 'a' &&
        node.Index
      ) {
        editor.replaceNode(node.Index, '1');
      }
      return true;
    });
    expect(editor.apply()).toBe('echo   ${a[1]}  # keep\n');
  });

  it('finds and edits both kinds of substitution inside patterns', () => {
    const editor = createEditor(
      'echo ${a[(r)${b[1]}]} ${a[(r)$(printf a,b)]}\n',
      options,
    );
    walk(editor.ast, (node) => {
      if (node?.Type === 'ParamExp' && node.Param?.Value === 'b') {
        editor.replaceNode(node, '${c[2]}');
      }
      if (node?.Type === 'CmdSubst') {
        editor.replaceNode(node, '$(printf c,d)');
      }
      return true;
    });
    expect(editor.apply()).toBe(
      'echo ${a[(r)${c[2]}]} ${a[(r)$(printf c,d)]}\n',
    );
  });
});

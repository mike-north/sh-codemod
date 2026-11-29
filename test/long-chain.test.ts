/** Flat command chains remain formattable and editable regardless of AST depth. */
import { walk, type Lit } from 'sh-ast';
import { expect, it } from 'vitest';
import { createEditor, format } from '../src/index.js';

it('formats a 3,000-link AND chain', () => {
  expect(format(`${'true&&'.repeat(3_000)}echo before\n`)).toBe(
    `${'true && '.repeat(3_000)}echo before\n`,
  );
});

it('edits the last command of a 3,000-link AND chain while preserving the source', () => {
  const prefix = 'true&&'.repeat(3_000);
  const editor = createEditor(`${prefix}echo before; # trailing comment\n`);
  let target: Lit | undefined;
  walk(editor.ast, (node) => {
    if (node?.Type === 'Lit' && node.Value === 'before') target = node;
    return true;
  });
  if (target === undefined) throw new Error('expected the final argument');
  editor.insertBefore(target, 'after ');
  editor.replaceNode(target, 'done');
  expect(editor.apply()).toBe(`${prefix}echo after done; # trailing comment\n`);
});

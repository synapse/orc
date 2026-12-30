import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FILE_READ_EXTENSIONS, RunInputError, readTextFile, resolveFileReadAnswers, resolveRunInput } from '../src/core/fileInputs.ts';

/** {{fileRead}} is limited to Markdown and text; the read enforces that even if a picker filter is bypassed. */
test('readTextFile reads .md and .txt files as UTF-8, case-insensitively', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-fileinputs-'));
  try {
    const md = path.join(dir, 'spec.MD');
    fs.writeFileSync(md, '# Spec\ncontents');
    assert.equal(readTextFile(md), '# Spec\ncontents');
    const txt = path.join(dir, 'notes.txt');
    fs.writeFileSync(txt, 'plain text');
    assert.equal(readTextFile(txt), 'plain text');
    assert.deepEqual(FILE_READ_EXTENSIONS, ['md', 'txt']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('path inspection failures are typed RunInputErrors instead of raw filesystem exceptions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-fileinputs-'));
  try {
    for (const [kind, value] of [['fileRead', 'bad\0.md'], ['filePath', 'bad\0.md']] as const) {
      assert.throws(
        () => resolveRunInput(kind, value, dir),
        (error: unknown) => error instanceof RunInputError,
        `${kind} wraps invalid-path stat failures`,
      );
    }
    assert.throws(
      () => readTextFile('bad\0.md'),
      (error: unknown) => error instanceof RunInputError && /cannot read/.test(error.message),
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('readTextFile refuses anything that is not Markdown or text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-fileinputs-'));
  try {
    const pdf = path.join(dir, 'spec.pdf');
    fs.writeFileSync(pdf, 'not markdown');
    assert.throws(() => readTextFile(pdf), /only reads \.md and \.txt files/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveRunInput keeps text answers verbatim and treats blank path answers as no answer', () => {
  // The GUI tolerates an untouched file field (fillAsks substitutes ''), so must the CLI.
  assert.equal(resolveRunInput('text', '  keep me  ', '/tmp'), '  keep me  ');
  assert.equal(resolveRunInput('fileRead', '', '/tmp'), '');
  assert.equal(resolveRunInput('fileRead', '   \n', '/tmp'), '');
  assert.equal(resolveRunInput('filePath', '  ', '/tmp'), '');
});

test('resolveRunInput trims, dequotes, and resolves path answers against the workflow cwd', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-resolve-'));
  try {
    const md = path.join(dir, 'spec.md');
    fs.writeFileSync(md, '# From the workflow cwd');
    assert.equal(resolveRunInput('fileRead', '  ./spec.md  \n', dir), '# From the workflow cwd');
    assert.equal(resolveRunInput('fileRead', path.join(dir, 'spec.md'), dir), '# From the workflow cwd');
    assert.equal(resolveRunInput('filePath', '"./spec.md"', dir), md);
    assert.equal(resolveRunInput('filePath', 'spec.md', dir), md);
    assert.equal(resolveRunInput('filePath', path.join(dir, 'spec.md'), '/elsewhere'), md, 'absolute answers ignore cwd');
    // filePath does not filter extensions — the picker never did.
    const bin = path.join(dir, 'data.bin');
    fs.writeFileSync(bin, 'binary-ish');
    assert.equal(resolveRunInput('filePath', 'data.bin', dir), bin);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveRunInput requires a filePath answer to name an existing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-resolve-'));
  try {
    assert.throws(() => resolveRunInput('filePath', 'missing.md', dir), /does not exist/);
    assert.throws(() => resolveRunInput('filePath', '.', dir), /is a directory/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveRunInput expands ~ against the home directory', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-home-'));
  const savedHome = process.env.HOME;
  const savedProfile = process.env.USERPROFILE;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  try {
    fs.writeFileSync(path.join(home, 'note.md'), 'home note');
    // An unexpanded '~/note.md' would resolve under the (bogus) cwd and fail, so this proves expansion.
    assert.equal(resolveRunInput('fileRead', '~/note.md', path.join(home, 'nowhere')), 'home note');
  } finally {
    if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
    if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('readTextFile rejects directories, missing files, dotfiles, oversized and binary files legibly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-fileinputs-'));
  try {
    fs.mkdirSync(path.join(dir, 'notes.md')); // a directory literally named like a Markdown file
    assert.throws(() => readTextFile(path.join(dir, 'notes.md')), /is a directory/);
    assert.throws(() => readTextFile(path.join(dir, 'missing.md')), /cannot find/);
    fs.writeFileSync(path.join(dir, '.md'), 'dotfile'); // a dotfile named ".md" has no extension
    assert.throws(() => readTextFile(path.join(dir, '.md')), /only reads \.md and \.txt files/);
    const big = path.join(dir, 'big.md');
    fs.writeFileSync(big, 'x'.repeat(1024 * 1024 + 1));
    assert.throws(() => readTextFile(big), /caps files at 1 MB/);
    const binary = path.join(dir, 'binary.md');
    fs.writeFileSync(binary, 'text\0with NUL');
    assert.throws(() => readTextFile(binary), /looks binary/);
    const invalid = path.join(dir, 'invalid.md');
    fs.writeFileSync(invalid, Buffer.from([0x41, 0xff, 0xfe, 0x42])); // invalid UTF-8, but no NUL
    assert.throws(() => readTextFile(invalid), /not valid UTF-8/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveRunInput does not expand ~user — only a bare ~ or ~/ is the home directory', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-tilde-'));
  try {
    // If ~orc-probe expanded against the home directory, the resolved path in the error would not be under dir.
    assert.throws(() => resolveRunInput('fileRead', '~orc-probe/x.md', dir), new RegExp(`cannot find "${path.join(dir, '~orc-probe/x.md')}"`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveFileReadAnswers swaps a {{fileRead}} path for its contents and leaves other answers alone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-fileread-answers-'));
  try {
    const md = path.join(dir, 'spec.md');
    fs.writeFileSync(md, '# From disk');
    const asks = [
      { key: 'Spec', title: 'Spec', kind: 'fileRead' as const },
      { key: 'Notes', title: 'Notes', kind: 'filePath' as const },
      { key: 'Task', title: 'Task', kind: 'text' as const },
    ];
    const answers = { Spec: './spec.md', Notes: './spec.md', Task: 'typed', Blank: '   ' };
    assert.deepEqual(resolveFileReadAnswers(asks, answers, dir), { Spec: '# From disk', Notes: './spec.md', Task: 'typed', Blank: '   ' });
    assert.equal(answers.Spec, './spec.md', 'the collected answers are not mutated');
    assert.deepEqual(resolveFileReadAnswers(asks, { Spec: '  ' }, dir), { Spec: '' }, 'a blank {{fileRead}} answer stays no answer');
    assert.throws(
      () => resolveFileReadAnswers(asks, { Spec: 'missing.md' }, dir),
      (error: unknown) => error instanceof RunInputError && /"Spec": \{\{fileRead\}\} cannot find/.test(error.message),
      'a missing picked file fails by title as a typed input error',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveFileReadAnswers keeps multi-line legacy {{fileRead}} contents verbatim', () => {
  // Automations saved before the dialog showed a path stored the picked file's contents as the answer.
  const asks = [{ key: 'Spec', title: 'Spec', kind: 'fileRead' as const }];
  const legacy = '# Saved contents\nsecond line';
  assert.deepEqual(resolveFileReadAnswers(asks, { Spec: legacy }, '/tmp'), { Spec: legacy });
});

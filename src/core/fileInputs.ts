import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AskDefinition, RunInputKind } from './asks.ts';

/** A bad user-supplied run answer (missing/invalid file path or unreadable file) — a 4xx, not a server failure. */
export class RunInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunInputError';
  }
}

/** The only extensions `{{fileRead}}` accepts: the native picker filters to these and the read enforces them. */
export const FILE_READ_EXTENSIONS = ['md', 'txt'];

/** Cap for `{{fileRead}}` files: the main process reads synchronously, so an unbounded file would freeze the app. */
export const MAX_FILE_READ_BYTES = 1024 * 1024;

/** Read a `{{fileRead}}` answer: Markdown and text files only, as UTF-8 text. */
export function readTextFile(file: string): string {
  // extname, not endsWith: a dotfile literally named ".md" has no extension and is no more a Markdown file.
  if (!FILE_READ_EXTENSIONS.includes(path.extname(file).slice(1).toLowerCase())) {
    throw new RunInputError(`{{fileRead}} only reads .${FILE_READ_EXTENSIONS.join(' and .')} files`);
  }
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(file, { throwIfNoEntry: false });
  } catch (error) {
    throw new RunInputError(`{{fileRead}} cannot read "${file}": ${(error as Error).message}`);
  }
  if (!stat) throw new RunInputError(`{{fileRead}} cannot find "${file}"`);
  if (stat.isDirectory()) throw new RunInputError(`{{fileRead}} needs a file, but "${file}" is a directory`);
  if (stat.size > MAX_FILE_READ_BYTES) {
    throw new RunInputError(`{{fileRead}} caps files at ${MAX_FILE_READ_BYTES / 1024 / 1024} MB — "${file}" is ${(stat.size / 1024 / 1024).toFixed(1)} MB`);
  }
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch (error) {
    throw new RunInputError(`{{fileRead}} cannot read "${file}": ${(error as Error).message}`);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new RunInputError(`{{fileRead}} only reads text — "${file}" is not valid UTF-8`);
  }
  if (text.includes('\0')) throw new RunInputError(`{{fileRead}} only reads text — "${file}" contains NUL bytes and looks binary`);
  return text;
}

/** What a path names on disk: an existing file, a directory, or nothing. The typed-answer check lives in resolveRunInput. */
function fileKind(file: string): 'file' | 'missing' | 'directory' {
  let stat: fs.Stats | undefined;
  try {
    stat = fs.statSync(file, { throwIfNoEntry: false });
  } catch (error) {
    throw new RunInputError(`cannot read "${file}": ${(error as Error).message}`);
  }
  if (!stat) return 'missing';
  return stat.isDirectory() ? 'directory' : 'file';
}

/**
 * Normalize a typed answer into what the GUI picker would have produced — the CLI, the sub-workflow
 * input, and the GUI run-start check all resolve through here, so one answer string means one path
 * everywhere. Text answers keep their whitespace (the GUI textarea does the same). Path answers are
 * trimmed, may be quoted, expand a leading `~`, and resolve against the workflow's cwd instead of the
 * process cwd; a blank answer means "no answer" — the same '' fillAsks substitutes for an untouched GUI
 * field. A `{{filePath}}` answer must name an existing file: the picker guarantees that, so a typed
 * path has to too.
 */
export function resolveRunInput(kind: RunInputKind, answer: string, cwd: string): string {
  if (kind === 'text' || kind === 'singleChoice' || kind === 'multiChoice') return answer; // choice answers are validated against their option values in fillAsks
  let typed = answer.trim();
  const quote = typed[0];
  const quoted = (quote === '"' || quote === "'") && typed.length >= 2 && typed.endsWith(quote) && !typed.slice(1, -1).includes(quote);
  if (quoted) typed = typed.slice(1, -1).trim();
  if (!typed) return '';
  // Only a bare `~` or `~/` expands; `~user` is a literal relative path, not another account's home.
  let expanded = typed;
  if (typed === '~') expanded = os.homedir();
  else if (typed.startsWith('~/') || typed.startsWith('~\\')) expanded = path.join(os.homedir(), typed.slice(2));
  let resolved: string;
  try {
    resolved = path.resolve(cwd, expanded);
  } catch (error) {
    throw new RunInputError(`"${typed}" is not a valid path: ${(error as Error).message}`);
  }
  if (kind === 'fileRead') return readTextFile(resolved);
  const found = fileKind(resolved);
  if (found === 'missing') throw new RunInputError(`"${typed}" does not exist — a {{filePath}} answer must name an existing file`);
  if (found === 'directory') throw new RunInputError(`"${typed}" is a directory — a {{filePath}} answer must name a file`);
  return resolved;
}

/**
 * Replace every `{{fileRead}}` answer (the path the dialog collected) with the file's contents, for
 * splicing by fillAsks. Blank stays blank; other kinds pass through untouched. Automations saved
 * before the dialog showed a path stored the contents themselves: a multi-line answer cannot be a
 * typed or picked path, so it is kept verbatim instead of failing as a missing file.
 */
export function resolveFileReadAnswers(asks: AskDefinition[], answers: Record<string, string>, cwd: string): Record<string, string> {
  const out = { ...answers };
  for (const ask of asks) {
    if (ask.kind !== 'fileRead') continue;
    const answer = out[ask.key] ?? '';
    if (!answer.trim()) { out[ask.key] = ''; continue; }
    if (answer.includes('\n')) continue;
    try {
      out[ask.key] = resolveRunInput('fileRead', answer, cwd);
    } catch (e) {
      throw new RunInputError(`"${ask.title}": ${(e as Error).message}`);
    }
  }
  return out;
}
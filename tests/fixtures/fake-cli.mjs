#!/usr/bin/env node
// Deterministic stand-in for an agent CLI. Behaviour picked by the first arg:
//   echo <text>            print text            stdin                 echo stdin
//   fail <code>            stderr + exit code    sleep <ms>            sleep then print "slept"
//   spawn-child <pidfile>  spawn a grandchild that ignores SIGTERM, write its pid, hang
//   ignore-term            ignore SIGTERM and hang                  malformed   print junk json
//   flaky <counterfile>    fail first call, succeed after
//   seq <counterfile> a b  k-th call prints the k-th value (scripted reviewer verdicts)
//   mock                   read the prompt on stdin and answer ORC_MOCK_REPLIES: a JSON object keyed by the
//                          prompt's MOCK_NODE (or "node:role", or "*") whose value is one reply per round.
//                          Requires ORC_MOCK=1, which makes the engine append those markers to every prompt.
//   session <counterfile>  Claude-style init + result; verdicts from ORC_FAKE_VERDICTS. With
//                          ORC_FAKE_NEVER_RESUME it fails every --resume (missing conversation);
//                          ORC_FAKE_RESUME_ERROR overrides the stderr wording of that failure.
//   session-fail <counter> like "session", but the first call fails after naming its conversation;
//                          a --resume is honoured unless ORC_FAKE_NEVER_RESUME drops the conversation.
//
// Set ORC_CAPTURE_ARGV=<file> to record the exact argv a provider CLI would receive
// (everything after this script) and exit 0 without running a mode.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
if (process.env.ORC_CAPTURE_ARGV) {
  fs.writeFileSync(process.env.ORC_CAPTURE_ARGV, JSON.stringify({ argv: process.argv.slice(2) }));
  process.exit(0);
}
const [mode, arg] = process.argv.slice(2);
const hang = () => setInterval(() => {}, 1000);
switch (mode) {
  case 'echo': console.log(arg); break;
  case 'touch': fs.writeFileSync(path.join(process.cwd(), arg), 'touched\n'); console.log('touched'); break;
  case 'stdin': process.stdin.on('data', (d) => process.stdout.write(d)); break;
  case 'fail': console.error('boom'); process.exit(Number(arg)); break;
  case 'sleep': setTimeout(() => console.log('slept'), Number(arg)); break;
  case 'spawn-child': {
    const c = spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: 'ignore' });
    fs.writeFileSync(arg, String(c.pid)); hang(); break;
  }
  case 'ignore-term': process.on('SIGTERM', () => {}); console.log('ready'); hang(); break;
  case 'malformed': console.log('{"type":"result", broken'); console.log('plain text'); break;
  case 'json': console.log(arg); break; // one adapter event line, verbatim
  case 'flaky': {
    const n = fs.existsSync(arg) ? Number(fs.readFileSync(arg, 'utf8')) : 0;
    fs.writeFileSync(arg, String(n + 1));
    if (n === 0) { console.error('first try fails'); process.exit(1); }
    console.log('ok on try ' + (n + 1)); break;
  }
  case 'seq': { // seq <counterfile> <out1> <out2> ...: the k-th call (across all nodes) prints out_k
    const n = fs.existsSync(arg) ? Number(fs.readFileSync(arg, 'utf8')) : 0;
    fs.writeFileSync(arg, String(n + 1));
    console.log(`call ${n + 1}`);
    const out = process.argv[4 + n];
    if (out) console.log(out);
    break;
  }
  case 'mock': {
    let input = '';
    process.stdin.on('data', (d) => { input += d; }).on('end', () => {
      const field = (name) => (input.match(new RegExp(`^${name}: (.+)$`, 'm')) ?? [])[1];
      const key = [field('MOCK_NODE'), field('MOCK_ROLE')].filter(Boolean).join(':');
      const table = JSON.parse(process.env.ORC_MOCK_REPLIES ?? '{}');
      const replies = table[key] ?? table[field('MOCK_NODE') ?? ''] ?? table['*'] ?? [];
      console.log(replies[Math.min(Number(field('MOCK_ROUND') ?? 1) - 1, replies.length - 1)] ?? '');
    });
    break;
  }
  case 'session': { // session <counterfile>: names the conversation it runs in, then answers with a scripted verdict
    const n = fs.existsSync(arg) ? Number(fs.readFileSync(arg, 'utf8')) : 0;
    fs.writeFileSync(arg, String(n + 1));
    const argv = process.argv.slice(2);
    const start = argv.indexOf('--session-id'), resume = argv.indexOf('--resume');
    if (process.env.ORC_FAKE_NEVER_RESUME && resume >= 0) { console.error(process.env.ORC_FAKE_RESUME_ERROR ?? `No conversation found with session ID: ${argv[resume + 1]}`); process.exit(1); }
    const id = start >= 0 ? argv[start + 1] : resume >= 0 ? argv[resume + 1] : 'fresh';
    const verdicts = (process.env.ORC_FAKE_VERDICTS ?? 'GOOD').split(',');
    const verdict = verdicts[n] ?? verdicts[verdicts.length - 1];
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: id }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', result: `call ${n + 1}\nVERDICT: ${verdict}`, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }));
    break;
  }
  case 'session-fail': { // session-fail <counterfile>: like "session", but the first call fails after naming its
    // conversation; a --resume is honoured unless ORC_FAKE_NEVER_RESUME says the provider dropped it.
    const n = fs.existsSync(arg) ? Number(fs.readFileSync(arg, 'utf8')) : 0;
    fs.writeFileSync(arg, String(n + 1));
    const argv = process.argv.slice(2);
    const start = argv.indexOf('--session-id'), resume = argv.indexOf('--resume');
    if (resume >= 0 && process.env.ORC_FAKE_NEVER_RESUME) {
      console.error(process.env.ORC_FAKE_RESUME_ERROR ?? `No conversation found with session ID: ${argv[resume + 1]}`);
      process.exit(1);
    }
    const id = start >= 0 ? argv[start + 1] : resume >= 0 ? argv[resume + 1] : 'fresh';
    console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: id }));
    if (n === 0) { console.error('first round fails'); process.exit(1); }
    console.log(JSON.stringify({ type: 'result', subtype: 'success', result: `round ${n + 1}`, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }));
    break;
  }
  default: console.error('unknown mode'); process.exit(64);
}

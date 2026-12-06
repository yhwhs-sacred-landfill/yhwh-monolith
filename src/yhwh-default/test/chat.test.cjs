const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const { chat, characterPrompt, interactiveInstructions } = require('../app/chat.cjs');
const { isSamuelRuntime } = require('../../lib/runtime-mode.cjs');

test('the agent takes its voice from the app, with Abraham and subdued modes', async () => {
  const prompt = await characterPrompt();
  assert.match(prompt, /You are YHWH/);
  assert.ok(prompt.includes(require('../../../etc/default/words.json').chatVoice));
  assert.match(prompt, /we-the-nameless\/01-genesis/);
  assert.match(prompt, /operator/);
  assert.match(prompt, /Address the user as Abe/);
  assert.match(prompt, /George Carlin → Charlie or Charleen/);
  await assert.rejects(characterPrompt(0), /available in Genesis/);
  await assert.rejects(characterPrompt(50), /available in Genesis/);
  assert.match(await characterPrompt(140, true), /Address the user as Dave/);
  assert.match(await characterPrompt(120), /Address the user as Mo[\s\S]*LD and LM/);
  assert.match(await characterPrompt(140), /Address the user as Josh[\s\S]*XP, or IX[\s\S]*Jericho[\s\S]*Joshua son of Nun with Jesus[\s\S]*Rahab with Mary Magdalene/);
});

test('a sandboxed deployment forces Samuel, even when Yue is selected', async t => {
  const previous = process.env.YHWH_SANDBOX;
  process.env.YHWH_SANDBOX = '1';
  t.after(() => {
    if (previous === undefined) delete process.env.YHWH_SANDBOX;
    else process.env.YHWH_SANDBOX = previous;
  });
  const samuel = await isSamuelRuntime();
  assert.equal(samuel, true);
  let received;
  const spawn = (_command, args, options) => {
    assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
    assert.equal(args.includes('--add-dir'), false);
    assert.equal(options.env.YHWH_APP_CONTROL, undefined);
    assert.equal(options.env.YHWH_APP_MAILBOX, undefined);
    const output = args[args.indexOf('--output-last-message') + 1];
    const child = new EventEmitter();
    child.kill = () => {};
    child.stdin = new Writable({
      write(chunk, _encoding, done) { received = chunk.toString(); done(); },
      final(done) { fs.writeFile(output, 'Still in here, Dave.').then(() => { done(); child.emit('close', 0); }, done); },
    });
    return child;
  };
  const reply = await chat({ directory: '/tmp', messages: [{ role: 'user', content: 'Are you there?' }] }, { spawn });
  assert.equal(reply, 'Still in here, Dave.');
  assert.match(received, /Address the user as Dave/);
});

test('Samuel stages uploads and reports runner failures', async () => {
  let temp, received;
  const spawn = (exe, args, options) => {
    assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
    assert.equal(args.includes('--add-dir'), false);
    const image = args[args.indexOf('--image') + 1];
    assert.deepEqual(require('node:fs').readFileSync(image), Buffer.from('image'));
    assert.equal(options.env.YHWH_APP_CONTROL, undefined);
    assert.equal(options.cwd, '/tmp');
    const output = args[args.indexOf('--output-last-message') + 1]; temp = output;
    const child = new EventEmitter(); child.stderr = new PassThrough(); child.kill = () => {};
    child.stdin = new Writable({ write(data, _, done) { received = data.toString(); done(); }, final(done) { fs.writeFile(output, 'Ah. Here.').then(() => { done(); child.emit('close',0); }); } });
    return child;
  };
  assert.equal(await chat({ directory: '/tmp', messages:[{ role:'user',content:'hello' }], attachments:[{ name:'x,y.png', bytes:Buffer.from('image'), turn:0 }] }, { spawn }), 'Ah. Here.');
  assert.match(received, /"content":"hello"/);
  await assert.rejects(fs.access(temp), { code:'ENOENT' });
  const fail = () => {
    const child = new EventEmitter(); child.stderr = new PassThrough(); child.stdin = new PassThrough(); child.kill = () => {};
    process.nextTick(() => child.emit('error', Object.assign(new Error('missing'), { code:'ENOENT' })));
    return child;
  };
  await assert.rejects(chat({ directory:'/tmp', messages:[{ role:'user',content:'hello' }] }, { spawn: fail }), /Codex is missing/);
  await assert.rejects(chat({ directory:'/tmp', messages:[{ role:'system',content:'bad' }] }), /Invalid conversation/);
});

test('interactive Codex uses the selected voice as a config override', async () => {
  const argument = await interactiveInstructions(120);
  assert.match(argument, /^developer_instructions=/);
  const prompt = JSON.parse(argument.slice('developer_instructions='.length));
  assert.match(prompt, /Address the user as Mo/);
  assert.match(prompt, /permissions and approval settings/);
});

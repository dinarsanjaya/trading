import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('replace only missing Discord messages and keep the board local to its channel', async t => {
  const original = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), 'discord-board-'));
  process.chdir(directory);
  t.after(() => {
    process.chdir(original);
    rmSync(directory, { recursive: true, force: true });
  });
  process.env.DISCORD_BOT_TOKEN = 'offline';
  const { updateBoard } = await import('../src/discord/client.js');
  const calls = [];
  const replies = [];
  const originalFetch = global.fetch;
  t.after(() => { global.fetch = originalFetch; });
  global.fetch = async (url, options) => {
    calls.push([options.method, new URL(url).pathname.split('/channels/')[1]]);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  };

  writeFileSync('board_msg_id.json', JSON.stringify({ msgId: '123' }));
  replies.push({ status: 404, body: { code: 10008 } }, { status: 200, body: { id: '456' } });
  await updateBoard('10', {});
  assert.deepEqual(calls.splice(0), [['PATCH', '10/messages/123'], ['POST', '10/messages']]);
  assert.deepEqual(JSON.parse(readFileSync('board_msg_id.json', 'utf8')), { channelId: '10', msgId: '456' });

  for (const reply of [
    { status: 404, body: { code: 10003 } },
    { status: 403, body: {} },
    { status: 429, body: {} },
    { status: 503, body: {} },
    new Error('timeout'),
    { status: 200, body: { id: '456' } },
  ]) {
    replies.push(reply);
    await updateBoard('10', {});
    assert.deepEqual(calls.splice(0), [['PATCH', '10/messages/456']]);
  }

  replies.push({ status: 200, body: { id: '789' } });
  await updateBoard('20', {});
  assert.deepEqual(calls.splice(0), [['POST', '20/messages']]);
  replies.push({ status: 404, body: { code: 10008 } }, { status: 503, body: {} });
  await updateBoard('20', {});
  replies.push({ status: 200, body: { id: '999' } });
  await updateBoard('20', {});
  assert.deepEqual(calls, [['PATCH', '20/messages/789'], ['POST', '20/messages'], ['POST', '20/messages']]);
});

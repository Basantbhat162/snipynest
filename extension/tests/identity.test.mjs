import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
test('the extension keeps its published ID and asks only for the two recording permissions as optional',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));
  const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).split('').map(hex=>String.fromCharCode(97+parseInt(hex,16))).join('');
  assert.equal(readFileSync(new URL('./companion_id.txt',import.meta.url),'utf8').trim(),id);
  // Recording (ADR 0039) asks for these the first time Record is chosen; Chromium allows both
  // as optional. It refuses "debugger" as optional (Brave showed that as an error for 2.0).
  assert.deepEqual([...manifest.optional_permissions].sort(),['downloads','tabCapture']);
  assert.equal(manifest.optional_host_permissions,undefined);
  for(const permission of ['debugger','nativeMessaging','tabCapture','downloads'])assert.ok(!manifest.permissions.includes(permission),permission);
  // Chromium honours at most four suggested shortcuts.
  assert.ok(manifest.commands['record-tab']);
  assert.ok(Object.values(manifest.commands).filter(command=>command.suggested_key).length<=4);
  // The offscreen document records with getUserMedia, which needs a reason the browser accepts.
  assert.match(readFileSync(new URL('../background.js',import.meta.url),'utf8'),/reasons: \['CLIPBOARD', 'BLOBS', 'USER_MEDIA'\]/);
});

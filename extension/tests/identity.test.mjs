import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
test('the extension keeps its published ID, holds tab capture from install and asks only for downloads',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));
  const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).split('').map(hex=>String.fromCharCode(97+parseInt(hex,16))).join('');
  assert.equal(readFileSync(new URL('./companion_id.txt',import.meta.url),'utf8').trim(),id);
  // Chromium adds tab capture to a tab's click grant only if the extension already holds
  // tabCapture when the button is clicked, and keeps that grant for the site. Granted later,
  // from the popup, it never reached the open tab, so Record always failed (ADR 0039).
  // tabCapture shows no install warning; downloads does, so it stays optional.
  assert.ok(manifest.permissions.includes('tabCapture'));
  assert.deepEqual([...manifest.optional_permissions],['downloads']);
  assert.equal(manifest.optional_host_permissions,undefined);
  for(const permission of ['debugger','nativeMessaging','downloads'])assert.ok(!manifest.permissions.includes(permission),permission);
  // Chromium honours at most four suggested shortcuts.
  assert.ok(manifest.commands['record-tab']);
  assert.ok(Object.values(manifest.commands).filter(command=>command.suggested_key).length<=4);
  // The offscreen document records with getUserMedia, which needs a reason the browser accepts.
  assert.match(readFileSync(new URL('../background.js',import.meta.url),'utf8'),/reasons: \['CLIPBOARD', 'BLOBS', 'USER_MEDIA'\]/);
});

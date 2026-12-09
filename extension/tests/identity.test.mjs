import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
test('the extension keeps its published ID and asks for no optional or debugging permissions',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));
  const id=createHash('sha256').update(Buffer.from(manifest.key,'base64')).digest('hex').slice(0,32).split('').map(hex=>String.fromCharCode(97+parseInt(hex,16))).join('');
  assert.equal(readFileSync(new URL('./companion_id.txt',import.meta.url),'utf8').trim(),id);
  // Chromium refuses "debugger" as an optional permission (Brave shows it as an error).
  assert.equal(manifest.optional_permissions,undefined);
  assert.equal(manifest.optional_host_permissions,undefined);
  for(const permission of ['debugger','nativeMessaging'])assert.ok(!manifest.permissions.includes(permission),permission);
});

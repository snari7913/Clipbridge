import test from 'node:test';
import assert from 'node:assert/strict';
import {renderInviteCard} from '../site/netlify/functions/tester-invite-core.mjs';
const template='<html><head><title>Old</title></head><body>Invite</body></html>';
test('personalized share metadata is rendered on the server and escapes names',()=>{
 const html=renderInviteCard(template,'수민');assert.match(html,/수민님 Clipbridge 테스터가 되신 것을 축하해요!/);assert.match(html,/property="og:title"/);
 const hostile=renderInviteCard(template,'"><script>alert(1)</script>');assert.ok(!hostile.includes('<script>'));assert.ok(hostile.includes('&lt;script&gt;'));assert.ok(hostile.includes('&quot;'));
 assert.match(renderInviteCard(template),/Clipbridge 테스터로 초대됐어요/);
});

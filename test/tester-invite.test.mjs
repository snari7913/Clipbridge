import test from 'node:test';
import assert from 'node:assert/strict';
import { testerInviteUrl, desktopTesterInviteUrl, readDesktopTesterInvite, isMobileDevice, legacyInviteRedirect } from '../site/tester-invite.js';
const token='a'.repeat(64);
const desktop={userAgent:'Windows NT 10.0',platform:'Win32',maxTouchPoints:0};
test('public invitations use a universal landing page and keep the token out of query strings',()=>{
  const url=new URL(testerInviteUrl(token));
  assert.equal(url.pathname,'/invite/');assert.equal(url.search,'');assert.equal(url.hash,'#tester='+token);
  assert.equal(readDesktopTesterInvite(new URL(desktopTesterInviteUrl(token))),token);
  assert.equal(readDesktopTesterInvite(new URL('https://example.com/invite#tester='+token)),null);
  assert.throws(()=>desktopTesterInviteUrl('bad'),/invalid_invite/);
});
test('legacy desktop invitations offer app enrollment; explicit browser enrollment stays available',()=>{
  assert.equal(legacyInviteRedirect({hash:'#tester='+token,search:''},desktop),'/invite/#tester='+token);
  assert.equal(legacyInviteRedirect({hash:'#tester='+token,search:'?enroll=web'},desktop),null);
  assert.equal(legacyInviteRedirect({hash:'#tester='+token,search:''},{userAgent:'iPhone'}),'/invite/#tester='+token);
  assert.equal(legacyInviteRedirect({hash:'#tester=bad',search:''},desktop),null);
});
test('iPad desktop user agents are recognized as mobile devices',()=>{
  assert.equal(isMobileDevice({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}),true);
  assert.equal(isMobileDevice(desktop),false);
});

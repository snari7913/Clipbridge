// Starts a disposable local PostgreSQL cluster; never uses a remote database.
import { spawnSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = process.argv[2] || '';
const temporary = mkdtempSync(join(tmpdir(), 'clipbridge-db-test-'));
const data = join(temporary, 'data');
const root = fileURLToPath(new URL('../', import.meta.url));
let started = false;
function run(command, args, quiet = false) {
  const result = spawnSync(bin ? join(bin, command) : command, args, {
    cwd: root, encoding: 'utf8', timeout: 60_000,
  });
  if (result.stdout && !quiet) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status})`);
  return result.stdout;
}
try {
  run('initdb', ['-D', data, '--no-locale', '--encoding=UTF8', '--auth=trust']);
  run('pg_ctl', ['-D', data, '-l', join(temporary, 'postgres.log'), '-o', `-k ${temporary} -h ''`, 'start']);
  started = true;
  run('psql', ['-h', temporary, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', resolve(root, 'test/friend-connections.sql')]);
  run('psql', ['-h', temporary, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', resolve(root, 'test/beta-testers.sql')]);
  run('psql', ['-h', temporary, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', resolve(root, 'test/legal-consent.sql')]);
  run('psql', ['-h', temporary, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', resolve(root, 'test/device-selection.sql')]);
  const connection = ['-h', temporary, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atq'];
  const code = run('psql', [...connection, '-c', `
    set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
    set role authenticated;
    select public.create_friend_code('concurrent-owner')->>'code';
  `], true).trim();
  assert.match(code, /^[0-9A-F]{12}$/);
  const competingClaims = await Promise.all([2, 3].map(async (user) => {
    const { stdout } = await promisify(execFile)(bin ? join(bin, 'psql') : 'psql', [...connection, '-c', `
      set request.jwt.claim.sub = '00000000-0000-4000-8000-00000000000${user}';
      set role authenticated;
      select public.claim_friend_code('${code}', 'concurrent-guest-${user}');
    `], { timeout: 30_000 });
    return JSON.parse(stdout.trim());
  }));
  assert.equal(competingClaims.filter((result) => result.status === 'connected').length, 1);
  assert.equal(competingClaims.filter((result) => result.error === 'invalid_code').length, 1);
  console.log('Concurrent redemption: exactly one device accepted.');
  const betaToken = run('psql', [...connection, '-c', `
    update public.pro_entitlements set status='revoked' where user_id in ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003');
    update auth.users set email_confirmed_at=now() where id='00000000-0000-4000-8000-000000000001';
    set request.jwt.claim.sub = '00000000-0000-4000-8000-000000000001';
    set role authenticated;
    select public.create_tester_invite()->>'token';
  `], true).trim();
  assert.match(betaToken, /^[0-9a-f]{64}$/);
  const betaClaims = await Promise.allSettled([2, 3].map(async user => {
    const { stdout } = await promisify(execFile)(bin ? join(bin,'psql') : 'psql', [...connection,'-c', `
      set request.jwt.claim.sub = '00000000-0000-4000-8000-00000000000${user}';
      set role authenticated;
      select public.redeem_tester_invite('${betaToken}');
    `], { timeout: 30_000 });
    return JSON.parse(stdout.trim());
  }));
  assert.equal(betaClaims.filter(result => result.status==='fulfilled' && result.value.pro).length,1);
  assert.equal(betaClaims.filter(result => result.status==='rejected' && result.reason.message.includes('invite_used')).length,1);
  console.log('Concurrent beta redemption: exactly one account accepted.');
  const accountTokens = JSON.parse(run('psql', [...connection, '-c', `
    update public.pro_entitlements set status='revoked' where user_id='00000000-0000-4000-8000-000000000004';
    set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';
    set role authenticated;
    select jsonb_build_array(public.create_tester_invite()->>'token',public.create_tester_invite()->>'token');
  `],true).trim());
  const sameAccount = await Promise.allSettled(accountTokens.map(async token => {
    const {stdout}=await promisify(execFile)(bin?join(bin,'psql'):'psql',[...connection,'-c',`
      set request.jwt.claim.sub='00000000-0000-4000-8000-000000000004';
      set role authenticated;
      select public.redeem_tester_invite('${token}');
    `],{timeout:30000});return JSON.parse(stdout.trim());
  }));
  assert.equal(sameAccount.filter(result=>result.status==='fulfilled'&&result.value.pro).length,1);
  assert.equal(sameAccount.filter(result=>result.status==='rejected'&&result.reason.message.includes('already_pro')).length,1);
  const unused=run('psql',[...connection,'-c',`select count(*) from public.beta_tester_invites where token_hash in (encode(sha256(convert_to('${accountTokens[0]}','UTF8')),'hex'),encode(sha256(convert_to('${accountTokens[1]}','UTF8')),'hex')) and redeemed_by is null;`],true).trim();
  assert.equal(unused,'1');
  console.log('Concurrent same-account enrollment: exactly one registration; the other invitation stays unused.');
  const automaticPairs=await Promise.all(["race-a","race-b"].map(async device=>{
    const {stdout}=await promisify(execFile)(bin?join(bin,'psql'):'psql',[...connection,'-c',`
      set request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';set role authenticated;
      select public.select_account_device('${device}','race-target',false);
    `],{timeout:30000});return JSON.parse(stdout.trim());
  }));
  assert.equal(automaticPairs.filter(pair=>pair.peer_device_id==='race-target').length,1);
  assert.equal(automaticPairs.filter(pair=>pair.error==='selection_required').length,1);
  const raceMembers=run('psql',[...connection,'-c',"select count(*) from public.account_device_pairs where user_id='00000000-0000-4000-8000-000000000001' and device_id like 'race-%';"],true).trim();
  assert.equal(raceMembers,'2');
  console.log('Concurrent device selection: one automatic pair; the competing device remains unpaired.');
  console.log('Friend connection SQL integration checks passed.');
} finally {
  if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', 'stop']);
  rmSync(temporary, { recursive: true, force: true });
}

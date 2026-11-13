import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseLabel} from '../site/release-version.js';
test('public release labels follow the release/revision notation without changing updater versions',()=>{
 assert.equal(releaseLabel('0.5.20'),'0.5.2');
 assert.equal(releaseLabel('0.5.21'),'0.5.2.1');
 assert.equal(releaseLabel('0.5.30'),'0.5.3');
 for(const version of ['0.4.0','0.5.9','1.0.20','invalid'])assert.equal(releaseLabel(version),version);
});

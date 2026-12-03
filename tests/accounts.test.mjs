import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {serveAccount} from '../account-server/accounts.mjs';

function shop() {
  const records = new Map();
  const bucket = {
    async get(key) {
      const saved = records.get(key);
      return saved ? {etag:saved.etag, json:async () => JSON.parse(saved.body)} : null;
    },
    async put(key, body, {onlyIf}) {
      const current = records.get(key);
      if (onlyIf.get('If-None-Match') === '*' ? current : onlyIf.get('If-Match') !== '"' + current?.etag + '"') return null;
      const etag = createHash('sha256').update(body).digest('hex');
      records.set(key, {body, etag});
      return {etag};
    },
  };
  const url = 'https://jrkits.example/api/account';
  return async (user, patch, origin = new URL(url).origin, method = patch ? 'PATCH' : 'GET') => {
    const headers = new Headers();
    if (user) {
      headers.set('oai-authenticated-user-id', user);
      headers.set('oai-authenticated-user-email', user + '@example.test');
    }
    if (patch) {
      headers.set('content-type', 'application/json');
      headers.set('origin',origin);
    }
    const response = await serveAccount(new Request(url, {
      method, headers, body:patch ? JSON.stringify(patch) : undefined,
    }), {BUCKET:bucket}, new Set(['simba-home','yanga-home']), new Set(['S','M','L','XL','XXL']));
    assert.match(response.headers.get('cache-control'), /no-store/);
    return {status:response.status, data:await response.json()};
  };
}

test('visitors and separate customers have independent profiles and shopping activity', async () => {
  const visit=shop();
  assert.deepEqual((await visit()).data, {signedIn:false});
  const first = (await visit('alice')).data;
  const patch = {field:'profile',value:{name:'Ali',area:'Sinza'},version:first.version};
  assert.equal((await visit(null,patch)).status, 401);
  assert.equal((await visit('alice',patch,'https://another.example')).status,403);
  const saved=await visit('alice',patch);
  assert.equal(saved.status,200);
  assert.deepEqual((await visit('alice')).data.profile,patch.value);
  const bob=await visit('bob',patch);
  assert.equal(bob.status,409);
  assert.deepEqual(bob.data.profile,{name:'',area:''});
  assert.equal((await visit('alice',patch)).status,409);
});

test('simultaneous edits preserve the winning version; a client can reapply a disjoint field', async () => {
  const visit=shop(); const {version}=(await visit('fan')).data;
  const changes=[{field:'recent',value:['simba-home']},{field:'wardrobe',value:{name:'Matchday',kits:[{jerseyId:'yanga-home',size:''}]}}];
  const attempts=await Promise.all(changes.map(change=>visit('fan',{...change,version})));
  assert.deepEqual(attempts.map(x=>x.status).sort(),[200,409]);
  const loser=attempts.findIndex(x=>x.status===409);
  const retried=await visit('fan',{...changes[loser],version:attempts[loser].data.version});
  assert.equal(retried.status,200);
  assert.deepEqual(retried.data.recent,['simba-home']);
  assert.equal(retried.data.wardrobe.kits[0].jerseyId,'yanga-home');
  const bag={field:'cart',value:[{jerseyId:'simba-home',size:'L',quantity:2}]};
  assert.equal((await visit('fan',{...bag,version:retried.data.version})).status,200);
  assert.equal((await visit('fan')).data.cart[0].quantity,2);
});

test('invalid quantities, unknown jerseys and oversized fields are rejected',async()=>{
  const visit=shop(); const {version}=(await visit('fan')).data;
  for(const patch of [
    {field:'cart',value:[{jerseyId:'simba-home',size:'L',quantity:0}]},
    {field:'recent',value:['unknown-kit']},
    {field:'profile',value:{name:'N'.repeat(101),area:''}},
    {field:'profile',value:null}, {field:'unknown',value:[]},
  ]) assert.equal((await visit('fan',{...patch,version})).status,400);
});

test('creating a profile creates one durable account and repeated registration preserves it', async () => {
  const visit=shop(); const {version}=(await visit('fan')).data;
  const signup=()=>visit('fan',{version},undefined,'POST');
  const both=await Promise.all([signup(),signup()]);
  assert.ok(both.every(x=>x.status===200 && x.data.version!==version));
  const updated=await visit('fan',{version:both[0].data.version,field:'profile',value:{name:'Fan',area:'Dar'}});
  assert.deepEqual((await signup()).data,updated.data);
});

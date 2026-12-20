import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const folder=(await readdir('node_modules/.pnpm')).find(x=>x.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',folder,'node_modules/esbuild/lib/main.js')).href);
const migrations=(await readdir('drizzle')).filter(x=>x.endsWith('.sql')).sort();
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
for(const file of migrations)db.exec(await readFile('drizzle/'+file,'utf8'));
class Statement{
 constructor(sql,params=[]){this.sql=sql;this.params=params;}
 bind(...params){return new Statement(this.sql,params.map(param=>param instanceof ArrayBuffer?new Uint8Array(param):param));}
 async first(){return db.prepare(this.sql).get(...this.params)??null;}
 async all(){return {success:true,results:db.prepare(this.sql).all(...this.params),meta:{changes:Number(db.prepare('SELECT changes() n').get().n)}};}
 async run(){const r=db.prepare(this.sql).run(...this.params);return {success:true,results:[],meta:{changes:Number(r.changes)}};}
}
let queue=Promise.resolve();
globalThis.__passwordEnv={DB:{prepare:sql=>new Statement(sql),batch:statements=>{
 const operation=queue.then(async()=>{db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.all());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}});
 queue=operation.catch(()=>{});return operation;
}}};
await mkdir('.sites-runtime',{recursive:true});
const compiled=resolve('.sites-runtime/password-auth-tests.mjs');
await build({stdin:{contents:`export * as password from './app/api/auth/password/route.ts'; export * as photo from './app/api/profile/photo/route.ts'; export * as gym from './app/api/gym/route.ts'; export * as auth from './lib/gym-auth.ts'; export * as hashing from './lib/password-hash.ts'; export * as logout from './app/api/auth/logout/route.ts';`,resolveDir:process.cwd(),loader:'ts'},outfile:compiled,bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent',plugins:[{name:'password-env',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'password-test'}));b.onLoad({filter:/.*/,namespace:'password-test'},()=>({contents:'export const env=globalThis.__passwordEnv;',loader:'js'}));}}]});
const {password,photo,gym,auth,hashing,logout}=await import(pathToFileURL(compiled).href);
const origin='https://gym.test',pw='Una frase segreta di prova 2026!',pw2='Una nuova frase riservata 2026!';
const native={'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@gmail.com'};
let checks=0,ip=1;
function equal(a,b,message){assert.deepEqual(a,b,message);checks++;}
function ok(value,message){assert.ok(value,message);checks++;}
function cookie(response){return response.headers.getSetCookie().find(x=>x.startsWith(auth.GOOGLE_SESSION_COOKIE+'='))?.split(';')[0];}
function resetLimits(){db.exec('DELETE FROM auth_rate_limits');}
async function post(body,headers={},expected=200){
 const response=await password.POST(new Request(origin+'/api/auth/password',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.'+ip++,...headers},body:JSON.stringify(body)}));
 const data=await response.json();if(expected!==null)equal(response.status,expected,data.error||'password response');return {response,data,session:cookie(response)};
}
async function login(identifier,passwordValue=pw,expected=200){return post({action:'login',identifier,password:passwordValue},{},expected);}
function tokenFrom(data){return new URLSearchParams(new URL(data.url).hash.slice(1)).get('attiva');}
async function invite(session,id='alice',expected=200,currentPassword=pw){return post({action:'invite',memberId:id,currentPassword},{Cookie:session},expected);}
try{
 const legacy=new DatabaseSync(':memory:');
 try{
  legacy.exec('PRAGMA foreign_keys=ON');
  for(const file of migrations.filter(file=>file<'0010'))legacy.exec(await readFile('drizzle/'+file,'utf8'));
  legacy.exec(`INSERT INTO members(id,auth_id,google_subject,name,email,role,created_at) VALUES
   ('staff','old-auth',NULL,'Staff','staff@example.test','admin','2026-01-01'),
   ('password',NULL,NULL,'Password','password@example.test','user','2026-01-01'),
   ('google',NULL,'old-google','Google','google@example.test','user','2026-01-01'),
   ('pending',NULL,NULL,'Pending','pending@example.test','user','2026-01-01');
   INSERT INTO member_credentials(member_id,password_hash,updated_at) VALUES('password','old-hash','2026-01-01');
   INSERT INTO password_setup_tokens(token_hash,member_id,expires_at,created_at)
    SELECT id,id,2000000000,'2026-01-01' FROM members;
   INSERT INTO member_invitations(id,token_hash,member_id,created_by,email,purpose,created_at,expires_at)
    SELECT id,id,id,'staff',email,CASE WHEN id='password' THEN 'reset' ELSE 'invite' END,'2026-01-01',2000000000 FROM members;`);
  legacy.exec(await readFile('drizzle/0020_verified_recovery_email.sql','utf8'));
  equal(legacy.prepare('SELECT member_id FROM password_setup_tokens').all().map(row=>row.member_id),['pending'],'migration keeps only first-invitation links');
  equal(legacy.prepare('SELECT member_id FROM member_invitations WHERE revoked_at IS NOT NULL ORDER BY member_id').all().map(row=>row.member_id),['google','password','staff'],'migration marks activated accounts’ legacy links revoked');
  equal(legacy.prepare("SELECT password_hash FROM member_credentials WHERE member_id='password'").get().password_hash,'old-hash','migration preserves existing credentials');
  equal(legacy.prepare('PRAGMA foreign_key_check').all(),[],'recovery migration preserves foreign keys');
 }finally{legacy.close();}
 db.prepare("INSERT INTO gym(id,owner_auth_id,created_at) VALUES('main','owner',?)").run(new Date().toISOString());
 for(const [id,email,role,status]of [['owner','owner@gmail.com','admin','active'],['alice','alice@example.test','user','active'],['bob','bob@example.test','user','active'],['blocked','blocked@example.test','user','suspended']])db.prepare('INSERT INTO members(id,auth_id,name,email,role,status,created_at) VALUES(?,?,?,?,?,?,?)').run(id,id==='owner'?'owner':null,id,email,role,status,new Date().toISOString());
 const encoded=await hashing.passwordHash(pw),encoded2=await hashing.passwordHash(pw);
 ok(encoded!==encoded2,'individual random salts');ok(!encoded.includes(pw),'no plaintext password');ok(await hashing.passwordMatches(pw,encoded),'scrypt verification');equal(await hashing.passwordMatches('bad',encoded),false,'wrong password rejected');equal(await hashing.passwordMatches(pw,null),false,'missing account dummy verification');
 const anon=await password.GET(new Request(origin+'/api/auth/password'));equal(anon.status,401,'anonymous settings denied');
 await post({action:'save',username:'evil',password:pw},{},401);
 await post({action:'login',identifier:'owner@gmail.com',password:pw},{Origin:'https://attacker.test'},403);
 await post({action:'login',identifier:'owner@gmail.com',password:pw},{Origin:''},403);
 await post({action:'login',identifier:'owner@gmail.com',password:pw},{'Content-Type':'text/plain'},415);
 const invalidUsername=await post({action:'save',username:'Nome Cognome',password:pw},native,400);
 equal(invalidUsername.data.field,'username','invalid username identifies the field');
 await post({action:'save',username:'owner',password:'short'},native,400);
 const owner=await post({action:'save',username:'Owner.Gym',password:pw},native);
 ok(owner.session,'password cookie created');ok(owner.response.headers.getSetCookie().some(c=>c.includes('HttpOnly')&&c.includes('Secure')&&c.includes('SameSite=Lax')&&c.includes('Path=/')),'secure session cookie');
 let identity=await auth.gymIdentity(new Headers({Cookie:owner.session}));equal(identity.provider,'password','password identity');equal(identity.memberId,'owner','same member ID');
 globalThis.__passwordEnv.GOOGLE_CLIENT_ID='';ok(await auth.gymIdentity(new Headers({Cookie:owner.session})),'password independent of Google config');
 resetLimits();const ownerByName=await login('OWNER.GYM');const ownerByEmail=await login(' OWNER@GMAIL.COM ');ok(ownerByName.session&&ownerByEmail.session,'username and email logins');
 await invite(owner.session,'alice',401,'wrong password');
 const link=await invite(owner.session);const activation=tokenFrom(link.data);
 equal(activation.length,43,'random activation token');ok(!link.data.url.split('#')[0].includes(activation),'token stays in fragment');ok(!db.prepare('SELECT token_hash FROM password_setup_tokens').get().token_hash.includes(activation),'only token hash stored');
 await post({action:'activate',token:activation,username:'alice.fit',password:'short'},{},400);
 const duplicateUsername=await post({action:'activate',token:activation,username:'OWNER.GYM',password:pw},{},409);
 equal(duplicateUsername.data.field,'username','unavailable username identifies the field');
 equal(db.prepare('SELECT count(*) n FROM member_credentials WHERE member_id=?').get('alice').n,0,'duplicate alias rollback');
 const activated=await post({action:'activate',token:activation,username:'Alice.Fit',password:pw});
 equal((await auth.gymIdentity(new Headers({Cookie:activated.session}))).memberId,'alice','activation same member');
 await post({action:'activate',token:activation,username:'alice.fit',password:pw},{},400);
 resetLimits();const alice=await login('ALICE.FIT');await login('alice@example.test');
 // A synthetic 1x1 grayscale JPEG, stored and returned as bytes by D1.
 const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AH//Z','base64');
 async function ownPhoto(method,session,body,headers={}){
  return photo[method](new Request(origin+'/api/profile/photo',{method,headers:{
   Origin:origin,'Content-Type':'image/jpeg',...(session?{Cookie:session}:{}),...headers,
  },body}));
 }
 equal((await ownPhoto('GET')).status,401,'photo needs a session');
 equal((await ownPhoto('GET',alice.session)).status,404,'no photo initially');
 equal((await ownPhoto('PUT',alice.session,jpeg,{Origin:'https://other.example'})).status,403,'photo write requires same origin');
 equal((await ownPhoto('PUT',alice.session,jpeg,{'Content-Type':'image/png'})).status,415,'only JPEG');
 equal((await ownPhoto('PUT',alice.session,jpeg.subarray(0,-2))).status,400,'truncated JPEG');
 equal((await ownPhoto('PUT',alice.session,Buffer.alloc(96*1024+1))).status,413,'streamed photo size limit');
 equal((await ownPhoto('PUT',alice.session,jpeg)).status,200,'photo saved');
 const image=await ownPhoto('GET',alice.session);
 equal(image.status,200,'photo present');
 equal(image.headers.get('Content-Type'),'image/jpeg','photo media type');
 equal(image.headers.get('Cache-Control'),'private, no-store','private photo caching');
 equal(image.headers.get('X-Content-Type-Options'),'nosniff','photo MIME policy');
 equal(Buffer.from(await image.arrayBuffer()),jpeg,'photo roundtrip');
 equal((await ownPhoto('GET',owner.session)).status,404,'another member cannot read this photo');
 equal((await ownPhoto('DELETE',owner.session)).status,200,'own empty photo removal');
 equal((await ownPhoto('GET',alice.session)).status,200,'other member cannot remove this photo');
 equal((await ownPhoto('DELETE',alice.session,undefined,{Origin:'https://other.example'})).status,403,'photo deletion requires same origin');
 equal((await ownPhoto('DELETE',alice.session)).status,200,'photo removed');
 equal((await ownPhoto('GET',alice.session)).status,404,'photo removal persists');
 const wrong=await login('alice.fit','not the password',401),unknown=await login('nobody@example.test','not the password',401);equal(wrong.data.error,unknown.data.error,'no account enumeration');
 await post({action:'invite',memberId:'owner',currentPassword:pw},{Cookie:alice.session},403);
 let g=await gym.GET(new Request(origin+'/api/gym?member=owner',{headers:{Cookie:alice.session}}));equal(g.status,403,'member cannot read other members');
 g=await gym.GET(new Request(origin+'/api/gym',{headers:{Cookie:alice.session}}));const data=await g.json();equal(g.status,200,'password gym data');equal(data.member.id,'alice','same app member');ok(!JSON.stringify(data).includes('password_hash'),'hashes not returned');
 const role=await gym.POST(new Request(origin+'/api/gym',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:alice.session},body:JSON.stringify({action:'member',name:'Malicious admin',email:'attack@example.test',role:'admin',status:'active'})}));equal(role.status,403,'member cannot grant admin');
 const memberAccess=(overrides,session=owner.session)=>gym.POST(new Request(origin+'/api/gym',{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:session},
  body:JSON.stringify({action:'member',id:'bob',name:'bob',email:'bob@example.test',role:'user',status:'active',...overrides}),
 }));
 equal((await memberAccess({subscription_type:'Prova'})).status,200,'ordinary profile edits do not ask for password');
 equal((await memberAccess({status:'suspended'})).status,403,'changing access needs reauthentication');
 const deniedChange=await memberAccess({status:'suspended',currentPassword:'wrong password'});
 equal(deniedChange.status,401,'incorrect confirmation fails');
 equal((await deniedChange.json()).code,'reauthentication_failed','a failed password confirmation does not revoke the current session');
 equal(db.prepare('SELECT count(*) n FROM member_access_audit').get().n,0,'no audit entry for rejected or ordinary edits');
 equal((await memberAccess({status:'suspended',currentPassword:pw})).status,200,'password confirmation suspends access');
 const change=db.prepare('SELECT actor_member_id,subject_member_id,previous_role,new_role,previous_status,new_status FROM member_access_audit').get();
 equal({...change},{actor_member_id:'owner',subject_member_id:'bob',previous_role:'user',new_role:'user',previous_status:'active',new_status:'suspended'},'audit records the committed transition');
 equal((await memberAccess({currentPassword:pw})).status,200,'reactivation also requires confirmation');
 const aliceAccess={id:'alice',name:'alice',email:'alice@example.test'};
 equal((await memberAccess({...aliceAccess,app_access_blocked:true})).status,403,'manual app block requires reauthentication');
 equal((await memberAccess({...aliceAccess,app_access_blocked:true,currentPassword:pw})).status,200,'administrator blocks WebApp without suspending member');
 equal((await login('alice.fit',pw,403)).data.code,'app_access_blocked','valid password cannot start a blocked session');
 equal(await auth.gymIdentity(new Headers({Cookie:alice.session})),null,'blocked member is unavailable to other private services');
 const blocked=await gym.GET(new Request(origin+'/api/gym?access=1',{headers:{Cookie:alice.session}}));
 const blockedData=await blocked.json();
 equal([blocked.status,blockedData.code,blockedData.memberId],[403,'app_access_blocked','alice'],'existing session identifies its blocked local account');
 equal((await memberAccess({...aliceAccess,app_access_blocked:false,currentPassword:pw})).status,200,'administrator explicitly restores WebApp access');
 equal((await auth.gymIdentity(new Headers({Cookie:alice.session}))).memberId,'alice','still-valid session can resume when unblocked');
 const csrf=await gym.POST(new Request(origin+'/api/gym',{method:'POST',headers:{'Content-Type':'application/json',Cookie:alice.session},body:JSON.stringify({action:'entry'})}));equal(csrf.status,403,'password gym actions require origin');
 resetLimits();await post({action:'save',username:'alice.new',password:pw2,currentPassword:'bad'},{Cookie:alice.session},401);
 const saved=await post({action:'save',username:'Alice.New',password:pw2,currentPassword:pw},{Cookie:alice.session});
 equal(await auth.gymIdentity(new Headers({Cookie:alice.session})),null,'old session revoked');equal(await auth.gymIdentity(new Headers({Cookie:activated.session})),null,'all sessions revoked');ok(await auth.gymIdentity(new Headers({Cookie:saved.session})),'new session kept');
 await login('alice.fit',pw,401);await login('alice.new',pw,401);resetLimits();const aliceNew=await login('ALICE.NEW',pw2);await login('alice@example.test',pw2);
 const logoutResponse=await logout.GET(new Request(origin+'/api/auth/logout',{headers:{Cookie:aliceNew.session}}));equal(logoutResponse.status,303,'logout redirect');equal(await auth.gymIdentity(new Headers({Cookie:aliceNew.session})),null,'logout revokes password session');
 resetLimits();const expiredLink=await invite(owner.session,'bob');const expiredToken=tokenFrom(expiredLink.data);db.exec('UPDATE password_setup_tokens SET expires_at=0');await post({action:'activate',token:expiredToken,username:'bob',password:pw},{},400);
 const stale=await invite(owner.session,'bob');const fresh=await invite(owner.session,'bob');await post({action:'activate',token:tokenFrom(stale.data),username:'bob',password:pw},{},400);
 const race=await Promise.all([post({action:'activate',token:tokenFrom(fresh.data),username:'bob.one',password:pw},{},null),post({action:'activate',token:tokenFrom(fresh.data),username:'bob.two',password:pw},{},null)]);
 equal(race.map(r=>r.response.status).sort(),[200,400],'activation consumed atomically');
 resetLimits();await invite(owner.session,'blocked',400);
 db.prepare("UPDATE members SET status='suspended' WHERE id='alice'").run();await login('alice.new',pw2,401);equal(await auth.gymIdentity(new Headers({Cookie:saved.session})),null,'suspension ends access');
 resetLimits();for(let n=0;n<10;n++)await login('missing@example.test','wrong',401);const locked=await login('missing@example.test','wrong',429);equal(locked.response.headers.get('Retry-After'),'600','rate limit retry hint');
 db.exec('UPDATE auth_rate_limits SET expires_at=0');await login('missing@example.test','wrong',401);
 resetLimits();await post({action:'login',identifier:'x'.repeat(9000),password:pw},{},413);
 // An existing, recently verified Google session may recover a forgotten password.
 db.prepare("UPDATE members SET google_subject='google-owner' WHERE id='owner'").run();globalThis.__passwordEnv.GOOGLE_CLIENT_ID='123-valid.apps.googleusercontent.com';
 const googleToken=auth.secret();db.prepare("INSERT INTO google_sessions(token_hash,member_id,expires_at,created_at,provider) VALUES(?,?,?,?,'google')").run(await auth.hash(googleToken),'owner',Math.floor(Date.now()/1000)+3600,new Date().toISOString());
 const googleCookie=auth.GOOGLE_SESSION_COOKIE+'='+googleToken;
 const googleHash=await auth.hash(googleToken);
 db.prepare('UPDATE google_sessions SET created_at=? WHERE token_hash=?').run(new Date(Date.now()-11*60*1000).toISOString(),googleHash);
 equal((await memberAccess({role:'admin'},googleCookie)).status,403,'stale Google session cannot change role unaided');
 equal((await memberAccess({role:'admin',currentPassword:pw},googleCookie)).status,200,'linked password can confirm a stale Google session');
 db.prepare('UPDATE google_sessions SET created_at=? WHERE token_hash=?').run(new Date().toISOString(),googleHash);
 equal((await memberAccess({},googleCookie)).status,200,'recent Google login confirms role change');
 const recovered=await post({action:'save',username:'owner.gym',password:pw2},{Cookie:googleCookie});ok(recovered.session,'Google password recovery');equal(await auth.gymIdentity(new Headers({Cookie:owner.session})),null,'recovery revokes old password sessions');
 resetLimits();await login('owner.gym',pw,401);await login('owner.gym',pw2);
 console.log(JSON.stringify({passed:checks,verified:['migration','scrypt salts','username/email login','Google recovery','single-use activation','expiry','activation race','duplicate username rollback','CSRF','roles and data ownership','suspension','session rotation','logout','rate limits','request limits']}));
}finally{db.close();await rm(compiled,{force:true});}

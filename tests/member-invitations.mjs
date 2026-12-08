import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {scryptSync} from 'node:crypto';
const folder=(await readdir('node_modules/.pnpm')).find(x=>x.startsWith('esbuild@'));
const {build}=await import(pathToFileURL(resolve('node_modules/.pnpm',folder,'node_modules/esbuild/lib/main.js')).href);
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON');
for(const name of (await readdir('drizzle')).filter(x=>x.endsWith('.sql')).sort())db.exec(await readFile('drizzle/'+name,'utf8'));
class Statement{
 constructor(sql,params=[]){this.sql=sql;this.params=params;}
 bind(...params){return new Statement(this.sql,params);}
 async first(){return db.prepare(this.sql).get(...this.params)??null;}
 async all(){return {success:true,results:db.prepare(this.sql).all(...this.params),meta:{changes:Number(db.prepare('SELECT changes() n').get().n)}};}
 async run(){const r=db.prepare(this.sql).run(...this.params);return {success:true,results:[],meta:{changes:Number(r.changes)}};}
}
let queue=Promise.resolve();
const testEnv=globalThis.__invitationEnv={DB:{prepare:sql=>new Statement(sql),batch:statements=>{const op=queue.then(async()=>{db.exec('BEGIN');try{const out=[];for(const s of statements)out.push(await s.all());db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}});queue=op.catch(()=>{});return op;}}};
await mkdir('.sites-runtime',{recursive:true});
const compiled=resolve('.sites-runtime/member-invitations-tests.mjs');
await build({stdin:{contents:`export * as invitations from './app/api/admin/invitations/route.ts';
export * as adoption from './app/api/admin/adoption/route.ts';
export * as password from './app/api/auth/password/route.ts';
export * as gym from './app/api/gym/route.ts';`,resolveDir:process.cwd(),loader:'ts'},outfile:compiled,bundle:true,platform:'node',format:'esm',target:'node22',logLevel:'silent',plugins:[{name:'test-invitation-env',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test-env'}));b.onLoad({filter:/.*/,namespace:'test-env'},()=>({contents:'export const env=globalThis.__invitationEnv;',loader:'js'}));}}]});
const {invitations,adoption,password,gym}=await import(pathToFileURL(compiled).href);
const origin='https://gym.test',admin={'oai-authenticated-user-id':'admin','oai-authenticated-user-email':'admin@gmail.com'},user={'oai-authenticated-user-id':'user','oai-authenticated-user-email':'user@example.test'};
let checks=0;const equal=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;},ok=(v,label)=>{assert.ok(v,label);checks++;};
function req(path,body,headers=admin){return new Request(origin+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,...headers},body:JSON.stringify(body)});}
async function post(body,status=200,headers=admin){db.exec('DELETE FROM auth_rate_limits');const response=await invitations.POST(req('/api/admin/invitations',body,headers));const data=await response.json();equal(response.status,status,data.error||'invitation action');return data;}
async function history(memberId,status=200,headers=admin){const response=await invitations.GET(new Request(origin+'/api/admin/invitations?member='+encodeURIComponent(memberId),{headers}));const data=await response.json();equal(response.status,status,data.error||'history');return data;}
async function compareInvitationViews(memberId,expectedStatus){
 const response=await gym.GET(new Request(origin+'/api/gym?adminList=members',{headers:admin}));
 equal(response.status,200,'admin roster loads');
 const roster=await response.json();
 equal(roster.items.find(row=>row.id===memberId)?.last_invitation_status,expectedStatus,'roster shows latest invitation status');
 equal((await history(memberId)).history[0]?.status,expectedStatus,'invitation detail agrees with roster');
}
async function member(name,email){const response=await gym.POST(req('/api/gym',{action:'member',name,email,role:'user',status:'active'}));const data=await response.json();equal(response.status,200,'member create');ok(data.id,'created member ID returned to invitation UI');return data.id;}
const athletePassword='Frase personale per gli inviti 2026';
async function passwordAction(body,headers={},status=200){
 const response=await password.POST(req('/api/auth/password',body,headers));
 const data=await response.json();equal(response.status,status,data.error||'password response');
 return {data,session:response.headers.getSetCookie().find(value=>value.startsWith('__Host-iron-google='))?.split(';')[0]};
}
async function activate(result,status=200){
 const token=new URLSearchParams(new URL(result.url).hash.slice(1)).get('attiva');
 return passwordAction({action:'activate',token,username:'',password:athletePassword},{},status);
}
const emailLink=message=>({url:message.text.match(/https:\/\/[^\s]+\/#attiva=[A-Za-z0-9_-]+/)[0]});
const statusOnly=(response,label)=>equal([response.url,response.email],[undefined,undefined],label);
try{
 db.exec("INSERT INTO gym(id,owner_auth_id,created_at) VALUES('main','admin','2026-01-01');INSERT INTO members(id,auth_id,name,email,role,status,created_at) VALUES('admin','admin','Admin','admin@gmail.com','admin','active','2026-01-01'),('user','user','User','user@example.test','user','active','2026-01-01')");
 await history('user',401,{});await history('user',403,user);
 await post({action:'create',memberId:'user',expectedEmail:'user@example.test',delivery:'draft'},401,{});
 await post({action:'create',memberId:'user',expectedEmail:'user@example.test',delivery:'draft'},403,user);
 await post({action:'create',memberId:'user',expectedEmail:'user@example.test',delivery:'draft'},403,{...admin,Origin:'https://attacker.test'});
 const mid=await member('Atleta <script>alert(1)</script>','athlete@example.test');
 let state=await history(mid);equal(state.emailService.ready,false,'automatic sender not configured');equal(state.history.length,0,'empty history');
 const base={action:'create',memberId:mid,expectedEmail:'athlete@example.test',delivery:'draft'};
 const draft=await post({...base,to:'attacker@example.test'});
 equal(draft.email.to,'athlete@example.test','recipient taken from member record');equal(draft.delivery,'draft_ready','draft is not sent');
 ok(draft.email.text.includes(draft.url),'personal link in text');ok(draft.email.html.includes('&lt;script&gt;'),'HTML names escaped');ok(!draft.email.html.includes('<script>'),'no HTML injection');ok(draft.email.mailto.startsWith('mailto:athlete%40example.test?'),'encoded mailto recipient');ok(draft.email.mailto.includes(encodeURIComponent(draft.url)),'encoded mailto link');
 equal(db.prepare('SELECT delivery FROM member_invitations WHERE id=?').get(draft.invitationId).delivery,'draft_ready','draft status persisted');
 state=await history(mid);equal(state.history[0].status,'pending','activation pending');ok(!JSON.stringify(state).includes('token_hash'),'history does not expose token hash');ok(!JSON.stringify(state).includes('#attiva='),'history does not expose secret link');
 await post({...base,delivery:'email'},503);equal((await history(mid)).history.length,1,'unconfigured email does not invalidate current invite');
 await post({...base,expectedEmail:'changed@example.test'},409);equal(db.prepare('SELECT COUNT(*) n FROM password_setup_tokens WHERE member_id=?').get(mid).n,1,'email mismatch preserves existing token');
 const newer=await post({...base,delivery:'link'});state=await history(mid);equal(state.history.find(x=>x.id===draft.invitationId).status,'revoked','new link revokes previous');await activate(draft,400);
 const athlete=await activate(newer);state=await history(mid);equal(state.history.find(x=>x.id===newer.invitationId).status,'accepted','activation tracked');
 await compareInvitationViews(mid,'accepted');
 equal([state.member.activated,state.member.recoveryEmailVerified],[1,false],'manual invite does not verify the mailbox');
 await post({action:'revoke',memberId:mid,invitationId:newer.invitationId},409);
 await post(base,409);
 await post({...base,delivery:'link'},409);
 await post({...base,delivery:'email'},503);
 await passwordAction({action:'invite',memberId:mid},admin,409);
 const verifyRequest={action:'request-recovery-email',currentPassword:athletePassword};
 const athleteHeaders={Cookie:athlete.session};
 await passwordAction(verifyRequest,athleteHeaders,503);
 const delivered=[];testEnv.INVITE_EMAIL_ENABLED='true';testEnv.INVITE_EMAIL_FROM='inviti@example.test';testEnv.EMAIL={send:async message=>{delivered.push(message);return {messageId:'local-test-message'};}};
 await post({...base,delivery:'email'},409);
 await passwordAction(verifyRequest,{},401);
 await passwordAction({...verifyRequest,currentPassword:'incorrect'},athleteHeaders,401);
 const verification=await passwordAction(verifyRequest,athleteHeaders);
 equal(verification.data,{verified:false,queued:true},'verification only returns send status');
 equal(delivered[0].to,'athlete@example.test','verification is sent only to the enrolled address');
 const code=delivered[0].text.match(/\b\d{8}\b/)[0];
 const confirmCode={action:'verify-recovery-email',code};
 await passwordAction(confirmCode,{},401);
 await passwordAction(confirmCode,admin,400);
 equal((await passwordAction(confirmCode,athleteHeaders)).data,{verified:true},'only the signed-in athlete can confirm possession');
 await passwordAction(confirmCode,athleteHeaders,400);
 equal((await history(mid)).member.recoveryEmailVerified,true,'verified mailbox visible to staff as status');
 const legacyToken='L'.repeat(43),legacyHash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(legacyToken))).toString('hex');
 db.prepare("INSERT INTO password_setup_tokens (token_hash,member_id,expires_at,created_at) VALUES (?,?,?,?)").run(legacyHash,mid,Math.floor(Date.now()/1000)+3600,new Date().toISOString());
 await passwordAction({action:'activate',token:legacyToken,username:'',password:athletePassword},{},400);
 const queued=await post({...base,delivery:'email'});equal(queued.delivery,'queued','service acceptance is not labelled delivery');equal(delivered.length,2,'one message per explicit send');equal(delivered[1].to,'athlete@example.test','server chooses recipient');equal(delivered[1].from.email,'inviti@example.test','configured sender');ok(delivered[1].text&&delivered[1].html,'plain text and HTML');equal(queued.purpose,'reset','existing password gets reset wording');equal(db.prepare('SELECT message_id FROM member_invitations WHERE id=?').get(queued.invitationId).message_id,'local-test-message','provider ID retained');
 statusOnly(queued,'email recovery does not return the link or mail body to staff');
 await compareInvitationViews(mid,'pending');
 db.exec("CREATE TRIGGER reject_receipt BEFORE UPDATE OF message_id ON member_invitations BEGIN SELECT RAISE(ABORT,'mock receipt storage unavailable'); END;");
 const uncertain=await post({...base,delivery:'email'});
 equal(uncertain.delivery,'queued','provider acceptance survives receipt write failure');
 statusOnly(uncertain,'receipt failure does not expose the link or mail body to staff');
 ok(uncertain.deliveryError.includes('local-test-message'),'provider receipt remains available for reconciliation');
 equal((await history(mid)).history.find(row=>row.id===uncertain.invitationId).delivery,'unconfirmed','history warns of unrecorded outcome');
 equal(delivered.length,3,'receipt storage error does not resend the email');
 db.exec('DROP TRIGGER reject_receipt');
 const recovered=await activate(emailLink(delivered[2]));ok(recovered.session,'direct email enables account recovery');
 const staleSession=await password.GET(new Request(origin+'/api/auth/password',{headers:athleteHeaders}));
 equal(staleSession.status,401,'successful recovery revokes the previous session');
 testEnv.EMAIL={send:async()=>{throw new Error('mock service failure');}};
 const failed=await post({...base,delivery:'email'});equal(failed.delivery,'unconfirmed','unknown send outcome visible');ok(failed.deliveryError,'send failure explained');statusOnly(failed,'send failure does not expose credentials');
 const cancelMid=await member('Cancellation athlete','cancel@example.test');
 const cancel=await post({...base,memberId:cancelMid,expectedEmail:'cancel@example.test'});
 await post({action:'revoke',memberId:cancelMid,invitationId:cancel.invitationId},200);await activate(cancel,400);equal((await history(cancelMid)).history.find(x=>x.id===cancel.invitationId).status,'revoked','manual revocation tracked');
 const googleMid=await member('Google athlete','google@example.test');
 const googleBase={...base,memberId:googleMid,expectedEmail:'google@example.test'};
 const beforeGoogle=await post(googleBase);
 await compareInvitationViews(googleMid,'pending');
 db.prepare("UPDATE members SET google_subject='google-linked' WHERE id=?").run(googleMid);
 await compareInvitationViews(googleMid,'revoked');
 await activate(beforeGoogle,400);
 await post(googleBase,409);
 await passwordAction({action:'invite',memberId:googleMid},admin,409);
 equal((await history(googleMid)).member.activated,1,'linked Google alone counts as activated');
 const second=await member('Second athlete','second@example.test');const changing=await post({...base,memberId:second,expectedEmail:'second@example.test'});
 let response=await gym.POST(req('/api/gym',{action:'member',id:second,name:'Second athlete',email:'changed@example.test',role:'user',status:'active'}));equal(response.status,200,'unactivated email changed');await activate(changing,400);equal((await history(second)).history[0].status,'revoked','email change revokes old link');
 const suspended=await post({...base,memberId:second,expectedEmail:'changed@example.test'});
 const adminPassword='Password amministratore per il test';
 const salt='00'.repeat(16);
 const hash=scryptSync(adminPassword,salt,32,{N:16384,r:8,p:5,maxmem:32*1024*1024}).toString('hex');
 db.prepare("INSERT INTO member_credentials (member_id,password_hash,updated_at) VALUES ('admin',?,?)")
  .run('scrypt$16384$8$5$'+salt+'$'+hash,new Date().toISOString());
 response=await gym.POST(req('/api/gym',{action:'member',id:second,name:'Second athlete',email:'changed@example.test',role:'user',status:'suspended',currentPassword:adminPassword}));equal(response.status,200,'member suspended');await activate(suspended,400);await post({...base,memberId:second,expectedEmail:'changed@example.test'},400);

 const moving=await member('Third athlete','previous-address@example.test');
 const newEmail='current-address@example.test';
 const batch=testEnv.DB.batch;
 let concurrentInvitation;
 testEnv.DB.batch=async statements=>{
  if(statements.some(statement=>statement.sql.includes('INSERT INTO password_setup_tokens'))){
   testEnv.DB.batch=batch;
   const edit=await gym.POST(req('/api/gym',{action:'member',id:moving,name:'Third athlete',email:newEmail,role:'user',status:'active'}));
   equal(edit.status,200,'concurrent email correction');
   concurrentInvitation=await post({...base,memberId:moving,expectedEmail:newEmail});
  }
  return batch(statements);
 };
 try{await post({...base,memberId:moving,expectedEmail:'previous-address@example.test'},409);}
 finally{testEnv.DB.batch=batch;}
 const currentInvitation=(await history(moving)).history[0];
 equal(currentInvitation.id,concurrentInvitation.invitationId,'only current invitation exists');
 equal(currentInvitation.status,'pending','outdated request did not revoke the current invitation');
 await activate(concurrentInvitation);
 testEnv.PUBLIC_APP_URL='https://canonical.example.test';const canonical=await post({...base,memberId:cancelMid,expectedEmail:'cancel@example.test'});ok(canonical.url.startsWith('https://canonical.example.test/#attiva='),'canonical public origin');
 db.prepare('UPDATE member_invitations SET expires_at=0 WHERE id=?').run(canonical.invitationId);equal((await history(cancelMid)).history.find(x=>x.id===canonical.invitationId).status,'expired','expired status');
 await compareInvitationViews(cancelMid,'expired');
 testEnv.EMAIL={send:async message=>{delivered.push(message);return {messageId:'local-test-message'};}};
 const firstMail=await post({...base,memberId:cancelMid,expectedEmail:'cancel@example.test',delivery:'email'});
 equal(firstMail.purpose,'invite','first invitation keeps its purpose');
 statusOnly(firstMail,'automatic first invitation hides the secret and mail body from staff');
 await activate(emailLink(delivered.at(-1)));
 equal((await history(cancelMid)).member.recoveryEmailVerified,true,'an automatic first invitation verifies the mailbox');
 response=await invitations.POST(req('/api/admin/invitations',{...base,currentPassword:'x'.repeat(5000)}));equal(response.status,413,'bounded request body');

 const adoptionRequest = headers => adoption.GET(new Request(origin+'/api/admin/adoption', {headers}));
 equal((await adoptionRequest({})).status,401,'adoption requires authentication');
 equal((await adoptionRequest(user)).status,403,'adoption requires admin role');
 equal((await adoptionRequest({...admin,'sec-fetch-site':'cross-site'})).status,403,'adoption rejects cross-site requests');
 equal(await (await adoptionRequest(admin)).json(), {
   invitations:{count:0,total:0},firstWorkout:{count:0,total:0},repeatWorkouts:{count:0,total:0},
 },'current profiles and invitations have not completed their measurement windows');

 const now = Date.now(), day = 86400000;
 const ago = days => new Date(now - days * day).toISOString();
 const members = [
   ['first',12,'user'],['late',14,'user'],['recent',4,'user'],['both',34,'user'],['repeat',40,'user'],
   ['same-day',44,'user'],['late-repeat',45,'user'],['old',75,'user'],['old-admin',15,'admin'],
 ];
 const addMember = db.prepare('INSERT INTO members(id,name,email,role,created_at) VALUES (?,?,?,?,?)');
 for (const [id,age,role] of members) addMember.run(id,id,id+'@example.test',role,ago(age));
 const addEntry = db.prepare(`INSERT INTO entries
   (id,member_id,exercise_id,weight,reps,sets,performed_at,created_at)
   VALUES (?,?,'adoption-exercise',1,1,1,?,?)`);
 db.exec("INSERT INTO exercises(id,name,muscle) VALUES('adoption-exercise','Exercise','Other')");
 const entries = [
   ['first',10,10],['late',5,5],['recent',2,2],['both',32,32],['both',25,25],
   ['repeat',30,30],['repeat',25,25],['same-day',40,42],['same-day',39,42],
   ['late-repeat',42,42],['late-repeat',13,13],['old',73,73],['old-admin',13,13],
 ];
 entries.forEach(([id,created,performed],index) => addEntry.run('adoption-'+index,id,ago(performed).slice(0,10),ago(created)));

 const addInvite = db.prepare(`INSERT INTO member_invitations
   (id,member_id,created_by,token_hash,email,purpose,created_at,expires_at,accepted_at,revoked_at)
   VALUES (?,?,'admin',?,?,?,?,?,?,?)`);
 const invitationsByAge = [
   ['first','invite',8,null,7.5],['first','invite',7.5,7,null],['late','invite',8,null,null],
   ['both','invite',10,8,null],['repeat','reset',3,2.5,null],['same-day','invite',0.1,null,null],
   ['late-repeat','invite',32,31.5,null],['old-admin','invite',13,12.5,null],
 ];
 invitationsByAge.forEach(([id,purpose,created,accepted,revoked],index) => {
   const key = 'adoption-invite-'+index;
   addInvite.run(key,id,key,id+'@example.test',purpose,ago(created),
     Math.floor((now-(created-1)*day)/1000),accepted===null?null:ago(accepted),revoked===null?null:ago(revoked));
 });

 const adoptionResponse = await adoptionRequest(admin);
 equal(adoptionResponse.status,200,'admin adoption report loads');
 equal(adoptionResponse.headers.get('cache-control'),'private, no-store','adoption is never publicly cacheable');
 equal(await adoptionResponse.json(), {
   invitations:{count:1,total:3},firstWorkout:{count:2,total:3},repeatWorkouts:{count:2,total:4},
 },'aggregate windows handle replaced invites, duplicate workout dates, admins, and late events');
 console.log(JSON.stringify({passed:checks,verified:['admin-only invitations','canonical recipient','email draft and mailto','HTML escaping','automatic sender readiness','provider acceptance vs delivery','athlete mailbox verification','private recovery link','no reset from legacy links','Google-only account protection','activation tracking','revocation','replacement','changed email','suspension','expiry','request limits','private aggregate adoption cohorts']}));
}finally{db.close();await rm(compiled,{force:true});}

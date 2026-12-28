'use strict';
delete process.env.ENCOUNTER_MODE;
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {spawn,spawnSync}=require('node:child_process');
const {readFileSync}=require('node:fs');
const {setTimeout:sleep}=require('node:timers/promises');
const {createRelay}=require('../remote-server.cjs');
// 可传入原版模块复验跨版本接力。独立检出时用原配对上限启动前一实例。
const original=process.env.ENCOUNTER_TEST_PRIOR_MODULE ? require(process.env.ENCOUNTER_TEST_PRIOR_MODULE).createRelay : options=>createRelay({capacity:16,...options});
const host='consult.azhi-xinxin.cn',origin='https://'+host,cookie='encounter_trial=local-example';
const loopback='127.0.0.1',fields={Cookie:'extra=ignored; '+cookie};
const listen=async(t,server)=>{
 server.listen(0,loopback);await once(server,'listening');
 t.after(()=>{server.close();server.closeAllConnections()});
 return server.address().port
};
const until=async ready=>{
 for(let i=0;i<300;i++){if(await ready())return;await sleep(10)}
 assert.fail('等待超时')
};
function request(port,path,auth,body={},extra={},method='POST'){
 let q;
 const headers={Host:host,'Content-Type':'application/json',
  ...(['/events','/mcp'].includes(path)?{}:{Origin:origin}),
  ...(auth?{Authorization:'Bearer '+auth}:{}),...extra};
 const promise=new Promise((resolve,reject)=>{
  q=http.request({host:loopback,port,path,method,agent:false,headers},r=>{
   const parts=[];
   r.on('data',chunk=>parts.push(chunk));
   r.on('error',reject);r.on('end',()=>{
    const text=Buffer.concat(parts).toString();
    resolve({status:r.statusCode,headers:r.headers,text})
   })
  });
  q.on('error',reject);q.setTimeout(10000,()=>q.destroy(Error('timeout '+path)));
  q.end(method==='POST'?typeof body==='string'?body:JSON.stringify(body):undefined)
 });
 promise.abort=()=>q.destroy();
 return promise
}
async function send(port,path,auth,body={},status=200,extra={},method){
 const r=await request(port,path,auth,body,extra,method);
 assert.equal(r.status,status,path+' '+r.status+' != '+status);
 assert.equal(r.headers['cache-control'],'no-store');
 return r.text?JSON.parse(r.text):null
}
const pair=(port,status)=>send(port,'/pair',null,{},status,fields);
const poll=(port,c,status)=>send(port,'/poll',c.host,{visible:true},status);
const events=(port,c,after=0)=>send(port,'/events',c.wake,{after});
const bell=(port,c)=>send(port,'/bell',c.host,{events:['敲门']});
const result=(port,c,id,value)=>send(port,'/result',c.host,{id,result:value});
const act=async(port,c,id)=>{
 const reply=await send(port,'/mcp',c.token,{jsonrpc:'2.0',id,method:'tools/call',
  params:{name:'encounter_act',arguments:{steps:['敲门']}}});
 assert.equal(reply.id,id);
 const value=JSON.parse(reply.result.content[0].text);
 assert.equal(!reply.result.isError,value.ok);
 return value
};
const ping={jsonrpc:'2.0',id:1,method:'ping'};
const endpoint=require.resolve('../remote-server.cjs');
async function start(t,gamePort,legacyPort){
 // 源码检出没有发布用的 wake.zip，在隔离目录放入测试用空 ZIP。
 const fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'encounter-relay-test-'));
 const exe=path.join(dir,'remote-server.cjs');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.copyFileSync(endpoint,exe);
 fs.writeFileSync(path.join(dir,'wake.zip'),Buffer.concat([Buffer.from([80,75,5,6]),Buffer.alloc(18)]));
 const placeholder=http.createServer();
 placeholder.listen(0,loopback);await once(placeholder,'listening');
 const port=placeholder.address().port;
 await new Promise(resolve=>placeholder.close(resolve));
 const child=spawn(process.execPath,['--disable-proto=throw','--max-semi-space-size=2','--max-old-space-size=96',exe],{env:{
  ENCOUNTER_RELAY_PORT:String(port),ENCOUNTER_GAME_PORT:String(gamePort),ENCOUNTER_LEGACY_RELAY:String(legacyPort)
 },stdio:['ignore','ignore','inherit']});
 t.after(async()=>{if(child.kill())await once(child,'exit')});
 await until(async()=>{try{return (await request(port,'/health',null,{}, {Host:loopback},'GET')).status===200}catch{return false}});
 return {port,child}
}
test('原版配对、排队中的动作与事件从新入口接续，新旧令牌隔离，取消和撤销均生效',async t=>{
 const old=original({authorize:async c=>c===cookie,pollMs:2000,eventMs:2000});
 const oldPort=await listen(t,old);
 const prior=await pair(oldPort),inFlight=act(oldPort,prior,1),earlyPoll=poll(oldPort,prior);
 const first=await earlyPoll;
 const heldEvents=events(oldPort,prior);
 const forwarded=[];
 let closed=0;
 old.prependListener('request',(req,res)=>{
  forwarded.push([req.url,req.headers]);
  if(req.url==='/poll')res.on('close',()=>closed++)
 });
 const next=createRelay({legacyPort:oldPort,authorize:async c=>c===cookie});
 const port=await listen(t,next);
 const current=await pair(port);
 await result(port,prior,first.id,{ok:true,marker:42});
 assert.equal((await inFlight).marker,42);
 assert.equal((await act(port,prior,1)).marker,42);
 await bell(port,prior);assert.deepEqual(await heldEvents,{seq:1,events:['敲门']});
 const later=events(port,prior,1);
 await bell(port,prior);assert.deepEqual(await later,{seq:2,events:['敲门']});
 const oldScreen=poll(port,prior);
 await until(()=>forwarded.some(([url])=>url==='/poll'));
 await send(port,'/status',prior.host,{resume:true});assert.deepEqual(await oldScreen,{});
 const newer=act(port,prior,2);
 const packet=await poll(port,prior);assert.equal(packet.name,'encounter_act');
 await result(port,prior,packet.id,{ok:true,marker:43});assert.equal((await newer).marker,43);
 const task=act(port,prior,3);
 await until(()=>forwarded.filter(([url])=>url==='/mcp').length===3);
 await send(port,'/mcp',prior.token,{jsonrpc:'2.0',method:'notifications/cancelled',params:{requestId:3}},202);
 assert.match((await task).说明,/取消/);
 const before=closed;
 const pending=request(port,'/poll',prior.host,{visible:true}).catch(e=>e.code);
 const dropped=request(port,'/events',prior.wake,{after:2});
 await until(()=>forwarded.filter(([url])=>url==='/poll').length>=3);
 // 浏览器断开仅释放对应轮询，另一路事件继续接收。
 await send(port,'/poll',prior.host,{visible:true},409);
 // 通过可中断的请求句柄验证下一轮断开。
 await send(port,'/status',prior.host,{resume:true});await pending;
 await until(()=>closed>=before+2);
 const abort=request(port,'/poll',prior.host,{visible:true});
 const ended=abort.catch(e=>e.code);
 await until(()=>forwarded.filter(([url])=>url==='/poll').length>=5);
 abort.abort();await ended;await until(()=>closed>=before+3);
 await bell(port,prior);assert.equal(JSON.parse((await dropped).text).seq,3);
 const resumed=act(port,prior,4),fresh=await poll(port,prior);
 await result(port,prior,fresh.id,{ok:true});assert.equal((await resumed).ok,true);
 const count=forwarded.length;
 for(const invalid of [null,'short','x'.repeat(44),current.host,current.wake,current.assistant])
  await send(port,'/mcp',invalid,ping,401);
 await send(port,'/mcp',prior.token,ping,400,{'MCP-Protocol-Version':'unsupported'});
 await send(port,'/mcp',prior.token,ping,403,{Host:'invalid.test'});
 await send(port,'/poll',prior.host,{visible:true},403,{Origin:'https://invalid.test'});
 await send(port,'/poll',prior.host,{},405,{},'GET');
 await send(port,'/poll?x',prior.host,{},404);
 await send(port,'/result',prior.host,'x'.repeat(262145),413);
 await send(port,'/mcp',prior.token,'x'.repeat(16385),413);
 await send(port,'/mcp',prior.token,{},415,{'Content-Type':'text/html'});
 await send(port,'/mcp',current.token,ping);
 assert.equal(forwarded.length,count);
 await send(port,'/mcp',prior.token,ping,200,{...fields,'X-Test':'drop','MCP-Protocol-Version':'2025-06-18'});
 const [,headers]=forwarded.at(-1);
 assert.equal(headers['mcp-protocol-version'],'2025-06-18');
 assert.equal(headers.cookie,undefined);assert.equal(headers['x-test'],undefined);
 const wrong=await request(port,'/mcp',prior.host,ping);
 assert.equal(wrong.status,401);assert.equal(wrong.headers['www-authenticate'],'Bearer');
 assert.equal(forwarded.filter(([url])=>url==='/result').length,3);
 await send(port,'/revoke',prior.host);
 await send(port,'/mcp',prior.token,ping,401);
 await send(port,'/mcp',current.token,ping);
});
test('旧进程中断时仅交付一次。未启用旧进程时未知令牌得到 401',async t=>{
 let count=0;
 const legacyPort=await listen(t,http.createServer((req,res)=>{count++;res.destroy()}));
 const port=await listen(t,createRelay({legacyPort}));
 const isolated=await listen(t,createRelay());
 const sample='x'.repeat(43);
 await send(port,'/revoke',sample,{},502);
 await send(isolated,'/revoke',sample,{},401);
 assert.equal(count,1);
 for(const env of [{ENCOUNTER_LEGACY_RELAY:'18855'},{ENCOUNTER_RELAY_PORT:'0'},{ENCOUNTER_GAME_PORT:'65536'}]){
  assert.equal(spawnSync(process.execPath,[endpoint],{env,timeout:2000}).status,1)
 }
});
test('8 个并行鉴权，56 个排队名额，超时及断开释放名额',async t=>{
 let total=0,release;
 const barrier=new Promise(r=>release=r);
 const server=createRelay({capacity:64,authorize:async()=>{total++;await barrier;return true}});
 const port=await listen(t,server);
 let seen=0;
 server.on('request',()=>seen++);
 assert.equal(server.maxConnections,384);
 const requests=[];
 for(let i=0;i<64;i++)requests.push(request(port,'/pair'));
 await until(()=>seen===64&&total===8);
 assert.equal((await request(port,'/pair')).status,429);
 const canceled=requests.at(-1).catch(e=>e.code);
 requests.at(-1).abort();await canceled;await sleep(20);
 const replacement=request(port,'/pair');
 await until(()=>seen===66);
 await pair(port,429);
 assert.equal((await replacement).status,429);
 assert.equal(total,8);
 release();
 const responses=await Promise.all(requests.slice(0,-1));
 assert.equal(responses.filter(r=>r.status===200).length,8);
 assert.equal(responses.filter(r=>r.status===429).length,55);
 await pair(port);
 assert.equal(total,9);
});
test('实进程端口，旧 16 对和新 48 对同时在线，双路长轮询与 8 轮大回执',async t=>{
 let concurrency=0,peak=0;
 const gate=http.createServer(async(req,res)=>{
  assert.equal(req.method,'HEAD');assert.equal(req.url,'/journey.js');
  assert.equal(req.headers.host,host);assert.equal(req.headers.origin,origin);
  assert.equal(req.headers.cookie,cookie);
  peak=Math.max(peak,++concurrency);await sleep(15);
  concurrency--;res.writeHead(200);res.end()
 });
 const gamePort=await listen(t,gate);
 const legacyPort=await listen(t,original({authorize:async c=>c===cookie}));
 const old=[];
 for(let i=0;i<16;i++)old.push(await pair(legacyPort));
 const {port,child}=await start(t,gamePort,legacyPort);
 const fresh=await Promise.all(Array.from({length:48},()=>pair(port)));
 assert.equal(peak,8);
 await pair(port,429);
 const all=[...old,...fresh];
 const tokens=new Set(all.flatMap(c=>Object.values(c)));
 assert.equal(tokens.size,256);
 for(const token of tokens)assert.match(token,/^[\w-]{43}$/);
 const screens=all.map(c=>poll(port,c)),bells=all.map(c=>events(port,c));
 await sleep(100);
 const tasks=all.map(c=>act(port,c,1));
 await Promise.all(all.map(c=>bell(port,c)));
 const packets=await Promise.all(screens);
 assert.equal(new Set(packets.map(p=>p.id)).size,64);
 for(const evt of await Promise.all(bells))assert.deepEqual(evt,{seq:1,events:['敲门']});
 await Promise.all(all.map((c,i)=>result(port,c,packets[i].id,{ok:true,i})));
 (await Promise.all(tasks)).forEach((v,i)=>assert.equal(v.i,i));
 const large=process.env.MIXED?'海'+'a'.repeat(261000):'海'.repeat(87000);
 for(let id=2;id<=9;id++){
  await Promise.all(fresh.map(async(c,i)=>{
   const waiting=act(port,c,id),packet=await poll(port,c);
   await result(port,c,packet.id,{ok:id!==2,i,id,large});
   const v=await waiting;
   assert.equal(v.large.length,large.length);assert.equal(v.i,i);assert.equal(v.id,id)
  }))
 }
 const c=fresh[0];
 const duplicate=await act(port,c,2);
 assert.equal(duplicate.ok,false);assert.match(duplicate.说明,/已有回执/);
 assert.equal((await act(port,c,7)).large,undefined);
 assert.equal((await act(port,c,8)).large?.length,large.length);
 assert.equal((await act(port,c,9)).large?.length,large.length);
 const live=await request(port,'/wake.zip',null,{},fields,'GET');
 assert.equal(live.status,200);assert.equal(live.headers['content-type'],'application/zip');
 await send(port,'/revoke',c.host);await pair(port);
 const peakKiB=Number(/VmHWM:\s+(\d+)/.exec(readFileSync('/proc/'+child.pid+'/status','utf8'))[1]);
 t.diagnostic('中继 RSS 峰值 '+peakKiB+' KiB，鉴权并发峰值 '+peak);
 assert.ok(peakKiB<224*1024);
});
test('384 个回环连接占满后拒绝第 385 个，释放后恢复',async t=>{
 const net=require('node:net');
 const server=createRelay();
 const port=await listen(t,server);
 let accepted=0;
 server.on('connection',()=>accepted++);
 const sockets=Array.from({length:384},()=>net.connect(port,loopback));
 t.after(()=>sockets.forEach(s=>s.destroy()));
 await until(()=>accepted===384);
 const drop=once(server,'drop');
 const extra=net.connect(port,loopback);
 extra.on('error',()=>{});
 await drop;extra.destroy();
 assert.equal(accepted,384);
 const released=once(sockets[0],'close');
 sockets[0].destroy();await released;
 await until(()=>new Promise(resolve=>server.getConnections((e,n)=>resolve(n===383))));
 await send(port,'/health',null,{},200,{Host:loopback},'GET');
 assert.equal(accepted,385);
});
test('动作交付后客户端断开，再次提交同一请求时沿用回执',async t=>{
 const legacyPort=await listen(t,original({authorize:async()=>true}));
 const port=await listen(t,createRelay({legacyPort,authorize:async()=>true}));
 for(const issuer of [legacyPort,port]){
  const c=await pair(issuer);
  const task=request(port,'/mcp',c.token,{jsonrpc:'2.0',id:11,method:'tools/call',
   params:{name:'encounter_act',arguments:{steps:['敲门']}}});
  const packet=await poll(port,c);
  const closed=task.catch(e=>e.code);task.abort();await closed;
  await result(port,c,packet.id,{ok:true,marker:90});
  const waiting=poll(port,c);
  assert.equal((await act(port,c,11)).marker,90);
  await send(port,'/status',c.host,{resume:true});assert.deepEqual(await waiting,{});
 }
});
test('大回执在单独队列中限流，取消请求能归还名额',async t=>{
 const server=createRelay({authorize:async()=>true});
 const port=await listen(t,server);
 const c=await pair(port);
 const partial=[];
 let seen=0;
 server.on('request',()=>seen++);
 for(let i=0;i<64;i++){
  const q=http.request({host:loopback,port,path:'/result',method:'POST',agent:false,
   headers:{Host:host,Origin:origin,Authorization:'Bearer '+c.host,'Content-Type':'application/json','Content-Length':'100'}});
  q.on('error',()=>{});q.write('{');partial.push(q)
 }
 t.after(()=>partial.forEach(q=>q.destroy()));
 await until(()=>seen===64);
 await send(port,'/result',c.host,{},429);
 await send(port,'/mcp',c.token,ping);
 await pair(port);
 for(const q of partial)q.destroy();
 await sleep(30);
 await send(port,'/result',c.host,{},400);
});

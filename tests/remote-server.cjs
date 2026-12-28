'use strict';
delete process.env.ENCOUNTER_MODE;
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {createRelay}=require('../remote-server.cjs');
const {commands,parse}=require('../web/companion-controls.js');
const {Bell,observe}=require('../wake-bridge.cjs');
const origin='https://game.test',host='game.test',cookie='encounter_trial=sample';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function knockBridge(){
 let now=0,timer;
 const sent=[];
 const bell=new Bell(events=>{sent.push(events)},{
  now:()=>now,setTimeout:(fn,ms)=>timer={fn,at:now+ms},
  clearTimeout:id=>{if(id===timer)timer=undefined}
 });
 const cli=seq=>observe(JSON.stringify({类型:'动静',序号:seq,动静:['敲门','敲门','敲门 123456']}),true,bell);
 cli(1);assert.equal(timer.at,1300);
 now=timer.at;timer.fn();timer=undefined;
 assert.deepEqual(sent,[['敲门']]);
 cli(1);assert.equal(timer,undefined);
 const mcp=msg=>observe(JSON.stringify({jsonrpc:'2.0',...msg}),false,bell);
 mcp({method:'notifications/encounter/bell',params:{events:['敲门']}});
 assert.equal(timer.at-now,15000);
 const seen={ok:true,步骤:[{动静:['敲门']}]};
 mcp({id:1,result:{content:[{type:'text',text:JSON.stringify(seen)}]}});
 assert.equal(timer,undefined);
 assert.deepEqual(sent,[['敲门']]);
}
async function test(){
 knockBridge();
 const server=createRelay({host,origin,authorize:async c=>c===cookie,capacity:2,pollMs:160,eventMs:125,offerMs:100,callMs:160,ttl:1800,historyMs:180});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const {port}=server.address();
 function send(path,body={},auth,status=200,extra={},method='POST'){
  const headers={Host:host,'Content-Type':'application/json',...(!['/mcp','/events'].includes(path)?{Origin:origin}:{}),
   ...(auth?{Authorization:'Bearer '+auth}:{}),...extra};
  return new Promise((resolve,reject)=>{
   const q=http.request({host:'127.0.0.1',port,method,path,headers,agent:false},r=>{
    let text='';r.setEncoding('utf8');r.on('data',d=>text+=d);
    r.on('end',()=>{
     try{
      assert.equal(r.statusCode,status,path+' expected '+status+' got '+r.statusCode);
      assert.equal(r.headers['cache-control'],'no-store');
      assert.equal(r.headers['access-control-allow-origin'],undefined);
      resolve(text?JSON.parse(text):null)
     }catch(e){reject(e)}
    })
   });
   q.on('error',reject);q.setTimeout(4000,()=>q.destroy(Error('timeout '+path)));
   q.end(method==='POST'?(typeof body==='string'?body:JSON.stringify(body)):undefined)
  })
 }
 try{
  const pair=(status=200)=>send('/pair',{},null,status,{Cookie:'foo=discard; '+cookie+'; bar=discard'});
  await send('/health',{},null,200,{Host:'127.0.0.1:'+port},'GET');
  await send('/health',{},null,404,{},'GET');
  await send('/pair',{},null,401);
  await send('/pair',{},null,403,{Origin:'https://other.test',Cookie:cookie});
  await send('/pair',{},null,403,{Host:'other.test',Cookie:cookie});
  await send('/pair',{},null,401,{Cookie:cookie+'; '+cookie});
  await send('/pair','{',null,400);await send('/pair',{},null,415,{'Content-Type':'text/plain'});
  const a=await pair(),b=await pair();
  assert.equal(new Set([...Object.values(a),...Object.values(b)]).size,8);
  for(const value of Object.values(a))assert.match(value,/^[a-zA-Z0-9_-]{43}$/);
  await pair(429);
  await send('/mcp',{},a.host,401);await send('/mcp',{},a.wake,401);
  await send('/mcp',{},a.token,405,{},'GET');
  await send('/mcp',{},a.token,403,{Origin:'https://other.test'});
  await send('/mcp',{},a.token,400,{'MCP-Protocol-Version':'bad'});
  await send('/mcp','x'.repeat(16385),a.token,413);
  await send('/poll',{visible:true},a.token,401);await send('/events',{after:0},a.host,401);
  await send('/revoke',{},a.token,401);
  await send('/events',{after:-1},a.wake,400);await send('/bell',{events:['脚印']},a.host);
  const rpc=(id,method,params={},status=200)=>send('/mcp',{jsonrpc:'2.0',id,method,params},a.token,status);
  const init=(await rpc(1,'initialize',{protocolVersion:'2025-06-18'})).result;
  assert.equal(init.protocolVersion,'2025-06-18');
  assert.equal(init.serverInfo.version,require('../package.json').version);
  assert.equal(await rpc(undefined,'notifications/initialized',{},202),null);
  assert.deepEqual((await rpc(2,'ping')).result,{});
  const {tools}=(await rpc(3,'tools/list')).result;
  assert.equal(tools.length,5);
  require('./tool-contract.cjs').verify(tools);
  const look=tools.find(t=>t.name==='encounter_look'),act=tools.find(t=>t.name==='encounter_act');
  for(const label of ['房间','家具','坐标','客人'])assert.ok(look.description.includes(label),label);
  for(const label of ['帮助','钥匙','寄信'])assert.ok(act.description.includes(label),label);
  for(const step of ['进屋','敲门','好友','煮汤','买家具 木椅','摆放 木椅 3 4','扩建','出门']){
   assert.ok(act.description.includes(step),step);
   assert.ok(commands.split('、').includes(step),step);
   assert.equal(parse(step).cmd,step.split(' ')[0])
  }
  assert.equal((await rpc(4,'bad')).error.code,-32601);
  const call=async(id,name,args={})=>{
   const v=await rpc(id,'tools/call',{name:'encounter_'+name,arguments:args});
   assert.equal(v.id,id);
   const value=JSON.parse(v.result.content[0].text);assert.equal(v.result.isError,!value.ok);
   return value
  };
  const poll=()=>send('/poll',{visible:true},a.host);
  const answer=(packet,result={ok:true})=>send('/result',{id:packet.id,result},a.host);
  const oldPage=poll();await sleep(15);
  await send('/status',{resume:true},a.host);
  assert.deepEqual(await oldPage,{});
  for(const [name,args] of [['join',{assistant:'y',create:true}],['join',{create:true,room:'123456'}],['act',{steps:[]}],['wait',{ms:20001}],['look',{x:1}],['leave',{x:1}]]){
   assert.equal((await call(4,name,args)).ok,false)
  }
  assert.equal((await call(5,'look')).ok,false);
  const first=poll();await sleep(15);
  await send('/poll',{visible:true},a.host,409);
  const opening=call(6,'join',{create:true});
  const job=await first;
  assert.equal(job.name,'encounter_create');assert.deepEqual(job.args,{keep:true});
  assert.equal((await call(7,'look')).ok,false);
  await send('/result',{id:job.id,result:{ok:true}},b.host,409);
  await answer(job);assert.deepEqual(await opening,{ok:true});
  await send('/result',{id:job.id,result:{ok:true}},a.host,409);
  assert.deepEqual(await call(6,'join',{create:true}),{ok:true});
  assert.deepEqual(await poll(),{});
  await rpc(1,'initialize',{protocolVersion:'2025-06-18'});
  const renewed=call(6,'join',{create:true});
  await answer(await poll(),{ok:true,fresh:true});assert.equal((await renewed).fresh,true);
  for(const name of ['look','wait','act']){
   for(const stamp of [1,2]){
    const read=call(7,name,name==='act'?{steps:['查号']}:{});
    await answer(await poll(),{ok:true,stamp});assert.equal((await read).stamp,stamp)
   }
  }
  let n=8;
  const home={房间:'客厅',坐标:[3,4],家具:['2 木椅 4 4'],有人敲门:1};
  for(const [name,args,outcome={ok:true,动静:['海螺']}] of [
   ['join',{room:'000000',keep:false}],['join',{room:'222222'}],['act',{steps:['呼唤']}],
   ['act',{steps:['帮助']},{ok:true,指令:commands}],
   ['act',{steps:['敲门']},{ok:true,步骤:[{眼前:'等候开门'}]}],
   ['act',{steps:['进屋','室内走到 3 4','客厅说 大家好']},{ok:true,后宅:home}],
   ['look',{},{ok:true,后宅:home,动静:['敲门']}],
   ['act',{steps:['好友']},{ok:true,按钮:['给钥匙','婉拒']}],
   ['act',{steps:['点 给钥匙']},{ok:true,按钮:['确认给钥匙','再等等']}],
   ['act',{steps:['点 确认给钥匙']},{ok:true,按钮:['发出去的钥匙 · 1']}],
   ['wait',{ms:50}],['look',{}],['leave',{}]
  ]){
   const pending=call(++n,name,args);
   const packet=await poll();
   assert.equal(packet.name,args.room==='000000'?'encounter_create':'encounter_'+name);
   assert.deepEqual(packet.args,args.room==='000000'?{keep:false}:name==='join'?{...args,keep:true}:args);
   await answer(packet,outcome);assert.deepEqual(await pending,outcome)
  }
  const noRepeat=call(++n,'act',{steps:['呼唤']});
  const stale=await poll();
  assert.ok(stale.id);assert.deepEqual(await poll(),{});assert.equal((await noRepeat).ok,false);
  await send('/result',{id:stale.id,result:{ok:true}},a.host,409);
  await send('/bell',{events:['敲门']},a.wake,401);
  await send('/bell',{events:['敲门'],name:'访客'},a.host,400);
  const waiting=send('/events',{after:0},a.wake);await sleep(15);
  await send('/events',{after:0},a.wake,409);
  await send('/bell',{events:['敲门','敲门','敲门 123456','有人敲门','脚印',{name:'敲门'}]},a.host);
  assert.deepEqual(await waiting,{seq:1,events:['敲门']});
  await send('/bell',{events:['海螺','海螺','邀约','敲门']},a.host);
  assert.deepEqual(await send('/events',{after:0},a.wake),{seq:2,events:['敲门','海螺','邀约']});
  assert.deepEqual(await send('/events',{after:1},a.wake),{seq:2,events:['海螺','邀约','敲门']});
  assert.deepEqual(await send('/events',{after:2},a.wake),{seq:2,events:[]});
  assert.deepEqual(await send('/events',{after:0},b.wake),{seq:0,events:[]});
  assert.deepEqual(await send('/events',{after:0},a.wake),{seq:2,events:[]});
  const sleeping=send('/poll',{visible:false},a.host);
  await sleep(10);assert.equal((await call(++n,'look')).ok,false);await sleeping;
  const inFlight=call(++n,'look');await poll();
  await send('/revoke',{},a.host);assert.equal((await inFlight).ok,false);
  await send('/events',{after:0},a.wake,401);await send('/mcp',{},a.token,401);await send('/poll',{},a.host,401);
  const c=await pair();
  const pendingPoll=send('/poll',{visible:true},c.host,401);await sleep(15);
  await send('/revoke',{},c.host);await pendingPoll;
  await sleep(1810);await send('/mcp',{},b.token,401);
  console.log('远程 MCP 服务通过。门禁、来源、限额、令牌隔离、协议与五工具、后宅帮助、双向轮询、单次交付、超时、敲门过滤与桥接、撤销和过期。')
 }finally{server.close();server.closeAllConnections()}
}
test().catch(e=>{console.error(e.message,e.stack?.split('\n').slice(1,3));process.exitCode=1});

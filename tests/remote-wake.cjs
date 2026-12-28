'use strict';
delete process.env.ENCOUNTER_MODE;
// 云端和本机回调均用测试进程自己的回环端口，数据为一次性样本。
const assert=require('node:assert/strict');
const {once}=require('node:events');
const http=require('node:http'),https=require('node:https');
const {randomBytes,createHmac}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const {spawnSync}=require('node:child_process');
const {Bell,observe,localSender,names,options:local}=require('../wake-bridge.cjs');
const {options,sender,poll}=require('../remote-wake.cjs');
const secret=()=>randomBytes(32).toString('base64url');
const key=secret(),callbackKey=secret();
function args(){
 assert.deepEqual(options([]),{port:0,all:false,wakeFile:undefined});
 assert.deepEqual(options(['--wake-file','sample','--all-events']),{port:0,all:true,wakeFile:'sample'});
 assert.equal(options(['--callback-port','18843']).port,18843);
 for(const bad of [['--wake-file',''],['--callback-port','0'],
  ['--callback-port','65536'],['--callback-port','192.168.1.2:80'],['--token',secret()]])assert.throws(()=>options(bad))
}
function fakeClock(){
 let now=0,timer;
 return {
  now:()=>now,
  setTimeout(fn,ms){return timer={fn,at:now+ms}},
  clearTimeout(id){if(timer===id)timer=null},
  advance(ms){
   const end=now+ms;
   while(timer&&timer.at<=end){
    const {fn,at}=timer;timer=null;now=at;fn()
   }
   now=end
  }
 }
}
function modes(){
 const ambient=['搭档换区','靠近','打招呼','搭档见闻','搭档回来'];
 const direct=['海螺','搭档发话','新对白','邀约','协作','相认','合鸣','来信','传话','敲门','被钓起','留言','婚礼'];
 const sample=[...ambient,...direct,'海螺','外部文本',null,{}];
 assert.deepEqual(names(sample),['搭档换区','靠近','搭档见闻','搭档回来','海螺','新对白','邀约','协作','敲门','被钓起','婚礼']);
 for(const cli of [false,true]){
  const config=local(cli?['--create']:[],{}),output=[],clock=fakeClock();
  const bell=new Bell(localSender(config,null,line=>output.push(JSON.parse(line))),clock,config.mode);
  const events=['婚礼','婚礼','婚礼 私人文字'];
  const msg=cli?{类型:'动静',序号:1,动静:events}:
   {jsonrpc:'2.0',method:'notifications/encounter/bell',params:{events,seq:1}};
  observe(JSON.stringify(msg),cli,bell);clock.advance(1300);
  assert.equal(output.length,1);
  assert.deepEqual(cli?output[0].动静:output[0].params.events,['婚礼'])
 }
 for(const mode of ['silent','follow','light','free']){
  const expected=mode==='silent'?[]:mode==='follow'?direct:[...ambient,...direct];
  assert.deepEqual(names(sample,mode),expected);
  for(const parse of [local,options]){
   assert.equal(parse([],{ENCOUNTER_MODE:mode}).mode,mode);
   assert.equal(parse(['--mode',mode],{ENCOUNTER_MODE:'other'}).mode,mode);
   assert.throws(()=>parse(['--mode','wrong']));
   assert.throws(()=>parse([],{ENCOUNTER_MODE:'wrong'}))
  }
  const config=local(['--mode',mode]);
  assert.equal(config.child.includes('--bell'),mode!=='silent');
  assert.deepEqual(config.child.slice(-2),['--mode',mode]);
  assert(!local(['--mode',mode,'--create']).child.includes('--mode'));
  const output=[],clock=fakeClock();
  const bell=new Bell(localSender(config,null,line=>output.push(JSON.parse(line))),clock,mode);
  const message=seq=>JSON.stringify({jsonrpc:'2.0',method:'notifications/encounter/bell',params:{events:sample,seq}});
  assert.equal(observe(message(1),false,bell),true);
  clock.advance(1000);observe(message(2),false,bell);
  clock.advance(300);observe(message(2),false,bell);observe(message(1),false,bell);clock.advance(65000);
  assert.deepEqual(output,expected.length?[{jsonrpc:'2.0',method:'notifications/encounter/bell',params:{events:expected,seq:2}}]:[]);
  assert.equal(observe(JSON.stringify({jsonrpc:'2.0',id:1,result:{structuredContent:{ok:true,搭档说:'旅途'}}}),false,bell),undefined)
 }
 const silent=spawnSync(process.execPath,[require.resolve('../remote-wake.cjs'),'--mode','silent','--callback-port','18843'],{encoding:'utf8',timeout:2500});
 assert.equal(silent.status,0);assert.equal(silent.stdout,'');
 console.log('通过 · 四档、环境变量优先级、静默离线、MCP 同批合并、重复与倒序丢弃')
}
function cursors(){
 const out=[],clock=fakeClock();
 const bell=new Bell(events=>out.push(events),clock,'follow');
 const seen=data=>observe(JSON.stringify({jsonrpc:'2.0',id:1,result:{structuredContent:data}}),false,bell);
 bell.add(['海螺','邀约'],1);bell.add(['海螺','搭档换区'],2);
 seen({ok:true,批次:1,动静:['海螺','邀约']});
 clock.advance(1300);assert.deepEqual(out,[['海螺']]);
 bell.add(['协作'],3);seen({ok:false,步骤:[{成功:true,批次:3,动静:['协作']},{成功:false}]});
 clock.advance(16000);assert.equal(out.length,1);
 seen({ok:true,批次:4,动静:['婚礼']});bell.add(['婚礼'],4);
 clock.advance(16000);assert.equal(out.length,1);
 bell.add(['敲门'],5);bell.add(['传话'],6);bell.observedThrough(5);
 clock.advance(1300);assert.deepEqual(out.at(-1),['传话']);
 bell.add(['敲门'],7);seen({ok:true,状态:'已离座'});clock.advance(16000);assert.equal(out.length,2);
 bell.add(['敲门'],1);clock.advance(1300);assert.deepEqual(out.at(-1),['敲门']);
 const lines=[];
 const cli=new Bell(localSender({cli:true},null,line=>lines.push(JSON.parse(line))),clock,'free');
 const row=(序号,动静)=>observe(JSON.stringify({类型:'动静',序号,动静}),true,cli);
 row(1,['看见']);clock.advance(1300);row(2,['靠近']);clock.advance(60000);
 assert.deepEqual(lines,[{类型:'动静',序号:1,动静:['看见']}]);
 row(3,['靠近']);clock.advance(1300);assert.equal(lines.at(-1).序号,3);
 row(4,['搭档见闻']);clock.advance(31000);row(5,['海螺']);clock.advance(1300);
 assert.deepEqual(lines.at(-1),{类型:'动静',序号:5,动静:['海螺']});
 console.log('通过 · 旧回执保留新同名呼唤、分步已读、离座重置、终端旧动静过期')
}
async function test(){
 args();modes();cursors();
 const calls=[],reply=[],reports=[],waits=[];
 const server=http.createServer(async(req,res)=>{
  const parts=[];for await(const b of req)parts.push(b);
  const body=Buffer.concat(parts);
  calls.push({path:req.url,method:req.method,auth:req.headers.authorization,body:JSON.parse(body),signature:req.headers['x-encounter-signature']});
  if(req.url==='/encounter/wake')return res.writeHead(204).end();
  if(req.url!=='/encounter/link/events')return res.writeHead(404).end();
  const next=reply.shift()??500;
  if(next==='offline')return req.socket.destroy();
  if(typeof next==='number')return res.writeHead(next,{Location:'http://127.0.0.1:'+port+'/redirect'}).end();
  res.writeHead(200).end(JSON.stringify(next))
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=server.address().port,original=https.request;
 // 仅把固定 HTTPS 目的地的请求改送本模拟器。
 let cloudCalls=0;
 https.request=(opts,cb)=>{
  assert.equal(opts.hostname,'consult.azhi-xinxin.cn');assert.equal(opts.path,'/encounter/link/events');
  assert.equal(opts.rejectUnauthorized,true);cloudCalls++;
  return http.request({...opts,hostname:'127.0.0.1',port},cb)
 };
 const report=s=>reports.push(s),stopper=new AbortController();
 const delay=async ms=>{waits.push(ms);if(waits.length>30)throw Error('未按预期停止轮询')};
 try{
  const output=[];
  const bell=new Bell(sender(options([]),null,report,line=>output.push(line)));
  reply.push({seq:0,events:[]},{seq:1,events:['搭档赶路','外部文本']},'offline',503,429,
    {seq:2,events:['海螺','海螺','任意内容']},{seq:2,events:['海螺']},{seq:3,events:['海螺']},410);
  const status=await poll(key,bell,false,stopper.signal,report,async ms=>{
   await delay(ms);
   if(reply.length===1)await sleep(1650)
  });
  assert.equal(status,410);assert.equal(cloudCalls,9);
  assert.deepEqual(waits,[750,250,1000,2000,4000,250,250,250]);
  const all=calls.splice(0),cloud=all.filter(c=>c.path==='/encounter/link/events');
  assert.deepEqual(cloud.map(c=>c.body),[0,0,1,1,1,1,2,2,3].map(after=>({after})));
  assert(cloud.every(c=>c.method==='POST'&&c.auth==='Bearer '+key));
  assert.equal(all.length,cloud.length);
  assert.equal(output.length,1);
  assert.match(output[0],/^[^\n]+\n$/);
  const ev=JSON.parse(output[0]);
  assert.deepEqual(Object.keys(ev).sort(),['events','id','sentAt','type']);
  assert.equal(ev.type,'encounter.bell');assert.deepEqual(ev.events,['海螺']);
  assert(Number.isSafeInteger(ev.sentAt));assert.match(ev.id,/^[0-9a-f-]{36}$/);
  console.log('通过 · 通用 JSONL 输出、海螺合并、断线退避和游标续接');
  for(const code of [301,307,401,404,410]){
   reply.push(code);
   assert.equal(await poll(key,bell,false,stopper.signal,report,delay),code);
   assert.equal(calls.length,1);assert.equal(calls.shift().path,'/encounter/link/events')
  }
  reply.push(409,409);
  assert.equal(await poll(key,bell,false,stopper.signal,report,delay),409);
  assert.equal(waits.at(-1),13000);assert.equal(calls.splice(0).length,2);
  for(const [argv,expected] of [[[],['海螺']],[['--all-events'],['婚礼','海螺']]]){
   const config=options(argv,{}),clock=fakeClock(),output=[];
   const localBell=new Bell(sender(config,null,report,line=>output.push(JSON.parse(line))),clock,config.mode);
   reply.push({seq:1,events:['婚礼','海螺','婚礼','婚礼 私人文字']},410);
   assert.equal(await poll(key,localBell,config.all,stopper.signal,report,async()=>clock.advance(1300)),410);
   assert.deepEqual(calls.splice(0).map(c=>c.body.after),[0,1]);
   assert.deepEqual(output.map(row=>row.events),[expected])
  }
  console.log('通过 · 本地终端、MCP 和远程 --all-events 接收婚礼，远程默认仅接收海螺');
  const mode=options(['--mode','follow','--all-events']);
  const clock=fakeClock(),heard=[];
  const follow=new Bell(events=>heard.push(events),clock,mode.mode);
  reply.push({seq:1,events:['搭档换区','海螺']},{seq:2,events:[],observed:1},
    {seq:3,events:['打招呼','协作'],observed:1},{seq:4,events:['协作','相认'],observed:3},
    {seq:4,events:['海螺'],observed:3},410);
  assert.equal(await poll(key,follow,mode.all,stopper.signal,report,async ms=>{
   clock.advance(reply.length===1?2000:ms)
  }),410);
  assert.deepEqual(calls.splice(0).map(c=>c.body.after),[0,1,2,3,4,4]);
  assert.deepEqual(heard,[['协作','相认']]);
  console.log('通过 · 云端已读游标、同名新呼唤保留和旧批次过滤');
  const cb=new Bell(sender({port},callbackKey,report));
  reply.push({seq:6,events:['新对白','搭档见闻','任意内容']},401);
  await poll(key,cb,true,stopper.signal,report,async()=>sleep(1650));
  assert.deepEqual(calls.map(c=>c.path),['/encounter/link/events','/encounter/wake','/encounter/link/events']);
  const localCall=calls[1];
  assert.equal(localCall.auth,undefined);
  assert.deepEqual(localCall.body.events,['新对白','搭档见闻']);
  assert.equal(localCall.signature,createHmac('sha256',callbackKey).update(JSON.stringify(localCall.body)).digest('hex'));
  assert(![key,callbackKey].some(k=>reports.concat(output).join('\n').includes(k)));
  console.log('通过 · 重定向拦截、凭据失效停止、标准事件筛选、本机签名与凭据隔离')
 }finally{
  https.request=original;stopper.abort();server.closeAllConnections();server.close()
 }
}
test().catch(e=>{console.error(e);process.exitCode=1});

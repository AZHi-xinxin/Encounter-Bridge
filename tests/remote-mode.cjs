'use strict';
delete process.env.ENCOUNTER_MODE;
const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http');
const {once}=require('node:events');
const {createRelay}=require('../remote-server.cjs');

async function relay(t,mode){
 const host='game.test',origin='https://'+host;
 const server=createRelay({host,origin,mode,authorize:async()=>true,eventMs:100,pollMs:1500,offerMs:1500});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{server.close();server.closeAllConnections()});
 const {port}=server.address();
 function send(path,auth,body){
  const headers={Host:host,Origin:origin,'Content-Type':'application/json'};
  if(auth)headers.Authorization='Bearer '+auth;
  return new Promise((resolve,reject)=>{
   const req=http.request({host:'127.0.0.1',port,path,method:'POST',headers},res=>{
    let text='';res.setEncoding('utf8');
    res.on('data',chunk=>text+=chunk);
    res.on('end',()=>{
     try{assert.equal(res.statusCode,200,path);resolve(JSON.parse(text))}catch(e){reject(e)}
    })
   });
   req.on('error',reject);req.setTimeout(3000,()=>req.destroy(Error(path)));
   req.end(JSON.stringify(body))
  })
 }
 return async function pair(){
  const auth=await send('/pair',null,{});
  let id=0;
  const bell=events=>send('/bell',auth.host,{events});
  const events=after=>send('/events',auth.wake,{after});
  const call=async(name,args,key=++id)=>{
   const r=await send('/mcp',auth.token,{jsonrpc:'2.0',id:key,method:'tools/call',params:{name:'encounter_'+name,arguments:args}});
   const value=JSON.parse(r.result.content[0].text);
   assert.equal(r.result.isError,!value.ok);
   return value
  };
  const run=async(name,args,value,between,key)=>{
   const ask=send('/poll',auth.host,{visible:true});
   const pending=call(name,args,key);
   const packet=await ask;
   assert.equal(packet.name,'encounter_'+name);
   if(between)await between();
   await send('/result',auth.host,{id:packet.id,result:value});
   return pending
  };
  const act=(steps,value={ok:true},between,key)=>run('act',{steps},value,between,key);
  return {bell,events,run,act,call}
 }
}
test('observations clear pending wake events without consuming same-name arrivals during a tool call',async t=>{
 const pair=await relay(t),a=await pair(),b=await pair();
 await a.bell(['海螺']);await b.bell(['敲门']);
 const waiting=a.events(1);
 const read={ok:true,动静:['海螺'],批次:8,观测时刻:1234,搭档说:'在这儿'};
 assert.deepEqual(await a.run('look',{},read),read);
 assert.deepEqual(await waiting,{seq:2,observed:1,events:[]});
 assert.deepEqual(await a.events(0),{seq:2,observed:1,events:[]});
 assert.deepEqual(await b.events(0),{seq:1,events:['敲门']});
 await a.bell(['海螺']);await a.bell(['邀约']);
 await a.run('wait',{ms:0},read,()=>a.bell(['海螺']));
 assert.deepEqual(await a.events(0),{seq:6,observed:4,events:['海螺']});
 await a.act(['查号'],{ok:true,门牌:'123456'});
 await a.act(['走到 3 4'],{ok:false,说明:'失败',动静:['海螺']});
 assert.deepEqual(await a.events(0),{seq:6,observed:4,events:['海螺']});
 await a.act(['说 好'],{ok:true,动静:['海螺']});
 assert.deepEqual(await a.events(0),{seq:7,observed:6,events:[]});
 await a.bell(['新对白']);await a.run('leave',{},{ok:true});
 assert.deepEqual(await a.events(0),{seq:9,observed:8,events:[]})
});
test('silent and follow filter wake signals only, free and light keep all supported signals',async t=>{
 const calls=['海螺','新对白','邀约','被钓起','协作','合鸣','相认','来信','留言','敲门','传话','搭档发话','婚礼'];
 const all=[...calls,'搭档换区','靠近','打招呼'];
 for(const mode of ['silent','follow','light',undefined]){
  const a=await (await relay(t,mode))();
  await a.bell([...all,'其他内容']);
  assert.deepEqual((await a.events(0)).events,mode==='silent'?[]:mode==='follow'?calls:all);
  const read={ok:true,动静:all,同行路记:'一起走',这一路:'看过风铃夜'};
  assert.deepEqual(await a.run('look',{},read),read)
 }
});
test('light counts actual consecutive successful steps across requests, protects codes and replays',async t=>{
 const pair=await relay(t,'light'),a=await pair(),b=await pair();
 const steps=Array(5).fill('煮汤');
 assert.deepEqual(await a.act(steps),{ok:true});
 assert.deepEqual(await a.act(steps,{ok:true,步骤:[],暂停步骤:1}),{ok:true,步骤:[],暂停步骤:1});
 assert.deepEqual(await b.act(['煮汤']),{ok:true});
 const sixth=await a.act(['客厅说 你好'],{ok:true,搭档说:'请进'},null,'sixth');
 assert.equal(sixth.同行提示,'已连续行动 6 步，可用跟随，或等搭档有动静再继续。');
 assert.equal(sixth.搭档说,'请进');
 assert.deepEqual(await a.call('act',{steps:['客厅说 你好']},'sixth'),sixth);
 assert.deepEqual(await a.act(steps),{ok:true});
 for(const [name,args] of [['look',{}],['wait',{ms:0}],['leave',{}],['join',{room:'123456'}]]){
  const full={ok:true,地点:'后宅',同游:'玩法'};
  assert.deepEqual(await a.run(name,args,full),full);
  assert.deepEqual(await a.act(steps),{ok:true});
  assert.ok((await a.act(['煮汤','小憩'])).同行提示)
 }
 const code={ok:true,门牌:'123456',人类码:'123456789012',说明:'模拟'};
 await a.run('look',{},{ok:true});await a.act(steps);
 assert.deepEqual(await a.act(['查号'],code),code);
 await a.act(steps);
 assert.deepEqual(await a.act(['任务'],{ok:true,提示:'请查看人类码'}),{ok:true,提示:'请查看人类码'})
});
test('free keeps playing; only repeated instructions fold, third identical failure nudges once',async t=>{
 const a=await (await relay(t))();
 const core={ok:true,门牌:'123456',地点:'街坊',按钮:['停下'],地标:['旅店'],对话:'说 你好',搭档说:'来啦',留话:'在家',
  后宅:{房间:'主卧',家具:['床']},跟随中:true,风铃夜:'合摇',节庆:'春花环',动静:[],步骤:[{动作:'客厅说',对话:'你好',成功:true}]};
 const menu={同游:'说明',礼堂导航:['喜堂'],倒影提示:'挑一位',倒影图鉴:{天鹅:'白羽'}};
 const all={...core,...menu};
 assert.deepEqual(await a.act(['客厅说 你好'],all),all);
 assert.deepEqual(await a.run('wait',{ms:0},all),core);
 assert.deepEqual(await a.act(['看'],all),all);
 assert.deepEqual(await a.act(['客厅说 你好'],all),all);
 const trail={...all,这一路:'风铃响',同行路记:['长路']};
 assert.deepEqual(await a.act(['跟随'],trail),trail);
 for(let i=0;i<8;i++)assert.deepEqual(await a.act(Array(8).fill('煮汤')),{ok:true});
 const failure={ok:false,说明:'请先靠近',失败步骤:1,步骤:[{动作:'煮汤',成功:false}],搭档说:'慢慢来',按钮:['停下']};
 for(let i=1;i<=4;i++){
  const out=await a.act(['煮汤'],failure);
  assert.deepEqual(out,i===3?{...failure,同行提示:'这一步连续三次没成功，可先看当前画面和可用按钮。'}:failure)
 }
 await a.act(['煮汤']);
 assert.deepEqual(await a.act(['煮汤'],failure),failure)
});
test('同席每帧结尾只有一句，换席、过期、失败和大回执重试各自读原帧',async t=>{
 const pair=await relay(t,'light'),a=await pair(),b=await pair();
 const line='【那只蟑螂怪一直跟在你身后……🪳】';
 function check(out){
  const text=JSON.stringify(out);
  assert.equal(text.split(line).length,2);
  assert.ok(text.endsWith('"身后":"'+line+'"}'));
  return out
 }
 const story={ok:true,身后:line,地点:'野径'};
 check(await a.run('look',{},story));
 check(await a.run('wait',{ms:0},story));
 assert.ok(check(await a.act(Array(6).fill('状态'),story)).同行提示);
 for(let i=0;i<3;i++)check(await a.act(['点 不存在'],{ok:false,身后:line,说明:'未找到'}));
 assert.deepEqual(await b.run('look',{},{ok:true}),{ok:true});
 const big='字'.repeat(68000);
 for(let i=0;i<3;i++)check(await a.act(['状态'],{...story,正文:big},null,'long-'+i));
 const retried=check(await a.call('act',{steps:['状态']},'long-0'));
 assert.equal(retried.正文,undefined);
 assert.deepEqual(await a.run('look',{},{ok:true}),{ok:true})
});
test('烟花见闻、回执和背包余量随远端工具返回，重试沿用同一张回执',async t=>{
 const a=await (await relay(t))(),steps=['买烟花 心心相映','放烟花'];
 const result={ok:true,烟花:'小橙放了二踢脚。砰砰两声。',烟花回执:'买到一支，点燃一支。',随身烟花:'还剩烟花棒×2'};
 assert.deepEqual(await a.act(steps,result,undefined,51),result);
 assert.deepEqual(await a.call('act',{steps},51),result);
 assert.deepEqual(await a.run('look',{},{ok:true}),{ok:true})
});

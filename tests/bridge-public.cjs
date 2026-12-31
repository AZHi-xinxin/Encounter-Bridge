'use strict';
// 只用 Node 标准库和本机临时端口，游戏和助手都不用启动。
const assert=require('node:assert/strict');
const {randomBytes,createHmac,timingSafeEqual}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {once}=require('node:events');
const http=require('node:http'),path=require('node:path');
const {options,Bell,observe,notify}=require('../wake-bridge.cjs');
delete process.env.ENCOUNTER_MODE;

function handshake(){
 const params={protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'self-test',version:'1'}};
 const input=[{method:'initialize',params,id:1},{method:'notifications/initialized'},{method:'tools/list',id:2}]
  .map(m=>JSON.stringify({jsonrpc:'2.0',...m})+'\n').join('');
 const env={...process.env};
 for(const k of Object.keys(env))if(k.startsWith('ENCOUNTER_')||k==='NODE_PATH'||k==='NODE_OPTIONS')delete env[k];
 const result=spawnSync(process.execPath,['wake-bridge.cjs'],{cwd:path.join(__dirname,'..'),env,input,encoding:'utf8',timeout:8000});
 assert.equal(result.status,0);
 const [init,list]=result.stdout.trim().split('\n').map(s=>JSON.parse(s));
 assert.equal(init.id,1);assert.equal(init.result.protocolVersion,params.protocolVersion);
 assert.equal(list.id,2);
 assert.deepEqual(list.result.tools.map(t=>t.name).sort(),['encounter_act','encounter_join','encounter_leave','encounter_look','encounter_wait']);
 assert.equal(list.result.tools.find(t=>t.name==='encounter_join').inputSchema.properties.create.type,'boolean');
 const wait=list.result.tools.find(t=>t.name==='encounter_wait').inputSchema;
 assert.equal(wait.additionalProperties,false);
 assert.equal(wait.properties.ms.type,'integer');
 assert.equal(wait.properties.ms.minimum,0);assert.equal(wait.properties.ms.maximum,20000);
 const {options:cli,parse}=require('../companion.cjs');
 for(const cmd of ['跟随','取消跟随','停下','独行','进屋','生活','回前厅','出门','确认扩建','煮汤'])
  assert.equal(parse(cmd).cmd,cmd);
 for(const text of ['客厅说 今晚一起看星星','留话 晚安','摆放 木椅 3 4','挪动 2 4 3','买家具 木椅','换墙纸 绿茶','煮汤 左脚雨靴'])
  assert.equal(parse(text).cmd,text.split(' ')[0]);
 assert.equal(cli(['--create']).keep,true);
 assert.equal(cli(['--create','--no-keep']).keep,false);
 assert.throws(()=>cli(['--create','--no-keep','--keep']));
 assert.deepEqual(options(['--create','--no-keep']).child,['companion.cjs','--bell','--create','--no-keep']);
 assert.deepEqual(options(['--room','123456','--no-keep']).child,['companion.cjs','--bell','--room','123456','--no-keep']);
 assert.throws(()=>cli(['--room','123456','--keep','--no-keep']));
 assert.match(list.result.tools.find(t=>t.name==='encounter_join').description,/查号/);
 assert.equal(cli(['--create','--keep','--bell']).create,true);
 for(const args of [['--create','--room','123456'],['--create','--solo'],['--room','000000000000']])assert.throws(()=>cli(args));
 assert.equal(options(['--cloud']).port,0);
 assert.deepEqual(options(['--port','18841','--room','123456']).child,
  ['companion.cjs','--bell','--url','http://127.0.0.1:18841/','--room','123456']);
 assert.deepEqual(options(['--cloud','--create','--keep']).child,['companion.cjs','--bell','--cloud','--create','--keep']);
 assert.throws(()=>options(['--create','--room','123456']));
 for(const port of ['0','65536','localhost:80','80/path'])assert.throws(()=>options(['--callback-port',port]));
 console.log('通过 · MCP 初始化、五个工具和端口设置')
}
// 只用本机内存里的页面替身，模拟旧服务和返回带前导零人类码的新服务。
async function invite(){
 const {openGame,options}=require('../companion.cjs');
 const flags=options(['--create','--keep']);
 const info={room:'123456',seed:3,token:randomBytes(32).toString('base64url')};
 let invited,stamped,chosen=false;
 const game={window:{},joinRoom(){throw Error()},api:async(op,body)=>{
   assert.equal(op,'create');assert.equal(JSON.stringify(body),'{"as":"blue"}');return info
 },newGame:(seed,role,net)=>({seed,role,net}),restart:s=>game.S=s,sync:()=>game.lastGood=1,
 wishPage:()=>chosen=true,Ticket:{stamp(s){stamped=s;return true}}};
 const page={
   goto:async()=>({ok:()=>true}),waitForTimeout:async()=>{},waitForFunction:async()=>{},
   evaluate:async(fn,input)=>input?.create?require('node:vm').runInNewContext('('+fn+')(input)',Object.assign(game,{input})):true
 };
 const context={route:async()=>{},routeWebSocket:async()=>{},newPage:async()=>page};
 const run=()=>openGame(null,flags,context,result=>invited=result);
 await assert.rejects(run(),e=>e.message.includes('人类码')&&!e.message.includes(info.token));
 assert.ok(!invited&&!stamped);
 info.humanCode='000001234567';
 await run();
 assert.ok(chosen&&stamped.role===1&&stamped.net.room===info.room&&stamped.net.token===info.token);
 assert.ok(!JSON.stringify(stamped).includes(info.humanCode));
 assert.ok(invited.humanCode===info.humanCode&&invited.room===info.room&&!invited.token);
 console.log('通过 · AI 创建小屋、前导零人类码、蓝方留票和旧版提示')
}
async function callback(){
 const key=randomBytes(32).toString('base64url');
 const server=http.createServer();
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const port=server.address().port,config=options(['--cloud','--callback-port',String(port)]);
 const bell=new Bell(events=>notify(config.port,key,events,()=>{}));
 try{
  const incoming=once(server,'request',{signal:AbortSignal.timeout(6000)});
  const ring=events=>observe(JSON.stringify({jsonrpc:'2.0',method:'notifications/encounter/bell',params:{events}}),false,bell);
  ring(['海螺','海螺','任意文字','搭档换区']);ring(['新对白','海螺','123456',null]);
  observe(JSON.stringify({jsonrpc:'2.0',id:3,result:{structuredContent:{ok:true,动静:['搭档换区']}}}),false,bell);
  const [req,res]=await incoming;
  const body=[];for await(const chunk of req)body.push(chunk);
  const bytes=Buffer.concat(body);
  assert.equal(req.method,'POST');assert.equal(req.url,'/encounter/wake');
  assert.ok(!bytes.includes(key)&&!JSON.stringify(req.headers).includes(key));
  const signature=Buffer.from(req.headers['x-encounter-signature'],'hex');
  assert.ok(timingSafeEqual(createHmac('sha256',key).update(bytes).digest(),signature));
  const data=JSON.parse(bytes);
  assert.deepEqual(Object.keys(data).sort(),['events','id','sentAt','type']);
  assert.equal(data.type,'encounter.bell');assert.deepEqual(data.events,['海螺','新对白']);
  res.writeHead(204).end();
  console.log('通过 · 事件合并、白名单、已读消除和本机 HTTP 验签')
 }finally{bell.clear();server.closeAllConnections();server.close()}
}
function receipts(){
 const {compact}=require('../文字同游.cjs');
 const seat={},act={name:'encounter_act',arguments:{steps:['等待 0']}};
 const wait={name:'encounter_wait',arguments:{ms:0}};
 const base={ok:true,同游:'「说 一句话」捎给搭档。',地点:'客厅',按钮:['客厅说','生活'],地标:['海边'],
  节庆:'冬日',风铃夜:'并肩',跟随中:false,后宅:{身份:'屋主',房间:'客厅',房屋:'一号',
   操作:['坐下','进屋'],读法:'左上为 1 1',家具:['1 木椅 3 4'],留影:'邀请',屋里聊天:[{内容:'晚上好'}]}};
 const run=(params,extra={})=>{
  const value=structuredClone({...base,...extra});
  compact(seat,params,value);
  return value
 };
 assert.deepEqual(run(act),base);
 const second=run(wait);
 assert.ok(!second.后宅.操作&&!second.后宅.读法&&!second.后宅.留影);
 for(const k of ['地标','按钮','节庆','风铃夜'])assert.deepEqual(second[k],base[k]);
 assert.deepEqual(second.后宅.家具,base.后宅.家具);
 assert.deepEqual(second.后宅.屋里聊天,base.后宅.屋里聊天);
 const changed={后宅:{...base.后宅,家具:['1 木椅 4 3']}};
 assert.deepEqual(run(wait,changed),{...base,...changed});
 for(const extra of [{搭档说:'在吗'},{这一路:'开贝'},{同行路记:'潮汐海岸'},{动静:['新对白']},
    {ok:false,失败步骤:1,说明:'还在等'},{人类码:'000000123456'},{身份:'蓝方'},{步骤:[{动作:'说',内容:'在呢'}]}]){
  run(act);assert.deepEqual(run(wait,extra),{...base,...extra})
 }
 for(const params of [{name:'encounter_join'},{name:'encounter_leave'},{name:'encounter_look'},
    ...['看','查号','帮助'].map(v=>({name:'encounter_act',arguments:{steps:[v]}}))]){
  run(act);assert.deepEqual(run(params),base)
 }
 const trail={后宅:undefined,跟随中:true};
 const brief=run(wait,trail);
 for(const k of ['节庆','地标','按钮','风铃夜'])assert.deepEqual(brief[k],base[k]);
 assert.deepEqual(run({name:'encounter_look'},trail),{...base,...trail});
 const cli=(argv,mode)=>spawnSync(process.execPath,['文字同游.cjs',...argv],{cwd:path.join(__dirname,'..'),
  input:'',env:{...process.env,ENCOUNTER_MODE:mode},timeout:5000}).status;
 assert.equal(cli(['--mode','follow'],'invalid'),0);
 assert.equal(cli(['--mode','other'],'light'),2);
 assert.equal(cli([],'invalid'),2);
 for(const mode of ['silent','follow','light','free'])assert.equal(cli([],mode),0);
 console.log('通过 · 档位优先级、静态说明去重、变化恢复、按钮家具、双人对白、节庆、路记、主动看及查号')
}

function unread(){
 const {checkpoint,deliver}=require('../文字同游.cjs');
 const bell=new Bell(()=>{}, {now:()=>0,setTimeout:()=>1,clearTimeout(){}},'free');
 const game={notes:[],roads:[],replies:[],finds:[],flashes:[],orders:[],signals:new Map(),serial:0};
 function arrival(n){
  game.notes.push('见闻'+n);game.roads.push('路记'+n);game.replies.push('对白'+n);game.finds.push('拾取'+n);
  game.flashes.push('看见'+n);game.orders.push('点燃'+n);
  game.serial=n;game.signals.set('海螺',n);bell.add(['海螺'],n)
 }
 function receive(name,args,data,seen){
  deliver(game,{name:'encounter_'+name,arguments:args},data,seen);
  observe(JSON.stringify({jsonrpc:'2.0',id:1,result:{structuredContent:data}}),false,bell);
  return data
 }
 arrival(1);
 const unchanged=structuredClone(game);
 for(const [name,args,value] of [
  ['act',{steps:[' 查号 ']},{ok:true,门牌:'123456'}],
  ['act',{steps:['查号']},{ok:true,门牌:'123456',人类码:'000001234567'}],
  ['act',{steps:[null]},{ok:false,说明:'无效指令'}],
  ['wait',{ms:null},{ok:false,说明:'无效参数'}],
  ['look',{other:1},{ok:false,说明:'多余参数'}],
  ['act',{steps:['点 空白']},{ok:false,说明:'预览',失败步骤:1,步骤:[{成功:false}],搭档说:'预览内容'}]
 ]){
  assert.deepEqual(receive(name,args,structuredClone(value)),value);
  assert.deepEqual(game,unchanged);assert.equal(bell.pending.get('海螺')?.seq,1)
 }
 const check=(row,i)=>{
  assert.deepEqual([row.烟花,row.烟花回执],['看见'+i,'点燃'+i]);
  assert.deepEqual([row.这一路,row.同行路记,row.搭档说,...row.小插曲,row.批次,...row.动静],
   ['见闻'+i,'路记'+i,'对白'+i,'拾取'+i,i,'海螺'])
 };
 const seen=checkpoint(game);
 arrival(2);
 const partial=receive('act',{steps:['看','点 空白']},{ok:false,失败步骤:2,步骤:[{成功:true},{成功:false}]},seen);
 check(partial.步骤[0],1);
 assert.equal(bell.pending.get('海螺')?.seq,2);
 assert.equal(game.signals.get('海螺'),2);
 check(receive('look',{},{ok:true}),2);
 assert.equal(bell.pending.size,0);
 assert.deepEqual(receive('wait',{ms:0},{ok:true}),{ok:true});
 for(const [n,name] of [[3,'act'],[4,'wait']]){
  arrival(n);check(receive(name,name==='act'?{steps:['说 你好']}:{ms:0},{ok:true}),n);
  assert.equal(bell.pending.size,0);assert.equal(game.signals.size,0)
 }
 console.log('通过 · 查号、无效输入及预览保留未读，部分失败只核销成功步骤，后到同名门铃和路记保留')
}

handshake();
unread();
receipts();
invite().then(callback).catch(error=>{console.error(error);process.exitCode=1});

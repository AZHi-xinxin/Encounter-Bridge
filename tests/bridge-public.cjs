'use strict';
// 只用 Node 标准库和本机临时端口，游戏和助手都不用启动。
const assert=require('node:assert/strict');
const {randomBytes,createHmac,timingSafeEqual}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {once}=require('node:events');
const http=require('node:http'),path=require('node:path');
const {options,Bell,observe,notify}=require('../wake-bridge.cjs');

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
 assert.deepEqual(list.result.tools.map(t=>t.name).sort(),['encounter_act','encounter_join','encounter_leave','encounter_look']);
 assert.equal(options(['--cloud']).port,0);
 assert.deepEqual(options(['--port','18841','--room','123456']).child,
  ['companion.cjs','--bell','--url','http://127.0.0.1:18841/','--room','123456']);
 for(const port of ['0','65536','localhost:80','80/path'])assert.throws(()=>options(['--callback-port',port]));
 console.log('通过 · MCP 初始化、四个工具和端口设置')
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
handshake();
callback().catch(error=>{console.error(error);process.exitCode=1});

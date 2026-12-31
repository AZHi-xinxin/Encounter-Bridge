'use strict';
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {suggest}=require('../文字同游.cjs');
const {version}=require('../package.json');
const {parse}=require('../web/companion-controls.js');
const run=(mode,protocolVersion='2025-06-18')=>{
 const request=(id,method,params={})=>JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n';
 const input=request(1,'initialize',{protocolVersion,capabilities:{},clientInfo:{name:'contract',version:'1'}})
   +request(undefined,'notifications/initialized')+request(2,'tools/list');
 const child=spawnSync(process.execPath,[require.resolve('../文字同游.cjs'),'--mode',mode],{
  env:{...process.env,ENCOUNTER_MODE:'overridden'},input,encoding:'utf8',timeout:8000});
 assert.equal(child.status,0,child.stderr);
 const [init,listing]=child.stdout.trim().split('\n').map(line=>JSON.parse(line).result);
 assert.equal(init.serverInfo.version,version);
 assert.equal(init.protocolVersion,protocolVersion);
 return listing.tools
};
function verify(remote){
 const local=run('free');
 assert.equal(local.length,5);
 for(const t of local){
  const schema=t.inputSchema;
  assert.equal(schema.type,'object');
  assert.equal(schema.additionalProperties,false);
  for(const prop of schema.required||[])assert.ok(Object.hasOwn(schema.properties,prop));
  const match=remote.find(x=>x.name===t.name);
  assert.ok(match,t.name);
  if(t.name==='encounter_join'){
   assert.deepEqual(Object.keys(match.inputSchema.properties).sort(),['create','keep','room']);
   assert.equal(schema.properties.solo.type,'boolean');
   for(const k of ['create','keep','room'])assert.equal(match.inputSchema.properties[k].type,schema.properties[k].type);
   assert.equal(match.inputSchema.properties.room.pattern,schema.properties.room.pattern)
  }else{
   assert.deepEqual(match.inputSchema,schema);
   assert.equal(match.description,t.description)
  }
 }
}
module.exports={verify};
if(require.main===module){
 const examples=['挣脱','奇遇衣饰','开屏','收屏','找烟花摊','买烟花 心心相映','放烟花','跟随','取消跟随','独行','停下','室内走到 3 4','买家具 木椅','摆放 木椅 3 4','挪动 2 4 3','旋转 2','收起 2','换墙纸 绿茶','换地板 松木','回前厅'];
 for(const [i,mode] of ['silent','follow','light','free'].entries()){
  const tools=run(mode,['2024-11-05','2025-03-26','2025-06-18','2025-11-25'][i]);
  const act=tools.find(x=>x.name==='encounter_act');
  assert.deepEqual(act.inputSchema.required,['steps']);
  for(const s of examples){
   assert.ok(act.description.includes(s),s);
   assert.equal(parse(s).cmd,s.split(' ')[0])
  }
  const current={};
  function step(n,command='生活',ok=true){
   const out=ok?{ok,步骤:Array.from({length:n},()=>({成功:true}))}:{ok,说明:'请靠近'};
   suggest(current,mode,{name:'encounter_act',arguments:{steps:Array(n).fill(command)}},out);
   return out.同行提示
  }
  assert.equal(step(5),undefined);
  assert.equal(Boolean(step(1)),mode==='light');
  assert.equal(step(8),undefined);
  for(const cmd of ['互动 床','互动 床','进屋','互动 床','互动 床'])assert.equal(step(1,cmd,false),undefined);
  assert.ok(step(1,'互动 床',false));
  assert.equal(step(1,'互动 床',false),undefined);
  assert.equal(step(1,'查号'),undefined)
 }
 console.log('通过 · 4 版握手、5 工具、室内指令、4 档提示和同类失败计数')
}

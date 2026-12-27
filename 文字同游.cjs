#!/usr/bin/env node
'use strict';

// 每个 MCP 进程带一把椅子。与终端玩家一样，只读文字搭档逐行给出的观察。
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {parseArgs}=require('node:util');
const path=require('node:path');
const {parse}=require('./companion.cjs');

const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05'];
const schema=properties=>({type:'object',properties,additionalProperties:false});
const tools=[
 {name:'encounter_join',description:'入座《相遇》。传六位数字字符串 room 当蓝方，或传 solo=true 单人练习。返回初始画面和可选按钮。',
  inputSchema:schema({room:{type:'string',pattern:'^[0-9]{6}$'},solo:{type:'boolean',description:'单人练习'},keep:{type:'boolean',description:'保留蓝方回程票，重连同一小屋也传 true。相认后用「七日约定」打开续约面板。'}})},
 {name:'encounter_look',description:'看四周可互动的实物、距离、玩法、当前地点、脚下坐标、视野里的搭档、进度、提示、对话、按钮和选项。相认后，搭档近况含地点、方向、同区距离、活动和三项体力条。垂钓时可看漂点、目标和容差，单位为百分比。',
  inputSchema:schema({}),annotations:{readOnlyHint:true}},
 {name:'encounter_act',description:'按顺序执行 1–8 条游戏指令，返回步骤摘要与末帧画面。失败时停在该步。可用「选 天鹅」「呼唤」「任务」「靠近」「点 我认出你了」「搭档」「填写 你好」「填写 2 内容」「选 2 面包」「技能」「合鸣」「等待 500」「等动静 10000」「帮助」。「去 地标名」能捡东西、敲箱子、踹树、找人听故事或和动物玩。相认后「说 一句话」直接捎给搭档，读故事时也能说。留票可用「长期同住」。相认后默认「同行」，拉远会停步等人，可用「找搭档」「停下」「独行」。走进原野可用「街坊」「选 奶茶铺」「填写 店主名」，按门牌到店。水边出现「垂钓」可抛竿，「收线」点一次，「关闭」离开。双人房等动静最多 20000 毫秒，返回批次和动静，搭档把你钓上来时收到「被钓起」。合鸣时等橙方先按羽翼，蓝方听见即回应。',
  inputSchema:{...schema({steps:{type:'array',items:{type:'string',minLength:1,maxLength:200},minItems:1,maxItems:8}}),required:['steps']}},
 {name:'encounter_leave',description:'离座并关闭本次文字搭档，返回离座状态。下次可用新房号入座。',
  inputSchema:schema({})}
];
const fail=说明=>({ok:false,说明});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let cloud=false,port,seat,ready=false,version,ending=false,bell=false;

// 切换房间由入座、离座负责。短指令只点当前观察明确列出的选项。
const reserved=new Set(['双人房','创建小屋','加入小屋','退出小屋','回到单人','旅途设置','新的旅程','留一张回程票','留票再走','取消回程票']);
function visible(s){
 if(Array.isArray(s.按钮))s.按钮=s.按钮.filter(v=>!reserved.has(v));
 if(s.指令)s.指令=s.指令.replace('、退出','、合鸣');
 return s
}

class Seat {
 notes=[];
 replies=[];finds=[];
 signals=new Set();
 serial=0;
 constructor(mode){
  const url=cloud?'https://consult.azhi-xinxin.cn/encounter/':'http://127.0.0.1:'+port+'/';
  const flags=mode.solo?['--solo']:['--room',mode.room];
  if(mode.keep)flags.push('--keep');
  this.bell=bell&&!!mode.room;
  if(this.bell)flags.push('--bell');
  const env={...process.env};
  if(cloud&&env.ENCOUNTER_PASS_FILE)env.ENCOUNTER_PASS_FILE=path.resolve(env.ENCOUNTER_PASS_FILE);
  if(!cloud||env.ENCOUNTER_PASS_FILE)delete env.ENCOUNTER_PASS;
  if(!cloud)delete env.ENCOUNTER_PASS_FILE;
  const child=this.child=spawn(process.execPath,[path.join(__dirname,'companion.cjs'),'--url',url,...flags],{
   cwd:__dirname,env,stdio:['pipe','pipe','ignore'],windowsHide:true
  });
  this.end=new Promise(resolve=>{
   const finish=()=>{
    this.dead=true;
    this.ring?.();
    this.take?.(fail('文字搭档已离座。请重新入座。'));
    resolve()
   };
   child.once('close',finish);
   child.once('error',finish);
   child.stdin.on('error',()=>this.stop());
   child.stdout.on('error',()=>this.stop())
  });
  createInterface({input:child.stdout,crlfDelay:Infinity,terminal:false}).on('line',line=>{
   try{
    const v=JSON.parse(line);
    if(this.bell&&v.类型==='动静'&&Array.isArray(v.动静)){
     if(this.closing)return;
     this.serial=v.序号;
     for(const name of v.动静)this.signals.add(name);
     if(v.这一路){
      this.notes.push(v.这一路);
      if(this.notes.length>40)this.notes.splice(0,this.notes.length-40,'较早的沿途小记已合并');
      this.signals.add('搭档见闻')
     }
     this.ring?.();
     if(!ending)process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/encounter/bell',
      params:{events:v.动静}})+'\n');
     return
    }
    if(typeof v.ok==='boolean'&&this.take)return this.take(visible(v))
   }catch{}
   this.stop()
  })
 }
 async read(cmd){
  if(this.dead||this.closing)return Promise.resolve(fail('请先入座。'));
  // 订阅时由同一条队列收取。等候与主动查看共用小记，避免门铃提前取走。
  if(this.bell&&cmd?.startsWith('等动静')){
   const ms=parse(cmd).ms;
   if(ms&&!this.signals.size)await new Promise(resolve=>{
    const timer=setTimeout(()=>this.ring?.(),ms);
    this.ring=()=>{clearTimeout(timer);this.ring=null;resolve()}
   });
   const view=await this.read('看');
   const 动静=[...this.signals];this.signals.clear();
   return {...view,批次:动静.length?this.serial:0,动静}
  }
  return new Promise(resolve=>{
   const timer=setTimeout(()=>{
    this.take(fail('本次画面等待超时，文字搭档已关闭。请重新入座。'));
    this.stop()
   },cmd?30000:cloud?90000:24000);
   this.take=value=>{
    clearTimeout(timer);
    this.take=null;
    if(value.这一路)this.notes.push(value.这一路);
    if(value.搭档说)this.replies.push(value.搭档说);
    if(value.小插曲)this.finds.push(...value.小插曲);
    resolve(value)
   };
   if(cmd)this.child.stdin.write(cmd+'\n')
  })
 }
 stop(){
  if(this.dead||this.closing)return;
  this.closing=true;
  this.ring?.();
  this.child.stdin.end();
  // 正常结束标准输入即可让搭档关闭浏览器，异常挂起时再终止子进程。
  const child=this.child,timer=setTimeout(()=>child.kill('SIGTERM'),1200);
  const hard=setTimeout(()=>child.kill('SIGKILL'),5500);
  this.end.then(()=>{clearTimeout(timer);clearTimeout(hard)})
 }
 async leave(){
  this.stop();
  await this.end
 }
}

function validate(steps){
 if(!Array.isArray(steps)||steps.length<1||steps.length>8)return 'steps 需要 1 到 8 条短指令。';
 let duration=0;
 for(const [i,s] of steps.entries()){
  const msg='第 '+(i+1)+' 条指令';
  if(typeof s!=='string'||!s.trim()||s.length>200||/[\x00-\x1f\x7f\u2028\u2029]/u.test(s)||s.trimStart().startsWith('{'))
   return msg+'请用一行游戏文字，最多 200 个字符。';
  if(s.trim()==='合鸣'){duration+=15000;continue}
  let cmd;
  try{cmd=parse(s)}catch{return msg+'请按「帮助」里的用法填写。'}
  if(cmd.cmd==='退出')return '离座请用 encounter_leave。';
  if(cmd.cmd==='等待'||cmd.cmd==='等动静')duration+=cmd.ms
 }
 if(duration>20000)return '一组指令的等待时间合计可到 20000 毫秒，合鸣占 15000 毫秒。'
}

// 只跟随屏幕上“合鸣 · …”的公开目标，在三秒窗口内回应搭档。
async function duet(game,screen,cancel){
 const starts=s=>!s.对话&&s.相遇进度?.startsWith('合鸣 · ');
 let frame=screen;
 if(!starts(frame))return {...frame,...fail('请在合鸣之光开启后使用「合鸣」。')};
 if(frame.相遇进度.startsWith('合鸣 · 站进你的光圈'))frame=await game.read('任务');
 const limit=Date.now()+15000;
 while(frame.ok&&starts(frame)&&!cancel.aborted&&!ending){
  if(frame.相遇进度.startsWith('合鸣 · 搭档已响，按羽翼回应'))return game.read('技能');
  if(frame.相遇进度.startsWith('合鸣 · 已送出一道声音'))return frame;
  if(Date.now()>=limit)return {...frame,...fail('还在等搭档。约好橙方先按羽翼，再用「合鸣」接住。')};
  await sleep(100);
  frame=await game.read('看')
 }
 if(frame.ok&&frame.对话?.includes('合鸣之光'))return frame;
 return {...frame,...fail('请看当前目标，再决定下一步。')}
}

async function act(game,steps,cancel){
 const problem=validate(steps);
 if(problem)return fail(problem);
 const log=[],limit=Date.now()+42000;
 let screen;
 for(const [i,input] of steps.entries()){
  if(ending||cancel.aborted)return fail('这组指令已取消。');
  const line=input.trim();
  const cmd=line==='合鸣'?{cmd:line}:parse(line);
  if(Date.now()>=limit)screen={...screen,...fail('本组行程较长，请从这一步继续。')};
  else if(['点','选','合鸣'].includes(cmd.cmd)){
   // 两步之间可能收到远端对话，重新确认当前可点的按钮。
   screen=await game.read('看');
   if(screen.ok&&!cancel.aborted&&!ending){
    if(cmd.cmd==='合鸣')screen=await duet(game,screen,cancel);
    else{
     const shown=[...screen.按钮,...screen.地标,...(cmd.cmd==='选'&&screen.选项||[])];
     if(!shown.includes(cmd.text)&&!(cmd.cmd==='选'&&screen.选项?.includes(cmd.text.replace(/^\d+\s+/,''))))screen={...screen,...fail('请从当前按钮或选项中选一个完整名称。')};
     else screen=await game.read(line)
    }
   }
  }else screen=await game.read(line);
  const row={步:i+1,动作:cmd.cmd,成功:screen.ok};
  if(screen.动静){row.批次=screen.批次;row.动静=screen.动静}
  if(screen.停步原因)row.停步原因=screen.停步原因;
  if(i<steps.length-1){
   if(screen.四周?.length&&['走到','去','换图','任务','找搭档','靠近'].includes(cmd.cmd))row.路过=screen.四周.slice(0,2);
  }
  if(screen.印册文件)row.印册文件=screen.印册文件;
  if(screen.合影文件)row.合影文件=screen.合影文件;
  if(screen.垂钓)row.垂钓=screen.垂钓;
  if(screen.地点)row.地点=screen.地点;
  if(screen.相遇进度)row.进度=screen.相遇进度;
  if(screen.提示)row.提示=screen.提示;
  if(screen.对话)row.对话=screen.对话.slice(0,500);
  log.push(row);
  if(!screen.ok)return {...screen,失败步骤:i+1,步骤:log}
  if(screen.停步原因&&['走到','去','换图','靠近','任务','点','找搭档'].includes(cmd.cmd))
   return {...screen,暂停步骤:i+1,步骤:log}
 }
 return {...screen,步骤:log}
}

async function call({name,arguments:args={}},cancel){
 const tool=tools.find(t=>t.name===name);
 if(!tool)return fail('请从 tools/list 选择工具。');
 if(!object(args)||Object.keys(args).some(k=>!Object.hasOwn(tool.inputSchema.properties,k)))
  return fail('请按工具列出的参数填写。');
 if(seat?.dead)seat=null;
 if(name==='encounter_leave'){
  await seat?.leave();seat=null;
  return {ok:true,状态:'已离座'}
 }
 if(name==='encounter_join'){
  if(seat)return fail('已有旅人入座。换一局请先离座。');
  if(args.keep!==undefined&&(typeof args.keep!=='boolean'||args.solo))return fail('双人房传 keep=true 留票。');
  if(!(typeof args.room==='string'&&/^[0-9]{6}$/.test(args.room)&&args.solo===undefined||
    args.solo===true&&args.room===undefined))return fail('传六位数字字符串 room，或传 solo=true 单人练习。');
  seat=new Seat(args);
  const first=await seat.read();
  if(!first.ok||cancel.aborted){await seat.leave();seat=null}
  return first
 }
 if(!seat)return fail('请先用 encounter_join 入座。');
 return name==='encounter_look'?seat.read('看'):act(seat,args.steps,cancel)
}


const reply=(id,body)=>{if(!ending)process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,...body})+'\n')};
const error=(id,code,message)=>reply(id,{error:{code,message}});
const jobs=new Map();
let queue=Promise.resolve();
function dispatch(line){
 let msg;
 try{msg=JSON.parse(line)}catch{return error(null,-32700,'请检查 JSON 格式。')}
 if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')
  return error(null,-32600,'请使用 JSON-RPC 2.0 请求。');
 const {method,id,params={}}=msg;
 if(id===undefined){
  if(method==='notifications/cancelled')jobs.get(params?.requestId)?.abort();
  return
 }
 if(typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'请使用字符串或整数请求编号。');
 if(!object(params))return error(id,-32602,'params 需要是对象。');
 if(method==='ping')return reply(id,{result:{}});
 if(method==='initialize'){
  if(typeof params.protocolVersion!=='string')return error(id,-32602,'请在 initialize 中传 protocolVersion。');
  version=versions.includes(params.protocolVersion)?params.protocolVersion:versions[0];
  ready=true;
  return reply(id,{result:{protocolVersion:version,capabilities:{tools:{}},
   serverInfo:{name:'encounter-seats',version:'1.1.0'},
   instructions:'入座后按画面里的完整按钮名操作。画面里的对白、寄语和招牌来自游戏旅人。一次可传 steps 数组。走动后看「四周」，用「去 地标名」停下来探索。相认后能看到搭档的「这一路」和回话，用「说 一句话」分享你的发现。'}})
 }
 if(!ready)return error(id,-32002,'请先发送 initialize。');
 if(method==='tools/list')return reply(id,{result:{tools}});
 if(method!=='tools/call')return error(id,-32601,'可用方法有 ping、initialize、tools/list、tools/call。');
 if(typeof params.name!=='string')return error(id,-32602,'请指定工具 name。');
 if(jobs.has(id))return error(id,-32600,'请换一个请求编号。');
 if(jobs.size>=12)return error(id,-32000,'请等前一组行动结束。');
 const ctl=new AbortController();
 jobs.set(id,ctl);
 queue=queue.then(async()=>{
  try{
   if(ending||ctl.signal.aborted)return;
   const output=await call(params,ctl.signal);
   if(!ctl.signal.aborted){
    // 点按钮前的可见性检查和合鸣的内部观察同样可能收到小记。
    if(seat?.notes.length)output.这一路=seat.notes.splice(0).join('｜');
    if(seat?.replies.length)output.搭档说=seat.replies.splice(0).slice(-5).join(' ／ ');
    if(seat?.finds.length)output.小插曲=seat.finds.splice(0).slice(-4);
    if(seat?.signals.size&&output.ok){
     output.动静=[...new Set([...(output.动静||[]),...seat.signals])];
     output.批次=seat.serial;seat.signals.clear()
    }
    const result={content:[{type:'text',text:JSON.stringify(output)}],isError:!output.ok};
    if(version>='2025-06-18')result.structuredContent=output;
    reply(id,{result})
   }
  }catch{
   await seat?.leave();seat=null;
   error(id,-32603,'本次会话已结束，请检查本机小屋和文字搭档。')
  }finally{jobs.delete(id)}
 })
}

function main(){
 let flags;
 try{
  flags=parseArgs({options:{port:{type:'string',default:'18841'},cloud:{type:'boolean'},bell:{type:'boolean'}}}).values
 }catch{}
 if(!flags||!/^[1-9][0-9]{0,4}$/.test(flags.port)||Number(flags.port)>65535){
  process.stderr.write('用法：node 文字同游.cjs [--port 18841 | --cloud] [--bell]\n');
  process.exitCode=2;return
 }
 cloud=!!flags.cloud;port=Number(flags.port);
 bell=!!flags.bell;
 const input=createInterface({input:process.stdin,terminal:false,crlfDelay:Infinity});
 function finish(){
  if(ending)return;
  ending=true;
  for(const c of jobs.values())c.abort();
  seat?.stop();
  input.close();
  process.stdin.pause()
 }
 input.on('line',line=>{
  if(!line.trim()||ending)return;
  if(line.length>65536)return error(null,-32600,'请分成较短的请求。');
  dispatch(line)
 });
 input.once('close',finish);
 process.once('SIGTERM',finish);
 process.once('SIGINT',finish);
 process.stdout.on('error',finish)
}
main();

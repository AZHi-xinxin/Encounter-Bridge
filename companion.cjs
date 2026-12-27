#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const { createInterface } = require('node:readline');
const help = 'node companion.cjs (--room 123456 [--bell] [--keep] | --solo) [--cloud | --url http://127.0.0.1:18841/]';
const {commands,Notice,parse,onPage,listenForPartner,pollBell}=require('./web/companion-controls.js');
const cloudURL='https://consult.azhi-xinxin.cn/encounter/';
const validURL=value=>value===cloudURL||/^http:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?\/?$/.test(value)&&URL.canParse(value);

function options(args) {
  let flags;
  try {
    ({values: flags} = parseArgs({args, options:{
      room:{type:'string'}, solo:{type:'boolean'}, help:{type:'boolean'},bell:{type:'boolean'},keep:{type:'boolean'},
      cloud:{type:'boolean'},url:{type:'string'}
    }}));
  } catch { throw new Notice(help); }
  if (flags.help) return flags;
  if (flags.cloud && flags.url && flags.url!==cloudURL) throw new Notice(help);
  flags.url ??= flags.cloud ? cloudURL : 'http://127.0.0.1:18841/';
  if (flags.solo && flags.keep) throw new Notice('用 --room 指定要留票的小屋。');
  if (flags.solo && flags.bell) throw new Notice('用 --room 指定一起玩的双人房。');
  if (flags.solo ? flags.room !== undefined : !/^\d{6}$/.test(flags.room ?? '')) throw new Notice(help);
  if(!validURL(flags.url))throw new Notice('请选择本机小屋或 '+cloudURL);
  return flags;
}

async function settle(page) {
  // 先让寻路和过场跑起来，再等脚步停下。面板打开时玩家可继续输入。
  await page.waitForTimeout(180);
  // 跨区赴约会连续步行数分钟，已经上路就交还控制权。到店会有新的停步事件。
  if(await page.evaluate(()=>{
    const a=window.Roam?.pin();
    return (a?.invited||a?.guest)&&(a.map!==p.map||a.zone!==p.zone)&&!modal.open&&
      (shift||(p.zone?Roam.walking():moving||route.length>0))
  }))return;
  try {
    await page.waitForFunction(() => !!document.querySelector('#panel[open]') ||
      (!document.querySelector('#curtain.on') && !window.encounterInbox?.seeking() &&
        (window.Roam?.active() ? !window.Roam.walking() : !document.querySelector('#you.walking'))),
      null, {timeout:25000});
  } catch (err) {
    if (err.name !== 'TimeoutError') throw err;
    if(await page.evaluate(()=>(window.Roam?.pin()?.invited||window.Roam?.pin()?.guest)&&
      (shift||(p.zone?Roam.walking():moving||route.length>0))))return;
    return '还在赶路，稍后用「看」确认位置。';
  }
  await page.waitForTimeout(170);
}

async function trialPass(){
  const file=process.env.ENCOUNTER_PASS_FILE;
  if(!file)return process.env.ENCOUNTER_PASS;
  let value;
  try{value=(await require('node:fs/promises').readFile(file,'utf8')).trim()}catch{}
  if(!/^\d{10}$/.test(value??''))throw new Notice('请检查 ENCOUNTER_PASS_FILE 指向的文本文件里是否有十位试玩口令。');
  return value;
}

async function openGame(browser, flags, persistent=null) {
  if(!validURL(flags.url))throw new Notice('请选择本机小屋或 '+cloudURL);
  const url = new URL(flags.url),cloud=flags.url===cloudURL;
  const pass=cloud?await trialPass():null;
  const context = persistent || await browser.newContext({viewport:{width:1600,height:900},
    serviceWorkers:'block', locale:'zh-CN', acceptDownloads:false});
  await context.route('**/*', async route => {
    const target = new URL(route.request().url());
    if(target.origin!==url.origin||cloud&&(!target.pathname.startsWith(url.pathname)||/%2f|%5c/i.test(target.pathname)))
      return route.abort();
    if(!cloud)return route.continue();
    // continue 会自行跟随跳转，云端逐个校验目录，让浏览器只拿到站内响应。
    let response;
    try{
      response=await route.fetch({maxRedirects:0,timeout:45000});
      if(response.status()>=300&&response.status()<400&&response.status()!==304)return await route.abort();
      await route.fulfill({response})
    }catch{await route.abort().catch(()=>{})}
    finally{await response?.dispose()}
  });
  await context.routeWebSocket('**/*', peer => peer.close());
  if(pass){
    const response=await context.request.post(new URL('api/pass',url).href,{
      data:{pass},maxRedirects:0,timeout:18000
    }).catch(()=>null);
    if(response?.status()===401)throw new Notice('验收令无效，请核对后再入座。');
    if(!response?.ok())throw new Notice('暂时未能核对验收令，请稍后再试。');
  }
  const page = await context.newPage();
  const response = await page.goto(url.href,{timeout:cloud?60000:12000,waitUntil:'domcontentloaded'});
  if (!response?.ok() || !await page.evaluate(() =>
    typeof moveTo === 'function' && typeof visible === 'function' && typeof joinRoom === 'function' && !!document.querySelector('#you')))
    throw new Notice(cloud&&!pass?'请将 ENCOUNTER_PASS_FILE 指向存有十位试玩口令的文本文件。':'请检查小屋地址和游戏页面。');
  if (!flags.solo) {
    await page.evaluate(listenForPartner);
    const status = await page.evaluate(async ({code,keep}) => {
      if (typeof joinRoom !== 'function') return '游戏尚未开放入房。';
      try {
        if(keep){
          window.returnByTicket=true;
          if(Ticket.resumeBlue(code)){
            if(S.net?.room!==code||S.role!==1)return '原来的座位还在旅行，稍后再来。';
            for(let i=0;i<120&&!lastGood&&!S.net.closed;i++)await new Promise(r=>setTimeout(r,50));
            return S.net.closed?'原来的小屋已经散场。':lastGood?'':'小屋暂时没接通。';
          }
        }
        if(await joinRoom(code)!==true)return '入房未完成。';
        if(keep&&!Ticket.stamp(S,true))return '放不下这张回程票。';
        return '';
      } catch (e) {
        // 小屋仅有这两种可直接展示的入座失败原因。
        if (e.message?.includes('已经到齐')) return '两位旅人已经到齐了。';
        if (e.message?.includes('房间已散场')) return '房间已散场，请核对房号或重新邀请。';
        return '入房失败，请确认房号与小屋状态。';
      }
    },{code:flags.room,keep:!!persistent&&flags.keep});
    if (status) throw new Notice(status);
  }
  await settle(page);
  return page;
}

// 打开面板的首帧透明。在面板真正可读后，采集按钮与正文。
async function observe(page, takeEvents=false) {
  await page.waitForFunction(() => {
    const open=document.querySelector('#panel[open]');
    return !open || open.checkVisibility({opacityProperty:true, visibilityProperty:true});
  },null,{timeout:5500});
  return page.evaluate(onPage,{cmd:'看',takeEvents});
}
async function savePaper(page, label) {
  const portrait=label==='保存街坊合影',card=label==='保存街号小卡',night=label==='保存夜游卡';
  const image=await page.evaluate(label=>{
    if(label==='保存夜游卡')return document.querySelector('#panel.nbPanel[open] #nightPrint')?.src||'';
    if(label==='保存街号小卡')return document.querySelector('#panel.nbPanel[open] #doorPic')?.src||'';
    if(label==='保存街坊合影')return document.querySelector('#panel.streetShot[open] #streetPrint')?.src||'';
    const panel=document.querySelector('#panel.stampBook[open]');
    if(!panel || ![...panel.querySelectorAll('button')].some(b=>!b.disabled&&b.textContent.trim()===label))return '';
    const row=window.Stamps.list().find(r=>r.selected);
    if(!row)return '';
    return window.Stamps.png(label==='保存本页'?'page':row.id,row.id);
  }, label);
  if(!image)throw new Notice(night?'先集齐一段故事，打开夜游卡。':card?'先在店门前点街号小卡。':portrait?'请在灯下合影按快门，等照片洗好。':'在旅人印册里选好一页，单枚印章解锁后可保存。');
  if(typeof image!=='string'||!image.startsWith('data:image/png;base64,')||image.length>16000000)
    throw new Notice('图像没有印好，请重试。');
  const png=Buffer.from(image.slice(22),'base64');
  if(png.length<32||png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||
      png.readUInt32BE(16)!==(card||night?1200:portrait?1600:1800)||
      !(card||night?[1500]:portrait?[1110,1354,1706,2058]:[2400]).includes(png.readUInt32BE(20)))throw new Notice('图像尺寸不符，请重试。');
  const fs=require('node:fs/promises'),path=require('node:path');
  const dir=path.join(require('node:os').homedir(),'图片','相遇印册');
  await fs.mkdir(dir,{recursive:true,mode:0o700});
  const out=path.join(dir,'相遇-'+(night?'夜游卡':card?'街号小卡':portrait?'街坊合影':label==='保存本页'?'印册':'印章')+'-'+Date.now()+'-'+require('node:crypto').randomBytes(4).toString('hex')+'.png');
  await fs.writeFile(out,png,{flag:'wx',mode:0o600});
  return out;
}
async function execute(page, input) {
  let message;
  let saved;
  let instruction;
  try {
    instruction = parse(input);
    if (instruction.cmd === '退出') return {ok:true,状态:'已退出'};
    if (instruction.cmd === '等待') await page.waitForTimeout(instruction.ms);
    else if (instruction.cmd === '等动静') {
      if (instruction.ms>0) {
        try {
          const handle=await page.waitForFunction(()=>window.encounterInbox?.ready()!==false,
            null,{timeout:instruction.ms,polling:80});
          await handle.dispose();
        } catch(err) { if(err.name!=='TimeoutError')throw err; }
      }
    }
    else if (instruction.cmd==='点'&&['保存本页','保存此章','保存街坊合影','保存街号小卡','保存夜游卡'].includes(instruction.text)) {
      saved=await savePaper(page,instruction.text);
    }
    else if (!['看','帮助'].includes(instruction.cmd)) {
      message = await page.evaluate(onPage,instruction);
      if (!message) message = await settle(page);
      if (instruction.cmd === '呼唤' && !message) await page.waitForTimeout(400);
    }
  } catch (err) {
    message = err instanceof Notice ? err.message : '操作未完成，请查看当前画面。';
  }
  const takeEvents=!message && instruction?.cmd==='等动静';
  const output = {ok:!message,...await observe(page,takeEvents)};
  if(saved)output[instruction.text==='保存街号小卡'?'街号文件':instruction.text==='保存街坊合影'?'合影文件':'印册文件']=saved;
  if(takeEvents && !output.动静){output.ok=false;message='请在双人小屋入座后等动静。'}
  if (message) output.说明 = message;
  if (instruction?.cmd === '帮助') output.指令 = commands;
  return output;
}

// 订阅模式只向本次启动者的 stdout 推送。地点、计数和动作来自游戏，聊天内容留给「搭档」。
function subscribe(page, emit) {
  let busy=false,closed=false,errors=0;
  const timer=setInterval(async()=>{
    if(closed||busy||process.stdout.writableNeedDrain)return;
    busy=true;
    try {
      const event=await page.evaluate(pollBell);
      errors=0;
      if(event&&!closed)emit(event);
    } catch {
      if(++errors>=3&&!closed){stop();emit({类型:'门铃中断',说明:'请重新入座。'})}
    } finally {busy=false}
  },250);
  function stop(){closed=true;clearInterval(timer)}
  page.once('close',stop);
  return stop
}

function send(value) {
  const line = JSON.stringify(value, (_,s) => typeof s === 'string'
    ? s.replace(/[A-Za-z0-9_-]{40,}/g,'…') : s);
  process.stdout.write(line + '\n');
}

async function main() {
  const flags = options(process.argv.slice(2));
  if (flags.help) return send({用法:help,指令:commands});
  let chromium;
  try {
    ({chromium} = require('playwright'));
  }
  catch { throw new Notice('请按《文字搭档.md》安装 Playwright 和 Chromium。'); }
  const {ENCOUNTER_PASS:unused,ENCOUNTER_PASS_FILE:unusedPath,...env}=process.env;
  const launch={headless:true,env,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync',
    '--no-proxy-server','--mute-audio',
    ...(flags.url===cloudURL?[]:['--host-resolver-rules=MAP localhost 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
  ]};
  let browser;
  if(flags.keep){
    const path=require('node:path'),fs=require('node:fs');
    const base=process.env.XDG_STATE_HOME||path.join(require('node:os').homedir(),'.local','state');
    const url=new URL(flags.url);
    const dir=path.join(base,'axu-encounter-buddy',url.hostname+'-'+(url.port||(flags.url===cloudURL?443:80)),flags.room);
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    browser=await chromium.launchPersistentContext(dir,{...launch,viewport:{width:1600,height:900},
      serviceWorkers:'block', locale:'zh-CN',acceptDownloads:false});
  }else browser=await chromium.launch(launch);
  let input,unsubscribe;
  const finish = () => { input?.close(); void browser.close(); };
  process.once('SIGTERM',finish);
  process.once('SIGINT',finish);
  try {
    const page = await openGame(browser,flags,flags.keep?browser:null);
    send({ok:true,身份:flags.solo?'单人试玩':'蓝方',...await observe(page)});
    if(flags.bell)unsubscribe=subscribe(page,send);
    input = createInterface({input:process.stdin,crlfDelay:Infinity,terminal:false});
    for await (const line of input) {
      if (!line.trim()) continue;
      const result = await execute(page,line);
      if(result.状态==='已退出')unsubscribe?.();
      send(result);
      if (result.状态 === '已退出') break;
    }
  } finally {
    unsubscribe?.();input?.close();
    if(flags.keep)for(const p of browser.pages())await p.evaluate(()=>window.dispatchEvent(new Event('pagehide'))).catch(()=>{});
    await browser.close();
  }
}

if (require.main === module) {
  main().catch(err => {
    send({ok:false,说明:err instanceof Notice ? err.message : '请检查本机小屋服务和 Chromium 浏览器是否可用。'});
    process.exitCode = 1;
  });
}
module.exports = {options,parse,openGame,execute,observe,subscribe};

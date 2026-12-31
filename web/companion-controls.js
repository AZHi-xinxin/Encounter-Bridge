'use strict';
// 浏览器座位与命令行使用相同的可见界面。经 Playwright 注入的三个函数不依赖外层闭包。
(()=>{
const commands = '看、往左地图、往右地图、走到 540 430、停下、找搭档、跟随、取消跟随、同行、独行、说 一句话、七日约定、长期同住、去 地标名、去 物短号、招呼 客1、搭话 客1 你好、递物 客1 面包、结友 客1、布阵 V局号.版本 键串（妖怪山谷）、去 星河礼堂、去 金绣喜堂、问司仪 怎么发请柬、靠近、凑近、找烟花摊、买烟花 心心相映、放烟花、查看、呼唤、技能、挣脱、奇遇衣饰、开屏、收屏、垂钓、收线、地图、背包、吃 榛子、喝 热汤、手记、状态、任务、搭档、街坊、点 文字、填写 内容、填写 2 内容、选 天鹅、选 2 内容、关闭、等待 500、等动静 10000、好友、敲门、进屋、回前厅、出门、室内走到 3 4、去 主卧、互动 床、生活、保险柜、存证 结婚证、取证 房产证、小憩、睡觉、起身、坐下、烤火、煮汤、喝汤、枕边话、留话 早上好、客厅说 你来了、家具店、买家具 木椅、布置、摆放 木椅 3 4、挪动 2 4 3、旋转 2、收起 2、墙纸、地板、换墙纸 绿茶、换地板 松木、扩建、确认扩建、婚礼、求婚布景、兑换布景 1 名字甲 名字乙、选择布景 1、查看布景、求婚信物 小星星、求婚 中式/西式 想说的话、回看求婚信、接受求婚、婉拒求婚、撤回求婚、取消婚礼、婚礼筹备、预约 现在、礼程 1、换装 星纱礼裙、布置礼堂 花艺 1、邀请 姓名、查看请柬、赴宴 1、写誓词 内容、入场、入座 1、送祝福 内容、走到台前、跟礼、停止跟礼、鸣钟、交换戒指、点龙凤烛、一拜天地、二拜高堂、夫妻对拜、共饮合卺酒、宣读誓词、我愿意、放烟花、结婚证、婚礼合影、离开礼堂、退出';
class Notice extends Error {}

function parse(input) {
  let raw = input.trim();
  if (raw.startsWith('{')) {
    let data;
    try { data = JSON.parse(raw); } catch { throw new Notice('请检查 JSON 格式。'); }
    raw = data.cmd ?? data.指令;
    if (typeof raw !== 'string') throw new Notice('用 cmd 指定指令。');
    if (raw === '走到'||raw==='室内走到') raw += ' ' + data.x + ' ' + data.y;
    else if(['摆放','挪动'].includes(raw))raw+=' '+(data.item??data.text??data.name)+' '+data.x+' '+data.y;
    else if(['存证','取证','问司仪','互动','留话','客厅说','买家具','旋转','收起','换墙纸','换地板','煮汤','求婚','预约','礼程','换装','布置礼堂','邀请','赴宴','写誓词','入座','送祝福','兑换布景','选择布景','求婚信物'].includes(raw))
      raw+=' '+(data.text??data.name??data.item??'');
    else if (raw==='买烟花'||raw==='放烟花'){
      const name=data.name??data.item??data.text??(raw==='买烟花'?'窜天猴':'');
      if(typeof name!=='string'||data.qty!=null&&(raw!=='买烟花'||!name.trim()||!Number.isInteger(data.qty)||data.qty<1||data.qty>99))
        throw new Notice('用 name 选烟花，购买数量 qty 为 1 到 99 的整数。');
      raw+=' '+name+(raw==='买烟花'&&data.qty!=null?' '+data.qty:'');
      raw=raw.trim()
    }
    else if (raw === '等待' || raw === '等动静') raw += ' ' + (data.ms ?? data.毫秒);
    else if (['点','选','去','填写','说','吃','喝','招呼','搭话','递物','结友','布阵'].includes(raw)) {
      const value = data.text ?? data.name ?? data.内容 ?? data.item;
      if (typeof value !== 'string') throw new Notice('用 text 填写内容。');
      raw += ' ' + value;
    }
  }
  const [verb] = raw.split(/\s+/,1);
  const arg = raw.slice(verb.length).trim();
  if(raw==='前往任务'||raw==='前往任务地点')return {cmd:'任务'};
  if(raw==='恢复跟随')return {cmd:'跟随'};
  if(raw==='查看任务'||raw==='查看 任务')return {cmd:'查看任务'};
  if(raw==='查看 搭档')return {cmd:'搭档'};
  if(['找烟花摊','找烟花小贩','去 烟花摊','去 烟花小贩'].includes(raw))return {cmd:'找烟花摊'};
  if(verb==='买烟花'||verb==='放烟花')return arg?{cmd:verb,text:arg}:{cmd:verb};
  if(raw==='查看 店铺')return {cmd:'查看店铺'};
  if(['挣脱','奇遇衣饰','开屏','收屏'].includes(raw))return {cmd:raw};
  if(['室内走到','摆放','挪动'].includes(verb)){
    const list=arg.split(/[\s,，]+/),text=verb==='室内走到'?'':list.shift();
    if(list.length!==2||list.some(n=>!/^\d{1,2}$/.test(n)||+n<1))throw new Notice('请按「室内走到 3 4」「摆放 木椅 3 4」「挪动 2 4 3」填写。');
    return {cmd:verb,text,x:+list[0],y:+list[1]}
  }
  if(!arg&&['婚礼','星河婚礼','求婚布景','查看布景','回看求婚信','接受求婚','婉拒求婚','撤回求婚','取消婚礼','婚礼筹备','查看请柬','入场','走到台前','跟礼','停止跟礼','点龙凤烛','一拜天地','二拜高堂','夫妻对拜','共饮合卺酒','鸣钟','交换戒指','宣读誓词','我愿意','结婚证','婚礼合影','离开礼堂'].includes(verb))return {cmd:verb};
  if(['存证','取证','问司仪','互动','留话','客厅说','买家具','旋转','收起','换墙纸','换地板','煮汤','求婚','预约','礼程','换装','布置礼堂','邀请','赴宴','写誓词','入座','送祝福','兑换布景','选择布景','求婚信物'].includes(verb)&&arg)return {cmd:verb,text:arg};
  if(!arg&&['保险柜','储物箱','衣柜','进屋','回前厅','出门','小憩','睡觉','起身','坐下','烤火','煮汤','喝汤','生活','枕边话','家具店','家具铺','布置','墙纸','地板','扩建','确认扩建','好友','敲门'].includes(verb))return {cmd:verb};
  if (verb === '走到') {
    const coords = arg.split(/[\s,，]+/);
    const [x,y] = coords.map(Number);
    if (coords.length !== 2 || !coords.every(n => /^\d+(\.\d+)?$/.test(n)) || x>9000 || y>5600)
      throw new Notice('走到需要画面内的横纵坐标，例如「走到 540 430」。');
    return {cmd:verb,x,y};
  }
  if (verb === '等待' && /^\d+$/.test(arg) && Number(arg)<=120000) return {cmd:verb,ms:Number(arg)};
  if (verb === '等动静' && /^\d+$/.test(arg) && Number(arg)<=20000) return {cmd:verb,ms:Number(arg)};
  if (['点','选','去','填写','说','吃','喝','招呼','搭话','递物','结友','布阵'].includes(verb) && arg) return {cmd:verb,text:arg};
  if (['七日约定','长期同住'].includes(verb)&&!arg) return {cmd:verb};
  if (!arg && ['左','右','往左','往右','往左地图','往右地图'].includes(verb))
    return {cmd:'换图',dir:verb.includes('左')?-1:1};
  if (!arg && ['看','查看','停下','找搭档','跟随','取消跟随','同行','独行','靠近','凑近','呼唤','技能','垂钓','收线','地图','背包','手记','状态','任务','搭档','街坊','关闭','退出','帮助'].includes(verb))
    return {cmd:verb};
  if(verb==='进'&&arg)return {cmd:'去',text:arg};
  if(!input.trimStart().startsWith('{')&&raw.length<=200&&!/[\x00-\x1f\x7f\u2028\u2029]/u.test(raw)&&verb&&
     !['等待','等动静','收线','合鸣','退出','查号','布阵','去','进','点','选','说','填写'].includes(verb))
    return {cmd:'按钮原文',text:raw};
  throw new Notice('可用指令有' + commands + '。');
}

// 读界面，用游戏提供的动作移动，用当前面板上的控件选择、输入。
function onPage({cmd, text, x, y, dir, takeEvents, peek, readTrail=true, allowed,identify,live}) {
  // 离座、查号和未进入画面的回执也只读本席脚边的动静，不领取消息。
  const trail=()=>window.WildLoot?.following?.()>0?{身后:'【那只蟑螂怪一直跟在你身后……🪳】'}:{};
  if(cmd==='身后')return trail();
  const $ = sel => document.querySelector(sel);
  // 对话框淡入的第一帧已可点击，隐藏或禁用的控件仍按实际状态过滤。
  const opening=document.querySelector('#panel[open]')?.getAnimations?.().some(a=>['appear','mapInk'].includes(a.animationName));
  const shown = n => n && (n.checkVisibility ? n.checkVisibility({opacityProperty:!(opening&&n.closest('#panel[open]')), visibilityProperty:true}) :
    n.getClientRects().length>0 && getComputedStyle(n).visibility==='visible');
  const find = (sel, root = document) => Array.from(root.querySelectorAll(sel)).filter(shown);
  const words = n => shown(n) ? (n.innerText || '').trim().replace(/\s*\n\s*/g,'\n') : '';
  // 工具每条指令只占一行。整张卡片的地点和目标都保留，面板正文仍按原文分行。
  const line = v => v.replace(/[\s\x00-\x1f\x7f]+/gu,' ').trim();
  const label = n => shown(n) ? line(n.getAttribute('title') || n.getAttribute('aria-label') || words(n)) : '';
  const panel = $('#panel[open]');
  const controls = find('button,[role="button"]',panel || document)
    .filter(n=>!n.matches(':disabled')&&!n.closest('[inert],[aria-disabled="true"]'));
  const pins = find('#marks button:not(:disabled)');
  // 可见的暂时禁用项保留编号。例如选中寄件物品前后，河币始终是第 4 格。
  const fields = find('input:not([type]),input[type="text"],input[type="search"],input[type="number"],textarea',panel || document)
    .filter(n=>!n.readOnly);
  const dropdowns = find('select',panel || document);
  const enabled=n=>!n.matches(':disabled');
  const options=n=>n&&enabled(n)?Array.from(n.options).filter(o=>enabled(o)&&!o.hidden):[];
  const fieldLabel=n=>n.getAttribute('aria-label')||Array.from(n.labels?.[0]?.childNodes||[])
    .filter(a=>a.nodeType===3).map(a=>a.textContent.trim()).join('')||n.placeholder||'文本';
  const indexed=()=>text.match(/^(\d+)\s+(.+)$/u);
  const taskCards = value => controls.filter(n=>n.matches('button[data-errand]')&&
    [words(n).split('\n')[0],words(n.querySelector('b'))].some(v=>v&&line(v)===value));
  if(cmd==='匹配任务卡'){
    const matches=taskCards(line(text));
    return matches.length===1?label(matches[0]):''
  }
  const choice = list => {
    const names=list.filter(n=>label(n)===line(text));
    if(names.length)return names.length===1?names[0]:null;
    if(panel?.classList.contains('afterword'))return null;
    if(list===controls){
      const cards=taskCards(line(text));
      if(cards.length)return cards.length===1?cards[0]:null
    }
    const normalized = v => v.replace(/\s+/g,'');
    const matches = (n,exact) => [label(n),words(n),n.getAttribute('aria-label') || ''].some(v => exact ?
      normalized(v) === normalized(text) : normalized(v).includes(normalized(text)));
    const exact = list.filter(n => matches(n,true));
    const candidates = exact.length ? exact : list.filter(n => matches(n,false));
    return candidates.length === 1 ? candidates[0] : null;
  };
  const use = n => {
    if (!n || !shown(n) || n.disabled) return '请从本次观察的按钮或地标中选一个完整名称。';
    const talking=panel?.classList.contains('critter-panel')&&label(n)==='交谈';
    if (typeof n.click === 'function') n.click();
    else n.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));
    const receipt=window.HearthMenu?.receipt?.(n);
    if(receipt)return receipt;
    if(panel?.classList.contains('afterword')&&window.Vows?.pendingWord)return Vows.pendingWord;
    // 交谈收下的礼物当场生效，等本次结算后再读这一帧。
    if(talking&&window.WildLoot?.busy())return (async()=>{
      const end=performance.now()+5400;
      while(window.WildLoot?.busy()&&performance.now()<end)await new Promise(resolve=>setTimeout(resolve,65))
    })()
  };
  const pal = $('#pal');
  const inSight = shown(pal) && visible();

  const inside=!!window.Hearth?.shown;
  const wedding=!!window.Vows?.shown;
  const encounter=()=>!panel&&!inside&&!wedding&&!S.trial&&!shift&&!window.Bay?.shown&&window.Critters?.nearby?.();
  const roam = !inside&&!wedding&&window.Roam?.active() ? window.Roam : null;
  // 画布上的木棍、箱罐没有 DOM 按钮，取身边亮处最近的同名实物，沿用原野的走近和拾取判定。
  function withinReach(){
    const field=roam?.current();
    if(!field||panel||!window.Hammer)return [];
    const near=new Map();
    for(const item of Hammer.list(field)){
      const dx=item.x-p.fx,dy=item.y-p.fy,d=Math.hypot(dx,dy);
      if(d>355||d>=(near.get(item.name)?.d??Infinity)||!Fireflies.lit(item.x,item.y,field))continue;
      const direction=['右','右下','下','左下','左','左上','上','右上'][(Math.round(Math.atan2(dy,dx)*4/Math.PI)+8)%8];
      near.set(item.name,{item,d,where:d<=140?'伸手可及':direction+Math.round(d/10)+'米'})
    }
    return [...near.values()].sort((a,b)=>a.d-b.d);
  }
  const cast = !panel && controls.find(n=>n.id==='cast');
  const reel = panel?.querySelector('#content #reel');
  const buttonName=n=>n===cast ? line(n.ariaLabel||'垂钓') : label(n);
  // 只在当前面板的可用控件中取号。店铺简称只省略街号，交易按钮仍按完整报价点选。
  if(cmd==='按钮号'||cmd==='店名匹配'){
    const candidates=controls.filter(n=>!n.matches('.pin')&&allowed.includes(buttonName(n)));
    if(cmd==='店名匹配')return candidates.filter(n=>n.matches('#nbResults button[data-shop]')&&
      buttonName(n).replace(/\s*·\s*\d+号(?:\s*·\s*打烊)?$/u,'')===text).map(buttonName);
    const target=candidates.find(n=>identify(n,buttonName(n))===text);
    if(!target)return '这枚按钮已换页，用「看」读当前按钮号。';
    window.encounterInbox?.newAction('点');
    return use(target)
  }
  if(cmd==='按钮原文'){
    // 步骤之间会换页。只在执行时按本页公开的完整标题选一次，简称仅省略末尾快捷键。
    const name=line(text);
    const list=controls.filter(n=>!n.matches('.pin'));
    let hits=list.filter(n=>buttonName(n)===name);
    if(!hits.length)hits=list.filter(n=>buttonName(n).replace(/\s+(?:·\s*)?[QE]$/u,'')===name);
    if(hits.length!==1)return '请用当前唯一的完整按钮名，或「点 按钮名」。';
    const target=hits[0];
    if(allowed&&!allowed.includes(buttonName(target)))return '请从当前按钮中选一个完整名称。';
    window.encounterInbox?.newAction('点');
    return use(target)
  }
  if(cmd==='发言间隔')return p.sayAt?Math.min(850,Math.max(0,850-(now()-p.sayAt))):0;
  // 文字客户端也可连到使用旧版海螺的房间，按当前游戏页的收件能力提示。
  const sayLimit=window.ChatThread?.maxChars??90;
  if (cmd === '看') {
    // 脚下坐标由画面反投影，外观取自当帧绘制的角色。
    const playfield = $('#world').getBoundingClientRect();
    const self = $('#you');
    const box = self.getBoundingClientRect();
    function costume(n) {
      const [form,hue] = (n.querySelector('.doll')?.dataset.look || '').split(' / ');
      return window.actorAppearance?.(form,hue) || {外观:form,席位:hue==='blue'?'蓝方':'橙方'};
    }
    const levels = Array.from(document.querySelectorAll('#bars em')).map(n => {
      if (!shown(n.parentElement)) return null;
      return Math.round(100*n.getBoundingClientRect().width/n.parentElement.getBoundingClientRect().width);
    });
    const [food,water,energy] = levels;
    const clear = inSight && !pal.classList.contains('unknown');
    const scene = {
      地点:words($('#place b')), 出口:{左:label($('#left')),右:label($('#right'))},
      地标:panel ? [] : pins.map(label), 饱腹:food, 水分:water, 体力:energy,
      自己:shown(self) ? {...costume(self),坐标:[
        Math.round(1600*(box.left+box.width/2-playfield.left)/playfield.width),
        Math.round(900*(box.bottom-playfield.top)/playfield.height)-6
      ],行走中:!panel && self.classList.contains('walking')} : null,
      对方:inSight ? {...(clear ? costume(pal) : {外观:'朦胧的轮廓'}),在近处:nearby()} : null,
      相遇进度:[words($('#quest')),words($('#other'))].filter(Boolean).join(' · '),
      // 鱼竿的悬浮标题随水域变化，文字选择沿用固定的按钮名。
      按钮:controls.filter(n => !n.matches('.pin')).map(buttonName).filter(Boolean),
      对话:panel ? [words($('#head')),words($('#content'))].filter(Boolean).join('\n') : '',
      提示:[words($('#chapter.on')),words($('#toast.on'))].filter(Boolean).join(' · ')
    };
    // 仅在挑倒影时读出按钮上的形象，离开后每次只带当前看得见的角色。
    if(panel&&window.actorAppearance&&words($('#heading'))==='想被看见的样子'){
      const picks=controls.filter(n=>n.dataset.form&&n.querySelector('.mea-actor'));
      if(picks.length){
        scene.倒影图鉴=Object.fromEntries(picks.map(n=>[n.dataset.form,
          window.actorAppearance(n.dataset.form,n.querySelector('.mea-blue')?'blue':'amber').样子]));
        scene.倒影提示='选的是你在水里看见的模样。走近后，搭档会看见你的真身。';
      }
    }
    if(fields.length)scene.输入框=fields.map((n,i)=>{
      const range=n.type==='number'?' 数字'+[n.min,n.max].join('–'):'';
      const value=n.value?' ＝'+n.value.slice(0,48):'';
      return (i+1)+' '+fieldLabel(n)+range+value+(enabled(n)?'':'（暂不可填）')
    });
    if(dropdowns.length){
      scene.选项=[];
      scene.下拉框=dropdowns.map((n,i)=>{
        const first=scene.选项.length+1;
        scene.选项.push(...options(n).map(o=>o.text.trim()));
        return (i+1)+' '+fieldLabel(n)+' ＝'+(n.selectedOptions[0]?.text||'')+
          (enabled(n)?'（选项 '+first+'–'+scene.选项.length+'）':'（暂不可选）')
      })
    }
    if (roam) {
      const view = roam.observe();
      if (panel) view.地标=[];
      else if (window.Neighborhood) {
        const [x,y]=view.自己.坐标;
        const nearbyShops=Neighborhood.shops().map(a=>[a, Math.round(Math.hypot(a.x-x,a.y-y)/10)])
          .filter(([,r])=>r<70).sort((a,b)=>a[1]-b[1]).slice(0,3);
        if(nearbyShops.length)scene.街坊=nearbyShops.map(([a,r])=>
          (a.mine||a.host?'自家':a.owner+'的')+(a.shopName?a.shopName+'（'+Stalls[a.kind][0]+'）':Stalls[a.kind][0])+r+'米'+(a.opened?'':' · 休息'));
      }
      Object.assign(scene,view);
      const near=withinReach();
      if(near.length){
        scene.手边=near.map(({item,where})=>item.name+' · '+where);
        scene.地标=[...new Set([...scene.地标,...near.map(({item})=>item.name)])];
      }
    }
    if(identify){
      const ids=Object.create(null);
      for(const n of controls){
        if(n.matches('.pin'))continue;
        const name=buttonName(n);
        if(name&&scene.按钮.includes(name))ids[identify(n,name)]=name
      }
      scene.按钮编号=ids
    }
    if(panel){
      const body=$('#content');
      scene.面板状态=panel.matches('[aria-busy=true]')||body?.querySelector('[aria-busy=true]')||
        /^正在(?:翻开|查阅|载入|读取|加载|打开|同步|寻找|提交|查询)/u.test(words(body))?'加载中':'就绪';
      const shop=$('#heading')?.dataset.shop;
      if(shop){
        const a=window.Neighborhood?.shops().find(s=>s.id===shop);
        const has=s=>scene.按钮.includes(s);
        const role=a?.mine?'店主':a?.host?'合伙人':has('进屋 · 后宅')&&S.net?.stay==='agreed'?'同住者':'访客';
        const entry=['进屋 · 后宅','进屋做客','敲门','加店主为好友','等候开门','申请已送达','查看好友申请'].find(has);
        scene.店铺权限={身份:role,经营:has('打理')?'可打理':'店主打理',后宅:entry||'等门口确认',同住:S.net?.stay==='agreed',
          同住邀请:['邀搭档同住','等搭档确认同住','回应同住邀请'].find(has)||(S.net?.stay==='agreed'?'已同住':'和搭档用「长期同住」约定'),
          柜台:scene.按钮.filter(s=>/ · (?:\d+ 枚|自家|免费)$/u.test(s))};
      }
    }
    if (shown(reel)) {
      const pos=Number(reel.dataset.position), radius=Number(reel.dataset.radius);
      scene.垂钓={可收线:controls.includes(reel)};
      if(reel.dataset.until)scene.垂钓.剩余秒=Math.max(0,Math.ceil((Number(reel.dataset.until)-performance.now())/1000));
      if(Number.isFinite(pos)&&Number.isFinite(radius))
        Object.assign(scene.垂钓,{漂点:pos,目标:50,容差:radius});
    }
    // 只补脚下这一小块地的触感。沿途小物的得失取自游戏已显示的提示。
    if(!inside&&!wedding&&!panel&&!S.trial&&!window.Bay?.shown){
      const here=p.zone ? roam?.current()?.wet(p.fx,p.fy) : wet(p.map,p.x,p.y);
      const textures={
        meadow:['草尖蹭着脚背。','走过的草又慢慢直起来。'],
        forest:['松针踩着软软的。','枯叶在脚下咔嚓一响。'],
        marsh:['泥地咕叽一声，拔脚得使点劲。','芦苇擦着袖子，沙沙响。'],
        sea:['鞋里好像进了一粒沙。','一阵咸风扑到脸上。'],
        city:['石板路把脚步声送回来。','鞋跟敲在砖缝上，嗒。'],
        snow:['雪地咯吱一声。','鞋尖扫起一小撮雪粉。'],
        canyon:['风贴着耳朵呼地过去。','鞋底压着细碎的红砂。'],
        desert:['细沙从脚下滑开了。','风在沙面上梳出一排小波纹。']
      };
      if(!shift)window.Alongside?.describe(scene,cast);
      const clock=$('#place small');
      scene.时分=shown(clock)?clock.title||words(clock):'';
      scene.脚下=here?'水纹一圈圈散开，脚边凉丝丝的。':textures[p.map]?.[Math.floor(S.steps/510)%2];
    }
    Object.assign(scene,window.encounterInbox?.report(peek));
    const point=window.Pointing?.summary(),valley=window.Valley?.summary();
    const street=window.Promenade?.brief?.();if(street)scene.街坊=street;
    if(window.Magnet?.pole(p))scene.磁铁={磁极:p.pole===1?'＋ 正极':'− 负极',同行:Magnet.held()?'被吸住了，用「挣脱」分开':Magnet.explain()||'异极经过会捎走停下来的另一枚，同极互相推开'};
    if(point)scene.指物=point;
    if(valley)scene.山谷=valley;
    const history=window.Valley?.history?.(peek||!takeEvents);
    if(history)scene.山谷回执=history;
    if(!S.trial&&!inside&&!wedding)Object.assign(scene,window.Festivals?.state());
    if(window.returnByTicket&&S.net)scene.回程票=S.net.durable||S.net.week||S.net.stay?Ticket.notice():'普通票 · 2 小时';
    if (takeEvents) Object.assign(scene,window.encounterInbox?.take(!readTrail));
    Object.assign(scene,window.Fireworks?.describe?.(peek));
    const extras=!peek&&window.encounterInbox?.finds();
    if(extras?.length)scene.小插曲=extras;
    scene.跟随中=!!window.Footsteps?.following();
    const road=readTrail&&!peek&&window.Footsteps?.take();
    if(road)scene.同行路记=road;
    const summary=readTrail&&!peek&&window.TrailLog?.take();
    if(summary)scene.这一路=summary;
    if(S.mutual&&S.net&&!S.net.closed){
      const messages=window.encounterInbox?.messages?.(peek);
      if(messages?.length){
        scene.搭档消息=messages;
        scene.搭档说=messages.map(m=>m.正文).join(' ／ ')
      }
    }
    if(S.mutual&&connected&&S.net&&!S.net.closed){
      const message=scene.搭档说;
      const hint=message?'搭档刚跟你说话了。':extras?.length?'刚才的小插曲还记着。':
        summary?'搭档这一路也有新鲜事。':panel&&scene.对话?'故事读到一半也能和搭档说话。':
        scene.搭档?.忙碌?'搭档正在'+scene.搭档.活动.replace(/^在/,'')+'。':'';
      scene.同游=hint+'「说 一句话」捎给搭档，最多 '+sayLimit+' 字。原地等用「停下」，去身边用「找搭档」。'+(scene.赶路方式==='跟随搭档'?'用「取消跟随」或指定去处自己走。':scene.赶路方式==='带路'?'搭档在跟着你走。':'一路跟着走用「跟随」。')
    }
    if(window.Vows?.word)scene.悄悄话=Vows.word;
    const hint=encounter();
    if(hint)scene.奇遇=hint;
    if(wedding){
      if(!peek&&!window.EncounterSeatScope)window.encounterInbox?.observed?.();
      return {...Vows.read(scene),...trail()}
    }
    if(window.Vows?.hint?.())scene.婚礼=Vows.hint();
    if(window.Relics?.hint())scene.随身回礼=Relics.hint();
    if(!panel&&!inside&&!S.trial&&!shift&&!window.Bay?.shown&&window.HallMap)
      scene.礼堂导航=HallMap.list.map(a=>a.name);
    const lost=window.PaperDesks?.lost;
    if(lost&&!panel&&!inside&&!S.trial&&!shift&&!window.Bay?.shown&&!scene.地标.includes(lost.name))
      scene.地图导航=[lost.name];
    if(inside){
      if(!peek&&!window.EncounterSeatScope)window.encounterInbox?.observed?.();
      return {...HearthCommands.read(scene),...trail()}
    }
    // 任务栏是目的地。把刚同步的同伴位置放在它前面，旧海螺不作定位。
    const peer=scene.搭档;
    if(peer&&!peer.同区)scene.对方=null;
    const close=peer?.同区&&nearby();
    let here='';
    if(peer?.在线){
      const where=peer.同区&&peer.距离!=null?
        (peer.距离<=100?'就在你身边':peer.方向+'约'+Math.round(peer.距离/10)+'米'):'和你不在同一区域';
      const activity=peer.活动==='停步'?'停下来了':peer.活动==='走动'?'正在走':peer.活动;
      here=(scene.地点?'你在'+scene.地点+'，':'')+'搭档'+(peer.同区||!peer.地点?where:'在'+peer.地点+'，'+where)+'，'+activity+'。';
      if(peer.身后)here+=(o.name||'搭档')+'后面'+peer.身后+'。';
      if(scene.搭档说)here+='搭档刚跟你说了话。';
    }else if(peer)here='搭档的位置正在等待更新。';
    else if(scene.对方)here=scene.对方.在近处?'对方已到身边。':'你看见了对方。';
    // 每次按当下的可选项和双方完成状态重算。海螺响起时的位置、旧任务文字都可能已经过时。
    function nextStep(){
      const has=s=>scene.按钮.includes(s);
      if(scene.垂钓&&window.encounterInbox)return scene.垂钓.可收线?
        '鱼咬钩了，还剩 '+scene.垂钓.剩余秒+' 秒，现在发「收线」。':'用「等动静 10000」等鱼咬钩。';
      if(panel&&$('#heading')?.textContent==='旅行背包'){
        const item=Gear.snackFor(p)||controls.find(n=>n.dataset.meal)?.dataset.meal;
        if(item)return '点食物就能吃一份，也可以直接用「'+Gear.verb(item)+' '+item+'」。';
        if($('#content [data-meal]'))return '能恢复的都满了，食物留在包里。';
        if(has('原野超市'))return '包里缺口粮，可以从「原野超市」买面包或热汤。'
      }
      if(S.net?.stay==='asked'&&S.mutual){
        if(has('确认同住'))return '搭档想和你一起住，可以「点 确认同住」或「点 婉拒」。';
        return '搭档发来同住邀请。'+(panel?'合上面板后，':'')+'用「长期同住」查看。'
      }
      if(has('进屋 · 后宅')||has('进屋做客'))return '「进屋」能走进后宅。';
      if(has('敲门'))return '「敲门」向好友申请家门钥匙。';
      if(peer?.活动==='在后宅'&&peer.同区&&peer.距离<185&&!panel)return '搭档已回家。到门口用「查看 店铺」看进屋方式。';
      if(scene.店铺权限?.后宅==='加店主为好友')return '可先「点 加店主为好友」，同住邀请在「长期同住」里。';
      if(has('同意出资'))return '搭档邀你一起开店，核对金额后可以「点 同意出资」或「点 这次不出」。';
      if(window.JointBuild?.invited())return '搭档有一份合建邀请，合上当前面板就能看见。';
      if(panel){
        if(!p.meet&&has('我认出你了'))return '认出对方了，可以「点 我认出你了」。';
        if(!p.told&&has('告诉对方一种模样'))return '用「点 告诉对方一种模样」说说你眼里的搭档。';
        if(!S.revealed&&!p.bless&&o.bless&&has('交换真相'))return '搭档举着镜子等你，可以「点 交换真相」。';
        if(!S.revealed&&!p.bless&&has('举起镜子'))return '想一起照镜子，可以「点 举起镜子」。';
        if(!p.ready&&has('我准备好了'))return '用「点 我准备好了」参加这次祝福。';
        if(has('领取祝福'))return '可以「点 领取祝福」，一起点亮下一束光。';
        return ''
      }
      if(shift||window.Bay?.shown)return '';
      if(!S.trial&&controls.includes($('#bag'))&&(food<20||water<20||energy<20)){
        const item=Gear.snackFor(p);
        if(item)return '用「'+Gear.verb(item)+' '+item+'」补给，或打开「背包」选食物。'
      }
      if(!connected)return '';
      if(!S.mutual){
        if(!scene.对方)return '';
        return p.meet&&nearby()?'你已经认出了对方，等对方也认出你。':'用「靠近」走到对方面前。'
      }
      if(!peer?.在线)return '';
      if(S.trial)return S.trial.index===1&&!p.marks&&!p.spell?
        '先用「合鸣」站进光圈等候 15 秒。搭档看到就位后按羽翼，你会自动回应。':trialHint();
      if(scene.搭档说)return '用「说 一句话」回应搭档。';
      if(p.told&&o.told&&!S.revealed){
        if(o.bless&&!p.bless)return '搭档已经举起镜子了。'+(close?'':'先用「找搭档」走到身边，再')+'用「搭档」打开「交换真相」，一起举起镜子。';
        if(p.bless&&!o.bless)return '你的镜子已举起，等搭档一起照。'
      }
      if(!p.told&&close)return '用「搭档」打开「告诉对方一种模样」。';
      if(p.told&&!o.told)return '你已经说出了眼里的模样，等搭档回应。';
      if(p.ready)return '你已准备好，等搭档一起点亮祝福。';
      if(o.ready&&p.map==='sea'&&!p.zone)return '搭档在等你，用「任务」去双人秋千领取祝福。';
      if(S.revealed&&p.map==='sea'&&!p.zone&&S.fragments<3&&close)
        return '两面镜子都照好了。想继续时，和搭档一起用「任务」去双人秋千。';
      if(close&&!peer.行走中&&scene.赶路方式==='同行')
        return '搭档就在跟前，可以说句话或一起等一等。';
      return ''
    }
    const step=nextStep();
    if(!peek&&!window.EncounterSeatScope)window.encounterInbox?.observed?.();
    return {...(here?{眼前:here}:{}),...(step?{下一步:step}:{}),...scene,...trail()};
  }
  if(['招呼','搭话','结友','递物'].includes(cmd))return window.Promenade?.run(cmd,text);
  if(cmd==='布阵'){
    if(!window.Valley||S.role!==1||!S.net||S.net.closed)return '等搭档把山谷里的路灯点亮。';
    return window.Valley.arrange(text)
  }
  if(cmd==='说'){
    if(!S.mutual||!connected||!S.net||S.net.closed)return '两人相认并连上小屋后就能说话。';
    if(!text||Array.from(text).length>sayLimit||/[\x00-\x1f\x7f]/.test(text))return '说一句 1 到 '+sayLimit+' 字的短话。';
    if(p.sayAt&&now()-p.sayAt<850)return '上一句刚送出，稍等一下再说。';
    p.say=text;p.sayAt=now();receiveChat(text,true);commit();sync();return
  }
  if(cmd==='挣脱'){
    if(!window.Magnet?.held())return '现在可以自由走动。';
    Magnet.pullAway();return
  }
  if(cmd==='开屏'||cmd==='收屏'){
    if(!window.Treasures?.toggle(cmd==='开屏'))return '穿上大尾巴，在原野用「开屏」或「收屏」。';
    return
  }
  if(cmd==='奇遇衣饰'){
    if(shift||panel||S.trial||inside||wedding||S.net?.closed||window.Bay?.shown)return '回到原野打开「奇遇衣饰」。';
    Treasures.open();return
  }
  if(cmd==='吃'||cmd==='喝'){
    if(shift||S.trial||inside||wedding||window.Bay?.shown||S.net?.closed||
       (panel?!['旅行背包','树下果篮','招牌行囊'].includes($('#heading')?.textContent):!controls.includes($('#bag'))))
      return '回到旅途或打开旅行背包，就可以吃东西了。';
    return Gear.eatMeal(text)
  }
  if(cmd==='凑近'){
    if(panel?.classList.contains('critter-panel'))return '它在等你开口。';
    if(!encounter())return '四周静悄悄的，只有风吹过。';
    if(!window.Critters.meet())return '那道小小的身影走远了。';
    return
  }
  if(!wedding&&['买烟花','放烟花','找烟花摊'].includes(cmd)){
    if(!window.Fireworks?.command)return '请更新游戏页后再找烟花小贩。';
    return Fireworks.command(cmd,text,live)
  }
  if(wedding&&cmd==='放烟花'&&text)return '礼成后用「放烟花」送祝福，随身烟花在街上放。';
  if(wedding||window.Vows?.native?.(cmd))return Vows.run(cmd,text,x,y);
  if(window.HearthCommands?.native(cmd)||inside&&!['点','选','关闭','填写'].includes(cmd))
    return HearthCommands.run(cmd,text,x,y);
  if(cmd==='七日约定'||cmd==='长期同住'){
    if(!window.returnByTicket)return '用 --keep 留票后，可以和搭档约好再来。';
    if(!S.mutual||!S.net||S.net.closed)return '两个人先在小屋里相认。';
    if(panel)return '先关闭手里的面板。';
    if(cmd==='长期同住')Ticket.stay();else Ticket.agreement();return
  }
  // 相认后跨区沿用找搭档的一段路，仍由同行状态决定停步、换图和重寻。
  if(cmd==='靠近'&&S.mutual&&!panel&&!inside&&!wedding&&!shift&&!S.trial&&!window.Bay?.shown){
    const peer=window.Company?.read();
    if(peer?.在线&&!peer.同区&&peer.坐标&&peer.方向){
      if(['在后宅','在礼堂','在室内','在试炼'].includes(peer.活动))return '等搭档回到路上，再用「找搭档」。';
      cmd='找搭档'
    }
  }
  if (['停下','找搭档','跟随','取消跟随','同行','独行'].includes(cmd)) {
    if (window.encounterInbox) return window.encounterInbox.order(cmd);
    if (cmd==='停下'){stop();return}
    return '双人相认后就可以同行。';
  }
  if (['去','走到','换图','靠近','任务','点','技能','查看'].includes(cmd)) window.encounterInbox?.newAction(cmd,x,y);
  // 只点击当前显示的控件，节奏、判定和结果都由游戏面板处理。
  if (cmd === '垂钓' || (!panel && cmd === '点' && text === '垂钓')) {
    if (panel) return '请先选择对话按钮或关闭面板。';
    if ($('#curtain.on')) return '正在换地图，请稍候。';
    return cast ? use(cast) : '请走到水边，看到「垂钓」后再试。';
  }
  if (cmd === '收线')
    return controls.includes(reel) ? use(reel) : '等「收线」按钮亮起再试。';
  if (cmd==='街坊'&&!panel) return use($('#town'));
  if(cmd==='查看任务'&&!panel)return use($('#errands'));
  if(cmd==='查看店铺'&&!panel){
    if(!roam||shift||S.trial||window.Bay?.shown||!window.Neighborhood?.near())return '走到店门口，再用「查看 店铺」。';
    return
  }
  if(cmd==='去'&&/^物[A-Z0-9]{2,5}$/i.test(text)){
    if(!window.Pointing)return '搭档的手已经放下了。';
    return window.Pointing.visit(text)
  }
  if(cmd==='去'&&!panel&&!inside&&!S.trial&&!window.Bay?.shown&&!shift){
    const lost=window.PaperDesks?.lost;
    if(lost&&lost.name===text){window.encounterInbox?.detour();PaperDesks.go(lost.key);return}
    const venue=window.HallMap?.list.find(item=>item.name===text);
    if(venue){window.encounterInbox?.detour();HallMap.guide(venue.style);return}
  }
  if(cmd==='问司仪')return '在世界地图选择「星河礼堂」或「金绣喜堂」，进门就能问司仪。';
  if(!roam&&!panel&&!inside&&!wedding&&!shift&&!S.trial&&!window.Bay?.shown&&cmd==='去'&&text==='喷彩菇'){
    const cap=window.Alongside?.options().find(s=>s.name===text);
    if(cap){window.encounterInbox?.detour();cap.go();return}
  }
  if (roam && !panel && cmd==='去'){
    if(shift||S.trial)return '回到原野后再看看周围。';
    const here=window.Alongside?.options(roam.observe().地标).find(s=>s.name===text);
    if(here?.go){
      window.encounterInbox?.detour();
      if(here.go()===false)return '刚刚这里变了，再看一眼。';
      return
    }
    const match=withinReach().find(({item})=>item.name===text);
    if(match)return roam.visit(match.item);
  }
  if (roam && !panel) return roam.command({cmd,text,x,y,dir});
  if (cmd === '走到' && (x>1600 || y>900))
    return '中心场景的横纵坐标范围为 0–1600、0–900。';
  if (cmd === '关闭') {
    if (!panel) return '当前没有打开的面板。';
    if (shown($('#x'))) return use($('#x'));
    return '请先完成当前选择。';
  }
  if (cmd === '填写') {
    const number=indexed(),available=fields.filter(enabled);
    const numbered=number&&(fields.length>1||number[1]==='1');
    const field=numbered?fields[Number(number[1])-1]:available.length===1?available[0]:available.find(n=>n===document.activeElement);
    if(!field||!enabled(field))return '请按可填的输入框编号操作，如「填写 2 内容」。';
    const value=numbered?number[2]:text;
    if(field.id==='say'&&Array.from(value).length>sayLimit)return '一句话最多 '+sayLimit+' 字。';
    if(field.id==='bellWish'&&Array.from(value).length>24)return '交季短签最多写 24 个字。';
    if(field.maxLength>=0&&value.length>field.maxLength)return '输入框最多容纳 '+field.maxLength+' 个字符。';
    if(field.type==='number'){
      const probe=field.cloneNode(false);probe.value=value;
      if(!probe.value||!probe.validity.valid)return '请核对数字和范围。'
    }
    field.focus();
    field.value=value;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if (cmd === '选' && dropdowns.length) {
    const number=indexed();
    const opts=number?options(dropdowns[Number(number[1])-1]).filter(o=>o.text.trim()===number[2]):
      dropdowns.flatMap(options).filter(o=>o.text.trim()===text);
    if (opts.length !== 1) return '请从选项中选择一个完整名称。';
    const sel = opts[0].closest('select');
    sel.selectedIndex = opts[0].index;
    sel.dispatchEvent(new Event('input',{bubbles:true}));
    sel.dispatchEvent(new Event('change',{bubbles:true}));
    return;
  }
  if (cmd === '点' || cmd === '选') return use(choice(controls));
  if (panel) return '请先选择对话按钮或关闭面板。';
  if ($('#curtain.on')) return '正在换地图，请稍候。';
  switch (cmd) {
    case '去': return use(choice(pins));
    case '走到': moveTo(x,y); break;
    case '换图': gate(dir); break;
    case '靠近': if (!inSight) return '视野里还没有搭档。'; approach(); break;
    case '查看': action(); break;
    case '技能': skill(); break;
    case '地图': mapPage(); break;
    case '呼唤': callOut(); break;
    case '状态': return use($('#status'));
    case '任务': return use($('#quest'));
    case '搭档': return use($('#other'));
    case '背包': return use($('#bag'));
    case '手记': return use($('#diary'));
    default: return '输入「帮助」查看指令。';
  }
}

// 蓝方每次入座独立一批，只有固定事件类型进入缓冲。对白由当前画面和聊天面板提供。
function listenForPartner() {
  const events = new Set(), el = selector=>document.querySelector(selector);
  let serial=0, lastCall=-Infinity, range=0, cue='', walking=false, stoppedAt=0, seated=false;
  const echo=()=>{
    const t=performance.now();
    if(t-lastCall>=3000){events.add('海螺');lastCall=t;noticePartner('搭档吹响了海螺')}
  };
  const replies=[];
  const chat=event=>{
    events.add('新对白');
    if(previous?.活动==='对话')events.delete('搭档忙碌');
    if(S.mutual&&o.say){
      const entry=event.detail||{at:o.sayAt,msg:Array.from(String(o.say)).slice(0,window.ChatThread?.maxChars??90).join('')};
      if(replies.at(-1)?.at!==entry.at)replies.push(entry);
      noticePartner('搭档叫住了你')
    }
  };
  const fished=()=>events.add('被钓起');
  // 一竿只报一次咬钩。已看过提示再等，也应立即交还这一竿的剩余时间。
  let lastBite;
  const biting=()=>Number(el('#panel[open] #reel:enabled')?.dataset.until)>performance.now();
  const finds=[];
  let firstPrize=true,visit,fish={},scores={};
  function stories(){
    const landed=S.angling?.landed||{},fairs=window.Bay?.street.book().fairs||{};
    if(visit===S){
      for(const [i,id] of Fishing.ids.entries()){
        if(!landed[id]||fish[id])continue;
        const name=Fishing.names[i];
        finds.push(id==='bellman'?'这钩有点重，原来是钟叔！':RING.includes(id)?
          '鱼篓里扑通一响，头一回钓到'+name+'。':'鱼钩上晃着'+name+'！图鉴多了一页。')
      }
      for(const season of ['春','夏','秋','冬']){
        if(scores[season]>0&&fairs[season]>scores[season])finds.push(season+'季集市，破了自己的纪录！'+scores[season]+' → '+fairs[season]+' 分。')
      }
    }
    visit=S;fish={...landed};scores={...fairs};
    return finds.splice(0).slice(-4)
  }
  const surprises=new MutationObserver(changes=>{
    for(const change of changes){
      const note=change.addedNodes[0]?.textContent||'';
      const hit=note.match(/^(旧板箱|蓝纹陶罐)碎了！(捡到.{1,12} × 1。|只剩几片碎瓷。|木屑里空空的。)$/u);
      if(!hit)continue;
      const won=hit[2].startsWith('捡到');
      events.add(won?'开出宝贝':'敲了个空');
      const sound=won?(firstPrize?'这一趟头一回开出东西！':'叮！'):'扑簌一声。';
      finds.push(sound+hit[1]+'里'+hit[2].replace('捡到','掉出'));
      if(won)firstPrize=false;
      if(finds.length>4)finds.shift()
    }
  });
  surprises.observe(el('#toast'),{childList:true});
  const point=()=>{if(!S.net?.partnerQuiet)events.add('指物')};
  const valley=event=>{
    if(S.net?.partnerQuiet)return;
    if(event.detail==='山谷'||event.detail==='再商量')events.add(event.detail)
  };
  window.addEventListener('encounter-point',point);
  window.addEventListener('encounter-valley',valley);
  const wedding=()=>events.add('婚礼');
  window.addEventListener('encounter:vow',wedding);
  const invitation=()=>events.add('邀约');
  window.addEventListener('encounter:invitation',invitation);
  window.addEventListener('encounter:echo',echo);
  window.addEventListener('encounter:chat',chat);
  window.addEventListener('encounter:fished',fished);
  function close(){
    clearInterval(timer);surprises.disconnect();
    window.removeEventListener('encounter:echo',echo);
    window.removeEventListener('encounter:chat',chat);
    window.removeEventListener('encounter:fished',fished);
    window.removeEventListener('encounter:invitation',invitation);
    window.removeEventListener('encounter:vow',wedding);
    window.removeEventListener('encounter-point',point);
    window.removeEventListener('encounter-valley',valley);
    window.removeEventListener('pagehide',close);
    events.clear();
    delete window.encounterInbox;
  }
  // 同行只管文字旅人的脚步。看见、靠近仍按游戏的交互距离判定。
  let together=true, previous=null, idleSince=0, onFoot=false, chatting=0, landscape='';
  let waiting='', finding=null,attention='',wasNear=false;
  const quietMotion=new Set(['搭档忙碌','搭档继续','搭档出发','搭档停步','搭档赶路','换了风景']);
  let humanMap='';
  const explicit=new Set(['海螺','新对白','邀约','被钓起','敲门','婚礼','指物','山谷','再商量']);
  // 入屋时以眼前这一帧为起点。只让新来客、同伴的新话和留给彼此的东西响一次。
  let indoors=null,previousDoor=0,previousChat=0,previousGuest='',homeCue='';
  function sampleRoom(seen=false){
    const h=window.Hearth?.state,b=h?.house;
    if(!b){
      if(indoors){events.delete('敲门');indoors=null;homeCue=''}
      return
    }
    const recent=b.messages?.filter(m=>m.person!==b.person).at(-1);
    const guest=b.guest?'':b.people.find(v=>!v.guest)?.person||'';
    const chat=recent?.id||0,door=b.knocks||0;
    const quiet=seen||indoors!==h||S.net?.partnerQuiet||!connected;
    if(quiet||!door)events.delete('敲门');
    else if(door>previousDoor)events.add('敲门');
    if(quiet)homeCue='';
    else if(chat&&chat!==previousChat)homeCue='屋里说话'+chat;
    else if(guest&&guest!==previousGuest)homeCue='搭档进门'+guest;
    else if(h.partnerGift&&h.partnerGift!==h.notedGift)homeCue=h.partnerGift;
    if(homeCue.startsWith('搭档进门')&&!guest||homeCue.startsWith('屋里说话')&&!chat)homeCue='';
    if(homeCue.startsWith('桌上有汤')&&!b.soup)homeCue='';
    h.notedGift=h.partnerGift;
    previousChat=chat;previousDoor=door;previousGuest=guest;indoors=h
  }
  function ring(k){
    if(S.net?.partnerQuiet||!connected)return false;
    if(explicit.has(k))return !['婚礼','山谷','再商量'].includes(k)||relevant(k);
    if(k==='搭档换区')return !S.mutual;
    return k==='协作'&&relevant(k)&&/^(同住邀请|合建|镜子|赴约|屋里说话|搭档进门|桌上有汤|枕边新话)/.test(cue)
  }
  // 同屏和远程工具每次返回搭档的最新活动。普通走停只更新画面，手动命令行仍可查完整动静。
  function relevant(k){
    if(quietMotion.has(k))return false;
    if(k==='指物')return !!window.Pointing?.summary()&&!S.net?.partnerQuiet;
    if(k==='山谷'||k==='再商量')return !S.net?.partnerQuiet&&(window.Valley?.pendingBell?.(k)??!!window.Valley?.summary());
    if(k==='婚礼')return !!window.Vows?.attention()&&!S.net?.partnerQuiet;
    if(k==='敲门')return !!window.Hearth?.state?.house.knocks&&!S.net?.partnerQuiet;
    if(k==='搭档换区')return !S.mutual;
    if(k==='协作')return !!cue&&cue===cooperation();
    if(k==='看见')return !S.mutual&&!p.meet&&visible()&&!nearby();
    if(k==='靠近')return nearby()&&!S.trial&&(S.mutual?!!window.Company?.read()?.同区:!p.meet);
    if(k==='停步')return !onRoad()&&!S.trial&&!el('#reel:disabled');
    if(k==='搭档回来'||k==='搭档离线')return !!window.Company?.read()?.在线===(k==='搭档回来');
    return true
  }
  const ownArea=()=>p.map+'/'+p.zone;
  const onRoad=()=>p.zone ? Roam.walking() : moving||route.length>0;
  let lastSight=null;
  function report(peek=false){
    const peer=window.Company?.read();
    if(!peer){if(!peek)lastSight=null;return {}}
    const {帧号,地图,区号,跟随序号,...publicState}=peer;
    if(peer.同区&&peer.方向&&visible()){if(!peek)lastSight={方向:peer.方向,时刻:Date.now(),area:ownArea(),active}}
    else if(lastSight&&lastSight.active===active&&lastSight.area===ownArea()&&Date.now()-lastSight.时刻<30000)
      publicState.上次看见={方向:lastSight.方向,时刻:lastSight.时刻};
    const way=window.Footsteps?.following()?'跟随搭档':跟随序号?'带路':'';
    if(way==='带路')publicState.正在跟随=true;
    const door=window.Roam?.pin(),outing=door?.invited?'赴约':door?.guest?'串门':'';
    return {搭档:publicState,赶路方式:way||(outing?outing+(onRoad()||shift?'途中':'暂停'):together?'同行':'独行'),...window.Rendezvous?.summary(),...(waiting?{停步原因:waiting}:{})};
  }
  function pause(reason){
    stop();
    finding=null;scout=null;excursion=false;
    waiting=reason;
    events.add('停步');
    walking=false;stoppedAt=0;
  }
  // 事件到来时截住旧路线。只有真正回传一次当前画面，才放行下一批赶路指令。
  let attentionId=0;
  function noticePartner(why){
    if(!together||S.trial||window.Bay?.shown||window.Footsteps?.following()||window.Footsteps?.leading())return;
    attentionId++;attention=why;
    if(!modal.open&&!shift&&onRoad())pause(why)
  }
  function headFor(peer){
    if(!peer.在线||!peer.坐标||(!peer.同区&&!peer.方向)){
      pause('等搭档回到旅途');return;
    }
    if(peer.同区&&peer.距离<=100){pause('到搭档身边了');return}
    const [x,y]=peer.坐标;
    finding={area:ownArea(),target:peer.地点,x,y,at:performance.now()};
    if(peer.同区){
      if(p.zone)Roam.move(x,y,null,'找搭档');
      else moveTo(x,y);
    }else gate(peer.方向==='左'?-1:1);
  }
  function clearPath(){
    waiting=attention='';finding=scout=null;excursion=false;apartSince=0
  }
  function order(cmd){
    if(cmd==='跟随')return window.Footsteps.start();
    if(cmd==='取消跟随'){window.Footsteps.cancel();return}
    window.Footsteps?.cancel('接下来自主行动');
    const peer=window.Company?.read();
    scout=null;excursion=false;
    if(cmd==='停下'){pause('在原地等');return}
    if(!peer)return '两人相认后就可以同行。';
    if(cmd==='同行'||cmd==='独行'){
      together=cmd==='同行';waiting='';if(!together)attention='';return
    }
    if(!peer.在线||!peer.坐标||S.trial||window.Bay?.shown||shift||modal.open)
      return '等两位旅人都回到路上再找搭档。';
    waiting='';headFor(peer);
  }
  let apartSince=0,excursion=false,scout=null,restUntil=0;
  const noticed=new Set();
  function newAction(cmd,x,y){
    finding=null;waiting='';excursion=false;scout=null;
    if(cmd==='走到'&&together&&S.mutual&&p.zone&&Math.hypot(x-p.fx,y-p.fy)>530)
      scout={area:ownArea(),x:p.fx,y:p.fy,next:0,resume:'走到 '+x+' '+y}
  }
  function notice(t){
    if(!scout||!together||!onRoad()||t<restUntil||t<scout.next||shift||scout.area!==ownArea())return;
    if(Math.hypot(p.fx-scout.x,p.fy-scout.y)<135)return;
    scout.next=t+220;
    const item=window.Alongside?.options([],260).find(s=>!noticed.has(s.key)&&
     (['支线','奇遇','动物'].includes(s.group)||s.group==='敲碎'&&Gear.made('hammer')));
    if(!item)return;
    noticed.add(item.key);if(noticed.size>64)noticed.delete(noticed.values().next().value);
    restUntil=t+20000;
    const resume=scout.resume;
    pause('路边发现了'+item.name+'。去看看用「去 '+item.name+'」，接着走用「'+resume+'」。')
  }
  function track(){
    const a=window.Company?.read(),t=performance.now();
    const last=previous;
    previous=a;
    if(!a){finding=previous=null;onFoot=false;idleSince=0;waiting='';together=true;return}
    if(!a.在线){
      if(last?.在线)events.add('搭档离线');
      onFoot=false;idleSince=0;
    }else{
      if(last?.在线){
        if(a.活动!=='对话')chatting=0;
        if(a.活动==='对话'){
          chatting ||= t;
          if(t-chatting>1150&&chatting>0){events.add('搭档忙碌');chatting=-1}
        }else if(a.忙碌&&a.活动!==last.活动&&a.活动!=='切换区域')events.add('搭档忙碌');
        if(!a.忙碌&&last.忙碌&&!['切换区域','对话'].includes(last.活动))events.add('搭档继续');
      }else if(last&&!last.在线&&lastSeen)events.add('搭档回来');
      lastSeen=true;
      if(a.行走中){
        if(!onFoot&&waiting)events.add('搭档出发');
        onFoot=true;idleSince=0;
      }else if(a.忙碌){onFoot=false;idleSince=0}
      else if(onFoot){
        idleSince ||= t;
        if(t-idleSince>=320){events.add('搭档停步');onFoot=false;idleSince=0}
      }
    }
    if(window.Hearth?.shown||window.Vows?.shown){finding=null;excursion=false;scout=null;waiting='';return}
    if(S.trial||window.Bay?.shown||modal.open){finding=null;excursion=false;scout=null;return}
    if(window.Footsteps?.following()||window.Footsteps?.leading(a)){
      clearPath();return
    }
    if(attention&&together&&onRoad()&&!shift){pause(attention);return}
    if(finding){
      if(!a.在线||!a.坐标||a.地点!==finding.target){pause('搭档换了位置，停下看看');return}
      if(a.同区&&a.距离<=100){pause('到搭档身边了');return}
      if(ownArea()!==finding.area){
        // 一次最多带过一条边界，入区后立即替换游戏自动续走的路线。
        stop();
        if(a.同区)headFor(a);else pause('已跨过一个路口，用「找搭档」走下一段。');
      }else if(a.同区&&t-finding.at>650&&Math.hypot(a.坐标[0]-finding.x,a.坐标[1]-finding.y)>100){
        headFor(a);
      }else if(!onRoad())pause('走到能落脚的地方了');
      return;
    }
    if(!together||!onRoad()){apartSince=0;excursion=false;scout=null;return}
    if(!a.在线){pause('等搭档重新连上');return}
    if(window.Roam?.pin()?.invited||window.Roam?.pin()?.guest){apartSince=0;return}
    if(!a.同区){
      if(a.活动==='切换区域')return;
      // 对方已经先过界，仍在向她所在的那一侧走就跟过去。自己先过界则留在路口。
      const next=p.zone?Roam.heading():Math.sign((route.at(-1)?.x??p.x)-p.x);
      if(next&&a.方向===(next<0?'左':'右')&&foot?.area===ownArea())return;
      pause('已分区，停下等搭档或用「找搭档」');return
    }
    // 指定了附近某件东西就走完这小段。远行仍会等人，或在头一次遇到奇遇时给出选择。
    if(excursion)return;
    if(!a.忙碌&&a.距离<=320){notice(t);if(waiting)return}
    const limit=a.忙碌?115:a.行走中?320:180;
    if(a.距离<limit){apartSince=0;return}
    // 同伴在前方时可以从远处赶上。判断自己这几步有没有靠近，避开网络两帧间的误判。
    const [x,y]=a.坐标,px=p.zone?p.fx:p.x,py=p.zone?p.fy:p.y;
    if(foot?.area===ownArea()&&((foot.x===px&&foot.y===py)||Math.hypot(x-foot.x,y-foot.y)>Math.hypot(x-px,y-py)+.5))return;
    // 同时出发时，另一方的第一步需要两次同步才能到达。
    if(!a.忙碌&&!a.行走中&&a.距离<266){
      apartSince ||= t;
      if(t-apartSince<340)return;
    }
    apartSince=0;
    pause(a.忙碌?'搭档正在'+a.活动.replace(/^在/,'')+'，等一等':a.行走中?'等搭档跟上':'搭档停下了');
  }
  let foot=null,lastSeen=false;
  function follow(){
    track();
    foot={area:ownArea(),x:p.zone?p.fx:p.x,y:p.zone?p.fy:p.y};
  }
  function cooperation(){
    if(window.Vows?.shown)return '';
    if(S.net?.stay==='asked'&&S.mutual&&connected)return '同住邀请';
    if(window.Hearth?.shown)return homeCue;
    const bill=window.JointBuild?.invited();
    if(bill)return '合建'+bill;
    if(!S.mutual||!connected||S.home)return '';
    if(S.trial)return p.marks||p.spell?'':'祝福'+S.trial.index;
    if(!p.told)return '描述';
    if(!o.told)return '';
    if(o.bless&&!p.bless&&!S.revealed)return '镜子';
    if(S.fragments===3)return p.rest?'':'栖居';
    if(p.ready)return '';
    if(o.ready)return '赴约'+o.ready;
    return '秋千'+S.fragments
  }
  function discardMuted(){
    for(const k of events)if(explicit.has(k)||k==='协作'||k==='搭档换区')events.delete(k);
    window.Vows?.observed?.();
    sampleRoom(true);
    cue=cooperation();
    humanMap=S.role===1&&connected&&!S.mutual&&o.set?o.map:'';
  }
  function sample(){
    if(!el('#other span')){if(seated)close();return}
    seated=true;
    // 只计算人类穿过主地图边界。首帧、断线重连、中心与原野间进出都不计。
    if(S.role===1&&connected&&!S.mutual&&o.set){
      if(humanMap&&humanMap!==o.map&&!S.net.partnerQuiet)events.add('搭档换区');
      humanMap=o.map
    }else humanMap='';
    if(S.net?.partnerQuiet)for(const k of events)if(explicit.has(k)||k==='协作'||k==='搭档换区')events.delete(k);
    if(events.has('婚礼')&&!relevant('婚礼'))events.delete('婚礼');
    sampleRoom();
    if(el('#curtain.on'))return;
    follow();
    const area=ownArea();
    if(landscape&&area!==landscape)events.add('换了风景');
    landscape=area;
    const roaming=window.Roam?.active();
    const trial=el('#hud.onTrial');
    const shown=!window.Hearth?.shown&&!window.Vows?.shown&&!trial && (roaming || (el('#pal')?.checkVisibility?.({opacityProperty:true,visibilityProperty:true})??!!el('#pal')?.getClientRects().length));
    const level=shown&&visible()&&(!S.mutual||previous?.同区)?(nearby()?2:1):0;
    if(level===1&&range===0){
      events.add('看见');
      if(!finding&&!S.mutual&&onRoad())noticePartner('看到对方了，停下来看看')
    }
    if(level===2&&!wasNear&&(!S.mutual||!previous?.行走中&&!previous?.忙碌)){
      wasNear=true;
      events.add('靠近');
      if(!excursion&&!finding&&!modal.open&&!window.Roam?.pin()?.invited&&!window.Roam?.pin()?.guest)noticePartner('搭档已经走到身边了')
    }else if(!visible()||apart()>290)wasNear=false;
    range=level;
    const next=cooperation();
    if(next && next!==cue){
      events.add('协作');
      if(next==='镜子'||next.startsWith('赴约'))noticePartner('搭档正在等你一起'+(next==='镜子'?'照镜子':'领取祝福'))
    }
    cue=next;
    const moving=onRoad();
    if(trial){walking=false;stoppedAt=0}
    else if(moving){walking=true;stoppedAt=0}
    else if(walking){
      // 原野转场和短暂停顿只算同一段路。
      const t=performance.now();
      if(!stoppedAt)stoppedAt=t;
      if(t-stoppedAt>=300){events.add('停步');walking=false;stoppedAt=0}
    }
  }
  const timer=setInterval(sample,80);
  window.addEventListener('pagehide',close);
  window.encounterInbox={
    discardMuted,report,order,clearPath,finds:stories,seeking:()=>!!finding,newAction,detour(){excursion=true},
    attention:()=>attention,
    chatStop:()=>attention==='搭档叫住了你'?attentionId:0,
    resumeChat(id){if(id&&this.chatStop()===id)attention=''},
    observed(){
      attention='';
      window.Vows?.observed?.();events.delete('婚礼');
      if(indoors||window.Hearth?.shown){sampleRoom(true);events.delete('协作')}
      if(window.EncounterSeatScope){
        cue=cooperation();
        if(!onRoad()){walking=false;stoppedAt=0}
      }
    },
    relevant,ring,hasSignal:()=>[...events].some(relevant),
    direct:()=>events.has('山谷')||events.has('再商量')||events.has('指物'),
    takeBell(){
      const list=[...events].filter(ring);
      for(const k of list)events.delete(k);
      return list
    },
    messages(peek){
      const rows=peek?replies:replies.splice(0);
      if(!peek&&rows.at(-1)?.chatId)window.ChatThread?.take(rows.at(-1).chatId);
      return rows.map(t=>({编号:t.chatId||t.at,发送时间:t.at,正文:t.msg}))
    },
    biting,
    // 抛竿前的走停随下一次动静一起读出，别让旧脚步抢先唤回等鱼的人。
    ready:()=>biting()||(!S.net?.partnerQuiet&&window.Fireworks?.pending?.())||(el('#reel:disabled')?[...events].some(relevant):events.size>0||!!window.TrailLog?.ready()),
    take(notify=false){
      const bite=biting()&&el('#reel').dataset.until;
      if(bite&&bite!==lastBite)events.add('咬钩');
      lastBite=bite;
      if(!notify&&window.TrailLog?.ready())events.add('搭档见闻');
      const list=[...events];
      if(!S.net?.partnerQuiet&&window.Fireworks?.pending?.())list.push('烟花');
      events.clear();
      return {批次:list.length?++serial:0,动静:list};
    }
  };
}

function pollBell(){
  const box=window.encounterInbox;
  if(!box)return;
  const t=performance.now(),state=box.bell??={last:-Infinity};
  if(S.net?.partnerQuiet)return;
  if(t-state.last<900&&!box.direct()||!box.hasSignal())return;
  // 见闻由观察工具一次读出累计增量，门铃不消耗记录。
  const packet={动静:box.takeBell()},peer=window.Company?.read();
  if(!packet.动静.length)return;
  state.last=t;
  const ev={类型:'动静',序号:state.sequence=(state.sequence||0)+1,动静:packet.动静};
  if(peer?.在线)ev.搭档={地点:peer.地点,活动:peer.活动,方向:peer.方向,距离:peer.距离};
  return ev
}

const controls={commands,Notice,parse,onPage,listenForPartner,pollBell};
if(typeof module==='object'&&module.exports)module.exports=controls;
else if(window.EncounterSeatScope)window.EncounterControls=controls;
})();

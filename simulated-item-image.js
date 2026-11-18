/* Reconstruct only confirmed input data; never invent durability, maker, price or listing status. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./equipment-valuation.js'):root.EquipmentValuation);if(typeof module==='object'&&module.exports)module.exports=api;else root.SimulatedItemImage=api;})(globalThis,function(B){
 'use strict';
 const COLORS={yellow:'#fff024',green:'#39f457',white:'#ecf5f7',muted:'#abc3cc'},escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const fmt=n=>Number.isFinite(n)?String(Number(n.toFixed(3))):'',signed=n=>(n>=0?'+':'')+fmt(n);
 function model(item){
  if(!item?.attributeValuation)throw Error('仅支持手动输入属性的商品');
  const rows=[],push=(label,value,tone='yellow')=>{if(value!==undefined&&value!==null&&value!=='')rows.push({label,value:String(value),tone});},m=item.valuationMeta||{},category=item.kind==='lingshi'?'灵饰':item.kind==='yupo'?'上古玉魄':'装备';
  if(item.level>0)push('等级',String(item.level));
  if(item.kind==='sword'){
   const kind=String(item.equipmentKindId),metrics=B.metrics(item),counts=B.gemCountsForItem(item),bonus=(id,unit)=>(counts[id]||0)*unit;
   for(const [key,label]of [['initialDamageExcludingHit','初伤（不含命中）'],['initialDamageIncludingHit','初总伤']])if(!['17','58','18','59','19','20','21'].includes(kind)&&Number.isFinite(metrics[key]))push(label,fmt(metrics[key]));
   for(const [key,label,gem,unit]of [['initialDefense','防御','5',12],['initialHp','气血','4',40],['initialSpirit','灵力','3',6]])if((key==='initialDefense'?['17','58','18','59','19','20'].includes(kind):key==='initialHp'?kind==='20':kind==='21')&&Number.isFinite(metrics[key])){push(label,signed(metrics[key]+bonus(gem,unit)));if(bonus(gem,unit))push(B.METRICS[key],fmt(metrics[key]),'muted');}
   if(kind==='19'&&Number.isFinite(metrics.initialAgility))push('敏捷',signed(metrics.initialAgility));
   const additions=Object.entries({power:'力量',magic:'魔力',dex:'敏捷',physique:'体质',endurance:'耐力'}).filter(([key])=>Number.isFinite(metrics['addon:'+key])).map(([key,label])=>label+' '+signed(metrics['addon:'+key]));if(additions.length)push('附加属性',additions.join('  '),'green');
   const bonuses=[['1','命中',25],['2','伤害',8],['3','灵力',6],['4','气血',40],['5','防御',12],['6','速度',8],['12','法防',12]].filter(([id])=>counts[id]>0).map(([id,label,unit])=>label+' +'+fmt(bonus(id,unit)));if(bonuses.length)push('宝石加成',bonuses.join('  '),'green');
   push('锻炼等级',String(m.grade??0));if(m.gemIds?.length)push('镶嵌宝石',m.gemIds.map(id=>(B.GEM_TYPES[id]?.name||'未知宝石')+(counts[id]!=null?' '+counts[id]+'段':'')).join('、'));
   const max=item.level<=60?2:item.level<=90?3:item.level<=120?4:5;for(const [i,n]of(m.holeSets||[]).entries())if(n>0)push(i?'第二套开孔':'第一套开孔',n+'孔/'+max+'孔','green');
  }else{
   const data=item.kind==='lingshi'?item.lingshiMeta:item.yupoMeta;if(!data?.main)throw Error('缺少商品属性');push('主属性 · '+data.main.label,signed(data.main.value));for(const [i,row]of(data.added||[]).entries())push('副属性'+(i+1)+' · '+row.label,signed(row.value),'green');
   push(item.kind==='lingshi'?'精炼等级':'五色灵尘等级',String(data.grade??0));if(data.stone)push('钟灵石',data.stone.grade+'级 '+data.stone.name,'green');
   if(item.kind==='yupo')for(const [key,label]of [['spellChance','先天奇袭法术概率'],['physicalMitigation','物伤化劲'],['spellMitigation','法伤化劲']])if(data[key]>0)push(label,'+'+fmt(data[key])+'%','white');
  }
  if(m.failures>0)push('修理失败',m.failures+'次','white');
  if(item.specialEffects?.length)push('特效',item.specialEffects.join('、'),'white');if(item.specialSkills?.length)push('特技',item.specialSkills.join('、'),'white');if(item.suits?.length)push('套装',item.suits.join('、'),'green');
  return {title:item.name||category,category,rows,note:item.kind==='lingshi'?'词条为星辉石加成前基础值':item.kind==='yupo'?'词条为灵尘加成前基础值':'初属性含熔炼、不含宝石；未提供的属性不补造',footer:'模拟属性 · 根据已确认输入生成，非官网商品详情'};
 }
 function render(item){const data=model(item);return `<section class="simulated-item-preview" aria-label="模拟属性图"><div class="simulated-item-toolbar"><span>模拟属性图</span><button type="button" class="button secondary" data-copy-simulated="${escape(item.id)}">复制属性图</button></div><div class="eq-game-card simulated-item-card"><div class="simulated-item-watermark">模拟属性</div><h4>${escape(data.title)}</h4>${data.rows.map(row=>`<p class="eq-game-${row.tone}"><span>${escape(row.label)}</span> <strong>${escape(row.value)}</strong></p>`).join('')}<p class="simulated-item-note">${escape(data.note)}</p><p class="simulated-item-note">${escape(data.footer)}</p></div></section>`;}
 function wrap(text,measure,width){const lines=[];let line='';for(const char of String(text)){if(line&&measure(line+char)>width){lines.push(line);line=char;}else line+=char;}if(line)lines.push(line);return lines;}
 function blob(item){const data=model(item),canvas=document.createElement('canvas'),ctx=canvas.getContext('2d'),width=720,pad=36,content=width-pad*2,commands=[];let y=30;const font=(size,bold)=>`${bold?'600':'400'} ${size}px -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif`;
  const text=(value,size,color,bold=false)=>{ctx.font=font(size,bold);for(const line of wrap(value,t=>ctx.measureText(t).width,content)){commands.push({text:line,x:pad,y,size,color,bold});y+=Math.ceil(size*1.65);}};
  text('模拟属性',18,COLORS.muted);text(data.title,28,COLORS.yellow,true);y+=14;for(const row of data.rows)text(row.label+'  '+row.value,22,COLORS[row.tone],true);y+=20;text(data.note,17,COLORS.muted);text(data.footer,16,COLORS.muted);canvas.width=width;canvas.height=y+24;ctx.fillStyle='#1e414b';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.textBaseline='top';for(const c of commands){ctx.font=font(c.size,c.bold);ctx.fillStyle=c.color;ctx.fillText(c.text,c.x,c.y);}return new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('图片生成失败')),'image/png'));
 }
 async function copy(item){const pending=blob(item);if(globalThis.window?.desktopClipboard?.writeImage){const result=await window.desktopClipboard.writeImage(await(await pending).arrayBuffer());if(!result?.ok)throw Error(result?.message||'复制失败');return;}if(navigator.clipboard?.write&&typeof ClipboardItem!=='undefined'){await navigator.clipboard.write([new ClipboardItem({'image/png':pending})]);return;}await pending;throw Error('当前环境无法复制图片，请使用应用或允许浏览器访问剪贴板');}
 return {model,render,blob,copy};
});
if(typeof document!=='undefined'){
 let simulationModalItem=null;
 document.addEventListener('click',event=>{const b=event.target.closest('button');if(!b)return;
  if(b.hasAttribute('data-simulated-preview')){try{simulationModalItem=LinkValuation.attributeItem(attributeDraft(),{id:'simulated-preview',serverId:'0'});openModal(`<div class="modal-head"><h2 id="dialog-title">模拟属性图</h2><button type="button" class="icon-button" data-action="close" aria-label="关闭">${icon('close')}</button></div>${SimulatedItemImage.render(simulationModalItem)}`,'simulated-item-modal');}catch(e){linkValuationState.error=e.message;render();}return;}
  if(b.dataset.copySimulated){const item=b.dataset.copySimulated==='simulated-preview'?simulationModalItem:linkValuationState.run?.items?.find(row=>row.id===b.dataset.copySimulated);if(item){b.disabled=true;void SimulatedItemImage.copy(item).then(()=>toast('属性图已复制到剪贴板')).catch(e=>toast(e.message)).finally(()=>{b.disabled=false;});}}
 });
}

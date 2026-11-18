/* Public listing links and detail-to-listing conversion shared by browser and tests. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./search-results.js'):root.SearchResults,typeof module==='object'&&module.exports?require('./equipment-valuation.js'):root.EquipmentValuation);if(typeof module==='object'&&module.exports)module.exports=api;else root.LinkValuation=api;})(globalThis,function(R,V){
 'use strict';
 function parseLink(input){
  let url;try{url=new URL(String(input||'').trim());}catch{throw Error('请输入完整的藏宝阁商品详情链接');}
  if(!['https:','http:'].includes(url.protocol)||!['xyq.cbg.163.com','xyq-m.cbg.163.com'].includes(url.hostname)||url.port||url.username||url.password)throw Error('仅支持梦幻西游藏宝阁官网商品详情链接');
  let serverId,eid;const mobile=url.pathname.match(/^\/cgi\/mweb\/equip\/(\d{1,6})\/(\d{15}-\d+-[A-Za-z0-9]{1,40})\/?$/);
  if(mobile){serverId=mobile[1];eid=mobile[2];}
  else if(['/equip','/equip/','/cgi-bin/equip.py'].includes(url.pathname)){serverId=url.searchParams.get('s')||url.searchParams.get('serverid')||url.searchParams.get('server_id');eid=url.searchParams.get('eid');}
  if(!/^[1-9]\d{0,5}$/.test(serverId||'')||!/^\d{15}-\d+-[A-Za-z0-9]{1,40}$/.test(eid||''))throw Error('链接中缺少有效的商品编号或服务器编号');
  return {serverId:String(serverId),eid};
 }
 // Item-type prefixes come from the local official equipment catalog.
 // Kind IDs: https://cbg-xyq.res.netease.com/js/auto_search_config.js Female
 // armor/helm codes have independent prefixes; never infer category from stats.
 const KINDS={'10':'6','11':'14','12':'15','13':'9','14':'5','15':'10','16':'4','17':'12','18':'11','19':'8','20':'13','21':'7','22':'54','23':'52','24':'53','25':'17','26':'18','27':'19','28':'21','29':'20','55':'58','56':'59'};
 function item(detail,identity,{taskId,config={},serverName=''}={}){
  if(!['装备','角色','灵饰','上古玉魄'].includes(detail.category))throw Error('目前仅支持装备、灵饰、上古玉魄和角色估价');
  const raw={...(detail.listing||{}),accept_bargain:detail.market?.acceptBargain??detail.listing?.accept_bargain,eid:identity.eid,serverid:identity.serverId,equip_name:detail.name,equip_level:detail.level,price:Math.round(Number(detail.price)*100),server_name:detail.listing?.server_name||serverName,onsale_expire_time_desc:detail.market?.remaining||detail.listing?.onsale_expire_time_desc,large_equip_desc:detail.styledDescription};
  if(!Number.isFinite(raw.price)||raw.price<=0)throw Error('商品详情缺少有效挂牌价格，无法估价');
  if(['灵饰','上古玉魄','召唤兽装备'].includes(detail.category))return R.normalize(raw,{config,category:detail.category,taskId});
  if(detail.category==='角色'){
   const result=R.normalize({...raw,school:detail.roleInfo?.valuationData?.school,icon:''},{config,category:'角色',taskId});
   return {...result,name:detail.name,icon:detail.roleInfo?.icon||'',type:detail.roleInfo?.valuationData?.school||result.type,roleValuationData:detail.roleInfo?.valuationData,roleValuationDetailLoaded:true,roleReportDetails:typeof RoleValuationImage==='object'?RoleValuationImage.snapshot(detail,result):undefined};
  }
  const id=String(raw.equip_type||'');raw.kindid=raw.kindid||(raw.equip_gender==='女'&&id.startsWith('25')?'58':raw.equip_gender==='女'&&id.startsWith('26')?'59':KINDS[id.slice(0,-2)]);
  if(!raw.kindid)throw Error('官网详情缺少装备类型，无法安全匹配估价样本');
  const level=Number(raw.equip_level);if(level<60||level>160||level%10!==0)throw Error('当前装备估价支持60～160级装备');
  const source=R.text(detail.styledDescription||''),base=R.equipmentBreakdown(source),stat=name=>base.find(r=>r.label===name)?.total;
  const gems=Object.entries(V.GEM_TYPES).filter(([,v])=>(source.match(/镶嵌宝石[：:]?\s*([^\n]+)/)?.[1]||'').includes(v.name)).map(([id])=>id);
  const grade=Number(source.match(/锻炼等级\s*(\d+)/)?.[1]||raw.gem_level||0);
  if(raw.gem_value==null)raw.gem_value=gems;if(raw.gem_level==null)raw.gem_level=grade;
  const gemIds=R.tokens(raw.gem_value),totals=Object.fromEntries(base.map(r=>[r.label,r.total]));
  const set=(key,v)=>{if(raw[key]==null&&Number.isFinite(v))raw[key]=Number(v.toFixed(3));};
  set('shanghai',stat('伤害'));set('mingzhong',stat('命中'));set('defense',stat('防御'));set('lingli',stat('灵力'));set('qixue',stat('气血'));set('speed',stat('速度'));
  const fields={initialDamageExcludingHit:'init_damage_raw',initialDamageIncludingHit:'init_damage',initialSpirit:'init_wakan',initialDefense:'init_defense',initialHp:'init_hp',initialAgility:'init_dex'};
  const initials=Object.fromEntries(Object.entries(fields).filter(([,field])=>raw[field]!=null&&Number.isFinite(Number(raw[field]))).map(([key,field])=>[key,Number(raw[field])]));
  const restored=V.restoreInitialMetrics({gemIds,grade,kindId:raw.kindid,totals,initials});for(const [key,field] of Object.entries(fields))set(field,restored[key]);
  set('all_damage',Math.floor(stat('伤害')+stat('命中')/3));
  raw.agg_added_attrs=base.filter(r=>['力量','魔力','敏捷','体质','耐力'].includes(r.label)).map(r=>r.label+' '+(r.total>=0?'+':'')+r.total);
  if(!raw.icon&&id)raw.icon=id+'.gif';
  const result=R.normalize(raw,{config,category:'装备',taskId});
  // The current matcher also recognizes trait/suit names from the description.
  return result;
 }
 function weaponMetrics(item){
  const m=V.metrics(item),focus=V.attributeFocus(item),gems=item.valuationMeta?.gemIds||[],grade=item.valuationMeta?.grade;
  if(grade!==0&&gems.length)return [gems.every(id=>id==='2')?'initialDamageExcludingHit':'initialDamageIncludingHit'];
  if(focus.usage==='spell')return ['initialDamageExcludingHit'];if(focus.usage==='physical')return ['initialDamageIncludingHit'];
  if((m['addon:magic']||0)>0&&!(m['addon:power']>0))return ['initialDamageExcludingHit'];
  if((m['addon:power']||0)>0&&!(m['addon:magic']>0))return ['initialDamageIncludingHit'];
  return ['initialDamageExcludingHit','initialDamageIncludingHit'];
 }
 function filters(item){
  const f={types:[String(item.equipmentKindId)],levels:[Number(item.level)]};
  if(!['17','58','18','59','19','20','21'].includes(String(item.equipmentKindId))){const keys=weaponMetrics(item);f.automaticWeaponComparison=true;for(const key of keys){const v=V.metrics(item)[key];if(!Number.isFinite(v))throw Error('详情缺少武器比对所需属性');f[key]=v;}}
  return f;
 }
 const EQUIPMENT_KINDS={'4':'枪','5':'斧','6':'剑','7':'双短剑','8':'飘带','9':'爪刺','10':'扇','11':'魔棒','12':'鞭','13':'环圈','14':'刀','15':'锤','17':'头盔','58':'女头','18':'铠甲','59':'女衣','19':'鞋子','20':'腰带','21':'项链','52':'宝珠','53':'弓','54':'法杖','72':'巨剑','73':'灯笼','74':'伞','83':'双斧','91':'棍'};
 const ORNAMENT_KINDS={'61':'戒指','62':'耳饰','63':'手镯','64':'配饰'};
 const ORNAMENT_MAIN={'61':['伤害','防御'],'62':['法术伤害','法术防御'],'63':['封印命中等级','抵抗封印等级'],'64':['速度']};
 const ORNAMENT_ADDED={front:['固定伤害','伤害','速度','法术伤害','狂暴等级','物理暴击等级','法术暴击等级','封印命中等级','法术伤害结果','穿刺等级','治疗能力'],back:['气血','防御','法术防御','抗物理暴击','抗法术暴击','抵抗封印等级','格挡值','回复能力']};
 const ADDITIONS={power:'力量',magic:'魔力',dex:'敏捷',physique:'体质',endurance:'耐力'};
 function attributeBasics(category,kind){
  if(category!=='装备')return [];
  if(['18','59','17','58'].includes(String(kind)))return [['initialDefense','初防']];
  if(String(kind)==='21')return [['initialSpirit','初灵']];
  if(String(kind)==='20')return [['initialDefense','初防'],['initialHp','初血']];
  if(String(kind)==='19')return [['initialDefense','初防'],['initialAgility','初敏']];
  return [['initialDamageExcludingHit','初伤（不含命中）'],['initialDamageIncludingHit','初总伤']];
 }
 function attributeItem(draft,{taskId,serverId,serverName='',id='attribute-target'}={}){
  const category=draft.category,kind=String(draft.kind||''),number=(value,label,min=0,max=100000,integer=true)=>{if(value===undefined||value===null||String(value).trim()===''||!Number.isFinite(Number(value))||Number(value)<min||Number(value)>max||integer&&!Number.isInteger(Number(value)))throw Error('请填写有效的'+label);return Number(value);};
  if(!['装备','灵饰','上古玉魄'].includes(category))throw Error('属性估价仅支持装备、灵饰和上古玉魄');
  const kinds=category==='装备'?EQUIPMENT_KINDS:category==='灵饰'?ORNAMENT_KINDS:{'61718':'上古玉魄·阳','61717':'上古玉魄·阴'};
  if(!Object.hasOwn(kinds,kind))throw Error('请选择装备部位或玉魄类型');
  const level=category==='上古玉魄'?0:number(draft.level,'等级',60,160);
  if(category!=='上古玉魄'&&(level%(category==='灵饰'?20:10)!==0))throw Error('装备等级无效');
  const failures=category==='上古玉魄'?0:number(draft.failures??0,'修理失败次数',0,3),lines=[],metrics={},gemIds=[],gemCounts={};let grade=0;
  if(category==='装备'){
   for(const [key,label] of attributeBasics(category,kind)){metrics[key]=number(draft.basics?.[key],label,1);lines.push(label+' '+metrics[key]);}
   const seen=new Set();for(const a of draft.additions||[]){if(!a.type)continue;if(!Object.hasOwn(ADDITIONS,a.type)||seen.has(a.type))throw Error('附加属性不能重复');seen.add(a.type);metrics['addon:'+a.type]=number(a.value,ADDITIONS[a.type],-1000,1000);}
   const ids=[...new Set(draft.gems||[])];for(const gemId of ids){if(!V.GEM_TYPES[gemId])throw Error('宝石类型无效');gemIds.push(gemId);gemCounts[gemId]=number(draft.gemCounts?.[gemId],V.GEM_TYPES[gemId].name+'段数',1,20);grade+=gemCounts[gemId];}if(grade>20)throw Error('宝石总段数不能超过20段');
  }else grade=number(draft.grade??0,category==='灵饰'?'精炼等级':'灵尘等级',0,15);
  const holeSets=category==='装备'?(draft.holeSets||[0,0]).map(v=>number(v,'开孔数量',0,level<=60?2:level<=90?3:level<=120?4:5)):[0];
  const raw={eid:id,serverid:serverId,server_name:serverName,kindid:kind,equip_type:category==='上古玉魄'?kind:undefined,equip_name:kinds[kind],equip_level:level,gem_level:category==='装备'?grade:0,gem_value:gemIds,repair_fail:failures,agg_added_attrs:Object.entries(ADDITIONS).filter(([key])=>Object.hasOwn(metrics,'addon:'+key)).map(([key,name])=>name+' '+(metrics['addon:'+key]>=0?'+':'')+metrics['addon:'+key]),special_effect:draft.effects||[],special_skill:draft.skills||[],large_equip_desc:''};
  let main,added,stone=null;
  if(category!=='装备'){
   const yinYang=typeof module==='object'&&module.exports?require('./yupo-valuation.js'):globalThis.YupoValuation;
   const jade=category==='上古玉魄',allowedMain=jade?[]:ORNAMENT_MAIN[kind];
   const jadeConfig=jade?(typeof module==='object'&&module.exports?require('./yupo-options.js'):globalThis.Yupo).config:null;
   const allowed=jade?Object.values(kind==='61718'?jadeConfig.minghun_attr_yang:jadeConfig.minghun_attr_yin).map(yinYang.canonical):ORNAMENT_ADDED[['61','62'].includes(kind)?'front':'back'];
   const mainAllowed=jade?allowed:allowedMain;
   if(!mainAllowed.includes(draft.main?.type))throw Error('请选择有效主属性');main={label:draft.main.type,value:number(draft.main.value,'主属性数值',0)};
   const selected=(draft.additions||[]).slice(0,jade?2:3).filter(a=>jade||a?.type);if(!jade&&![2,3].includes(selected.length))throw Error('请至少选择两条副属性');added=selected.map(a=>{if(!allowed.includes(a?.type))throw Error('请选择副属性词条');return {label:a.type,value:number(a.value,'副属性数值',0)};});if(jade&&added.length!==2)throw Error('请填写全部副属性');
   lines.push(main.label+' +'+main.value,...added.map(a=>a.label+' +'+a.value));
   if(!jade&&draft.clock?.id){const type=(typeof module==='object'&&module.exports?require('./lingshi.js'):globalThis.Lingshi).CLOCK_TYPES.find(m=>m.id===draft.clock.id);if(!type)throw Error('钟灵石类型无效');stone={id:type.id,name:type.name,grade:number(draft.clock.grade,'钟灵石等级',1,8)};}
  }
  const suit=draft.suit?V.IMPORTANT_SUITS[String(draft.suit)]:null,suitNames=suit?[(suit.source==='suit_transform_skills'?'变身术':suit.source==='suit_append_skills'?'追加法术':'附加状态')+':'+suit.name]:[];if(draft.suit&&!suit)throw Error('套装类型无效');lines.push(...raw.agg_added_attrs,...suitNames.map(n=>'套装效果：'+n));raw.large_equip_desc=lines.join('#r');
  const result=R.normalize(raw,{category,taskId});Object.assign(result,{id,detailEid:'',attributeValuation:true,name:kinds[kind],price:null,priceDisplay:'',description:lines.join('\n'),suits:suitNames,specialEffects:(draft.effects||[]).map(id=>V.IMPORTANT_EFFECTS[id]).filter(Boolean),specialSkills:(draft.skills||[]).map(id=>V.IMPORTANT_SKILLS[id]).filter(Boolean)});
  result.valuationMeta={...result.valuationMeta,level,grade:category==='装备'?grade:0,gemIds,gemCounts,metrics,suitIds:draft.suit?[String(draft.suit)]:[],holeSets,holes:holeSets[0],failures,expiresAt:null};
  if(category==='灵饰'){result.lingshiMeta={main,added,grade,failures,stone};if(draft.superSimple&&[80,120,140,160].includes(level)){result.specialEffects=['超级简易'];}}
  if(category==='上古玉魄'){
   const effects={};for(const key of ['spellChance','physicalMitigation','spellMitigation'])if(draft.jadeEffects?.[key]!==undefined&&draft.jadeEffects[key]!==''){const n=number(draft.jadeEffects[key],'特效数值',0,100,false);if(n>0)effects[key]=n;}
   // Native effects entered here already exclude dust bonuses.
   result.yupoMeta={main,added,grade,extraGrade:0,spellChanceBasis:'innate',...effects};
  }
  return result;
 }

 return {parseLink,item,filters,weaponMetrics,attributeBasics,attributeItem,EQUIPMENT_KINDS,ORNAMENT_KINDS,ORNAMENT_MAIN,ORNAMENT_ADDED,ADDITIONS};
});

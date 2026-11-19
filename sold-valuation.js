/* Confirmed sold listings corroborate a calculation; last asking price is not a claimed transaction price. */
(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./equipment-valuation.js'):root.EquipmentValuation,typeof module==='object'&&module.exports?require('./lingshi-valuation.js'):root.LingshiValuation,typeof module==='object'&&module.exports?require('./yupo-valuation.js'):root.YupoValuation);if(typeof module==='object'&&module.exports)module.exports=api;else root.SoldValuation=api;})(globalThis,function(B,L,Y){
 'use strict';
 function comparisons(target,sample,task){
  if(!target||!sample||target.id===sample.id||target.kind!==sample.kind||(target.kind!=='sword'&&String(target.equipmentKindId)!==String(sample.equipmentKindId))||(target.kind!=='lingshi'&&Number(target.level)!==Number(sample.level)))return null;
  if(target.kind==='sword'){if(B.skipReason(target)||B.isRoleExclusive(sample))return null;const rules=B.comparisonRules(task.equipmentFilters||{},{kindId:target.equipmentKindId,level:Number(target.level)},[target]);if(!rules.length||!rules.every(r=>Number.isFinite(B.ruleValue(target,r)))||!B.similar(target,sample,rules))return null;return B.comparisons(target,sample,rules);}
  const engine=target.kind==='lingshi'?L:target.kind==='yupo'?Y:target.kind==='pet-equipment'?(typeof module==='object'&&module.exports?require('./pet-equipment-valuation.js'):globalThis.PetEquipmentValuation):null;if(!engine||engine.reason(target))return null;for(const p of engine.plans(target)){const rows=engine.match(target,sample,p);if(rows)return rows;}return null;
 }
 // Sold prices are already market evidence: no age markdown or additional 95%.
 function convertSold(row,entry,options={}){
  const target=row.target,item=entry.item,config=options.settings||B.defaults();
  const quote=(id,grade,fallback)=>options.quote?.(id,grade)||fallback;
  function materials(item){
   const m=item.valuationMeta||{};
   if(item.kind==='sword'){
    const quotes={};for(const id of m.gemIds||[])quotes[id]=quote(id,m.grade,row.targetQuotes?.[id]);
    return {cents:B.gemValue({...m,grade:m.grade??((m.gemIds||[]).length?null:0),quotes},config).valueCents,extra:0,quotes};
   }
   const engine=item.kind==='lingshi'?L:item.kind==='yupo'?Y:typeof module==='object'&&module.exports?require('./pet-equipment-valuation.js'):globalThis.PetEquipmentValuation;
   const info=item.kind==='lingshi'?L.meta(item):item.kind==='yupo'?item.yupoMeta:item.petEquipmentMeta;
   const quotes={},id=item.kind==='lingshi'?'starlight':item.kind==='yupo'?'dust':'jingpo:'+info.stoneAttr;
   const fallback=item.kind==='lingshi'?row.starQuotes:item.kind==='yupo'?row.dustQuotes:row.spiritQuotes;
   for(let n=1;n<=info.grade;n++)quotes[n]=quote(id,n,fallback?.[n]);
   if(item.kind==='lingshi'){const stone=info.stone;return {cents:L.starCents(info.grade,quotes,config),extra:L.clockCents(stone,quote(stone?.id,stone?.grade,row.clockStone?.id===stone?.id&&row.clockStone?.grade===stone?.grade?row.clockQuote:null)),engine};}
   if(item.kind==='yupo')return {cents:Y.dustCents(info.grade,quotes,config),extra:0,engine};
   return {cents:engine.stoneCents(item,quotes,config),extra:engine.pointCents(item,quote('point:'+info.skill,1,row.target.petEquipmentMeta?.skill===info.skill?row.pointQuote:null)),engine};
  }
  const source=materials(item),dest=materials(target);
  const sample=B.sampleBase({...item,price:entry.priceCents/100,valuationMeta:{...item.valuationMeta,expiresAt:null}},source.cents,config,entry.confirmedAt,source.extra);
  const converted=target.kind==='sword'?B.evaluate({baseCents:sample.baseCents,...target.valuationMeta,level:Number(target.level),grade:target.valuationMeta.grade??((target.valuationMeta.gemIds||[]).length?null:0),quotes:dest.quotes},config):dest.engine.convert(target,sample,dest.cents,config,dest.extra);
  return {sample,converted,convertedCents:converted.totalCents};
 }
 function apply(row,task,history=[],options={}){
  if(row?.precise||row?.soldUpperEvidence)row={...row,estimateCents:row.calculatedEstimateCents,rough:row.calculatedRough,precise:false,soldUpperEvidence:null,soldEvidence:[],soldReferenceCents:null,soldMatchCount:0};
  if(!row||row.skipped||!history.length)return row;
  const calculated=row.estimateCents,hasEstimate=Number.isSafeInteger(calculated)&&calculated>0;
  const found=new Map();for(const entry of history){
   if(entry.status!=='sold'||!Number.isSafeInteger(entry.priceCents)||entry.priceCents<=0||!Number.isFinite(entry.confirmedAt))continue;
   const comparison=comparisons(row.target,entry.item,task);if(!comparison)continue;
   try{const priced=convertSold(row,entry,options);if(hasEstimate&&priced.convertedCents*5<calculated*4)continue;const key=JSON.stringify([String(entry.item.serverId||''),entry.item.detailEid||entry.item.id]);if(!found.has(key))found.set(key,{...entry,...priced,comparison});}catch{/* Incomplete configuration/quotes cannot corroborate a price. */}
  }
  const matches=[...found.values()].sort((a,b)=>a.convertedCents-b.convertedCents);if(!matches.length)return row;
  const upper=matches.find(ref=>B.superiorAttributes(ref.comparison));
  const direct=matches.filter(ref=>!B.superiorAttributes(ref.comparison));
  const cap=upper?.convertedCents??Infinity;
  if(upper)row={...row,soldUpperEvidence:upper,calculatedRough:row.rough,calculatedEstimateCents:calculated,
   estimateCents:hasEstimate?Math.min(calculated,cap):calculated};
  const price=direct[0]?.convertedCents;
  if(!hasEstimate||price==null||price>row.estimateCents)return row;
  return {...row,precise:true,calculatedRough:row.rough,rough:false,calculatedEstimateCents:calculated,soldReferenceCents:price,soldMatchCount:direct.length,soldEvidence:direct.slice(0,5),estimateCents:price};
 }
 return {comparisons,convertSold,apply};
});

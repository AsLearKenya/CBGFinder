function soldSamplesForTask(task,target){
 if(typeof taskChangeStore==='undefined')return [];
 const ids=new Set([task.parentTaskId||task.id,...state.tasks.filter(t=>t.category===task.category).map(t=>t.id)]),rows=[];
 const buyer=typeof availableRoles==='undefined'?null:availableRoles.find(r=>r.id===task.roleId)?.server?.id;
 for(const id of ids)for(const row of taskChangeStore.peek(id).soldHistory||[]){const item=row.item;if(row.priceCents===20000&&(!buyer||String(item.serverId)!==String(buyer)))continue;if(target&&item.kind!==target.kind)continue;if(buyer&&String(item.serverId)!==String(buyer)&&!(item.valuationMeta?.crossFeeCents>0))continue;rows.push(row);}
 return rows;
}
function withSoldValuation(task,row){const priced=typeof SoldValuation==='object'?SoldValuation.apply(row,task,soldSamplesForTask(task,row?.target),{settings:valuationSettings,quote:(id,grade)=>{const buyer=availableRoles.find(r=>r.id===task.roleId)?.server?.id,entry=materialPriceState.record?.servers?.find(s=>String(s.serverId)===String(buyer)),material=EquipmentValuation.MATERIALS.find(m=>m.id===String(id));return material&&Number.isInteger(grade)&&grade>0?EquipmentValuation.resolveMaterialPrice(material,grade,entry):null;}}):row;return EquipmentValuation.enforceRoughValidity(priced);}
function soldValuationEvidenceHtml(row,task,detailCard){
 const entries=[...(row.precise?row.soldEvidence||[]:[]),...(row.soldUpperEvidence?[row.soldUpperEvidence]:[])];
 if(!entries.length)return '';
 const formula=row.precise?`精确估价 = min(参考估价 ${valuationAmount(row.calculatedEstimateCents)}, 已售出商品换算价 ${valuationAmount(row.soldReferenceCents)}) = <strong>${valuationAmount(row.estimateCents)}</strong>`:'';
 const upper=row.soldUpperEvidence?`<p>属性更优的已售商品 · 参考上限 ${valuationAmount(row.soldUpperEvidence.convertedCents)}</p>`:'';
 return `<section class="valuation-sold-evidence"><h3>已售出价格佐证</h3> ${formula?`<div class="valuation-mean-formula">${formula}</div>`:''}${upper}<div class="valuation-evidence-grid">${entries.map(ref=>{const item=ref.item;return `<article class="valuation-evidence-sample"><header><strong>${esc(item.name)}</strong><span>${esc(item.server||valuationServerName(item.serverId))}</span>${ProductActions.render({...item,taskId:task.id})}</header><p>${ref===row.soldUpperEvidence?'属性更优 · 上限对照':'已售出'} · 最后标价 ${valuationAmount(ref.priceCents)} · ${dateTime(ref.confirmedAt)}核对</p>${typeof valuationSampleMeta==='function'?`<div class="valuation-evidence-meta valuation-sample-meta">${valuationSampleMeta({sample:item},ref.confirmedAt)}</div>`:''}${detailCard?detailCard(item,{sold:true,detail:ref.detail}):''}${valuationConversionFormula(ref,task.category)}<table class="valuation-comparison-table"><thead><tr><th>属性</th><th>本件商品</th><th>已售出商品</th></tr></thead><tbody>${ref.comparison.map(r=>`<tr><th>${esc(r.label)}</th><td>${esc(r.target)}</td><td>${esc(r.sample)}</td></tr>`).join('')}</tbody></table></article>`;}).join('')}</div></section>`;
}

/* Valuation samples and caches are independent of normal results and change notifications. */
const materialPriceState={loading:false,record:null,error:''};
const materialStages=new Map();
function materialDay(){return new Date(Date.now()+8*3600000).toISOString().slice(0,10);}
function loadMaterialStage(serverId,family,roleIds){
 const day=materialDay(),current=materialPriceState.record;
 const entry=current?.day===day&&current.servers.find(s=>String(s.serverId)===serverId);
 if(entry?.complete||entry?.readyFamilies?.includes(family))return;
 const key=[day,serverId,family].join(':');
 if(materialStages.has(key))return materialStages.get(key);
 const work=(async()=>{
  const response=await fetch('/api/material-prices',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({serverId,family,roleIds})});
  const result=await response.json();
  if(!response.ok)throw Error(result.message||'材料报价加载失败');
  if(!Array.isArray(result.servers)||!Array.isArray(result.materials))throw Error('材料报价返回格式无效');
  const previous=materialPriceState.record;
  if(!previous||result.day>previous.day||result.day===previous.day&&(result.revision||0)>=(previous.revision||0)){
   const prior=previous?.day===result.day?previous:null;
   const servers=(prior?.servers||[]).filter(s=>String(s.serverId)!==serverId).concat(result.servers.filter(s=>String(s.serverId)===serverId));
   const errors=(prior?.errors||[]).filter(e=>String(e.serverId)!==serverId).concat(result.errors||[]);
   materialPriceState.record={...result,servers,errors};
  }
  if(result.errors?.length)throw Error(result.errors[0].message);
 })().catch(error=>{
  if(/登录状态已失效|登录已过期|登录超时/.test(error.message))void loadRoles();
  throw error;
 }).finally(()=>{
  materialStages.delete(key);materialPriceState.loading=materialStages.size>0;
  if(page==='materials')render();else updateActivityStatus();
 });
 materialStages.set(key,work);materialPriceState.loading=true;
 if(page==='materials')render();else updateActivityStatus();
 return work;
}
async function loadMaterialPrices(task,signal,{boundRolesOnly=false,roleId}={}){
 const boundIds=new Set(state.tasks.map(t=>t.roleId));
 const eligibleRoles=availableRoles.filter(role=>(!boundRolesOnly||boundIds.has(role.id))&&(!roleId||role.id===roleId));
 const servers=loggedMaterialServers(eligibleRoles);
 const buyer=task&&eligibleRoles.find(role=>role.id===task.roleId&&!role.collectionOnly);
 const ids=task?(buyer?.server?.id?[String(buyer.server.id)]:[]):servers.map(s=>s.id);
 if(!ids.length)return materialPriceState.record;
 // The server also selects an account when several roles share a quote book.
 // Keep automatic requests within the task-bound accounts on that server.
 const allowedByServer=new Map();
 if(boundRolesOnly||roleId||task&&boundIds.has(task.roleId)){
  for(const role of eligibleRoles){
   if(role.collectionOnly||!role.server?.id||!boundIds.has(role.id))continue;
   const id=String(role.server.id);
   if(!allowedByServer.has(id))allowedByServer.set(id,[]);
   allowedByServer.get(id).push(role.id);
  }
 }
 const required=task&&EquipmentValuation.VALUATION_MATERIALS[task.category];
 const current=materialPriceState.record;
 const local=current?.day===materialDay()&&current.servers.find(s=>String(s.serverId)===ids[0]);
 if(required&&local&&(local.complete||required.every(f=>local.readyFamilies?.includes(f))))return current;
 const stages=EquipmentValuation.MATERIAL_FAMILIES;
 const last=required?stages.indexOf(required.at(-1)):stages.length-1;
 const failures=new Map();
 materialPriceState.error='';
 for(const family of stages.slice(0,last+1)){
  for(const id of ids){
   signal?.throwIfAborted();
   if(!id||failures.has(id))continue;
   try{await EquipmentValuation.waitForMaterial(loadMaterialStage(id,family,allowedByServer.get(id)),signal);}
   catch(error){
    if(task)throw error;
    failures.set(id,error.message);
   }
  }
 }
 signal?.throwIfAborted();
 if(failures.size){
  materialPriceState.error=[...failures].filter(([id,message])=>!materialPriceState.record?.errors?.some(e=>String(e.serverId)===id&&e.message===message))
   .map(([id,message])=>(servers.find(s=>s.id===id)?.name||id)+'：'+message).join('；');
  if(page==='materials')render();
 }
 return materialPriceState.record;
}
let selectedMaterialServer='',materialGradeBand='5-10',materialFamily='gem',materialPriceSaving=false;
function loggedMaterialServers(roles=availableRoles){return [...new Map(roles.filter(role=>!role.collectionOnly&&role.server?.id).map(role=>[String(role.server.id),{id:String(role.server.id),name:role.server.name||String(role.server.id)}])).values()];}
function materialSourceLabel(price){return !price?'暂无报价':price.source==='group'?'同组补价 · '+(price.basisMaterialName||''):price.source==='custom'?'用户定价 · 已固定':price.source==='market'?'今日时价':price.missingMarketFallback?'计算所得 · 当日缺价换算':price.floorAdjusted?'计算所得 · 门槛修正':'计算所得';}
function materialPricesView(){
 const record=materialPriceState.record,servers=loggedMaterialServers(),selected=servers.find(server=>server.id===selectedMaterialServer)||servers[0];
 const entry=(record?.servers||[]).find(row=>String(row.serverId)===selected?.id&&row.day===materialDay()),band=materialFamily==='point'?[1]:materialFamily==='clock'?[1,2,3,4,5,6,7,8]:materialGradeBand==='1-4'?[1,2,3,4]:materialGradeBand==='11-20'?Array.from({length:materialFamily==='gem'?10:5},(_,i)=>11+i):EquipmentValuation.MARKET_GRADES;
 const materials=EquipmentValuation.MATERIALS.filter(material=>material.family===materialFamily);
 return `<section class="panel material-prices-panel"><h2>材料价格</h2><p class="setting-help">宝石、星辉石、五色灵尘、精魄灵石 5～10 段是当天时价；精魄灵石按属性分类；点化石只查询计价技能的单颗价格，不累计等级。钟灵石优先查询 6 级，缺货或触及最低价时补查其他等级，其余按新版合成比例计算。钟灵石缺价时，烈火燎原／参天古木、金石之坚／波浪滔天／水来土掩分别取同组最低有效报价补缺；已有报价不替换。钟灵石仅计当前等级一颗，指定特性全等级计价，其余 4 级起计价。受 10 元最低上架价影响的低段，按最低等级高于 10 元的时价反推并标为计算所得。修改后标为“用户定价”，仅固定该服务器、该宝石、该等级，不再每日更新。</p>${materialPriceState.loading?'<p role="status">正在分批加载当日材料报价，各品类在所需报价就绪后开始估价。</p>':''}${materialPriceState.error?`<p class="error">${esc(materialPriceState.error)}</p>`:''}${(record?.errors||[]).filter(error=>servers.some(server=>server.id===String(error.serverId))).map(error=>`<p class="error">${esc(valuationServerName(error.serverId))}：${esc(error.message)}</p>`).join('')}${servers.length?`<div id="material-server-tabs" class="material-server-tabs" role="tablist" aria-label="材料价格服务器">${servers.map(server=>`<button role="tab" aria-selected="${server.id===selected.id}" data-material-server="${esc(server.id)}">${esc(server.name)}</button>`).join('')}</div><div id="material-price-toolbar" class="material-price-toolbar"><label>材料 <select id="material-family" data-material-family>${[['gem','宝石'],['starlight','星辉石'],['clock','钟灵石'],['dust','五色灵尘'],['jingpo','精魄灵石'],['point','点化石']].map(([id,label])=>`<option value="${id}" ${materialFamily===id?'selected':''}>${label}</option>`).join('')}</select></label><div class="material-grade-tabs" aria-label="材料等级">${(['clock','point'].includes(materialFamily)?[]:['1-4','5-10','11-20']).map(id=>`<button data-material-band="${id}" aria-pressed="${materialGradeBand===id}">${id==='11-20'&&materialFamily!=='gem'?'11～15':id.replace('-','～')} 段</button>`).join('')}</div><span>${esc(materialDay())} · 元/颗</span></div><div id="material-table-scroll" class="material-table-scroll"><table class="material-price-table"><thead><tr><th scope="col">材料</th>${band.map(grade=>`<th scope="col">${materialFamily==='point'?'单颗价格':grade+' 段'}</th>`).join('')}</tr></thead><tbody>${materials.map(material=>`<tr data-run-key="material:${esc(material.id)}"><th scope="row">${esc(material.name)}</th>${band.map(grade=>{if(material.family!=='gem'&&grade>15)return '<td>—</td>';const price=EquipmentValuation.resolveMaterialPrice(material,grade,entry);return `<td><button class="material-price-cell ${price?.source==='custom'?'custom':''}" data-material-edit="${esc(material.id)}" data-material-grade="${grade}" data-material-server-id="${esc(selected.id)}" aria-label="修改${esc(selected.name)}${esc(material.name)}${material.family==='point'?'单颗':grade+'段'}价格"><strong>${price?valuationAmount(price.priceCents):'—'}</strong><small>${!price&&entry?.quotes[material.id]?.[grade]?.priceCents<=1000?'门槛价 · 缺少基准':materialSourceLabel(price)}</small>${price?.source==='computed'?`<small>基于 ${price.basisGrade} 段${price.basisSource==='custom'?'用户定价':''}</small>`:''}</button></td>`;}).join('')}</tr>`).join('')}</tbody></table></div>`:'<p class="setting-help">暂无可用于材料报价的角色，请先添加搜索角色。</p>'}</section>`;
}
function materialsView(){return heading('材料价格','')+materialPricesView();}
function openMaterialPriceEditor(serverId,materialId,grade){
 const server=loggedMaterialServers().find(row=>row.id===serverId),material=EquipmentValuation.MATERIALS.find(row=>row.id===materialId);if(!server||!material)return;
 const entry=materialPriceState.record?.servers?.find(row=>String(row.serverId)===serverId),price=EquipmentValuation.resolveMaterialPrice(material,grade,entry);
 openModal(`<div class="modal-head"><h2 id="dialog-title">${esc(material.name)}${material.family==='point'?'':' · '+grade+' 段'}</h2><button class="icon-button" data-action="close" aria-label="关闭">${icon('close')}</button></div><form id="material-price-form"><input type="hidden" name="serverId" value="${esc(serverId)}"><input type="hidden" name="materialId" value="${esc(materialId)}"><input type="hidden" name="grade" value="${grade}"><p>${esc(server.name)} · ${materialSourceLabel(price)}</p><label class="valuation-field"><span>单颗价格（元）</span><input name="price" type="number" min="0.01" max="1000000000" step="0.01" required value="${price?(price.priceCents/100).toFixed(2):''}"></label><p class="setting-help">保存后固定使用你的价格，不再随每日时价更新。可随时恢复自动定价。</p><p id="material-price-error" class="error" role="alert"></p><div class="modal-actions">${price?.source==='custom'?'<button type="button" class="button secondary" data-material-reset>恢复自动定价</button>':''}<button type="submit" class="button primary">保存用户定价</button></div></form>`);
}
async function saveMaterialPrice(fields){
 if(materialPriceSaving)return;materialPriceSaving=true;
 try{const response=await fetch('/api/material-prices/custom',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(fields)}),result=await response.json();if(!response.ok)throw Error(result.message||'材料价格保存失败');materialPriceState.record=result;if(typeof invalidateRoleCarriedMaterials==='function')invalidateRoleCarriedMaterials();for(const task of state.tasks.filter(task=>['装备','灵饰','上古玉魄','召唤兽装备'].includes(task.category)&&task.valuationEnabled))clearEquipmentEstimate(task.id);closeModal();render();toast(fields.reset?'已恢复自动定价，下次估价生效':'已保存用户定价，该等级不再每日更新；下次估价生效');if(fields.reset)void loadMaterialPrices().catch(()=>{});return result;}
 finally{materialPriceSaving=false;}
}
document.addEventListener('click',event=>{const button=event.target.closest('button');if(!button)return;if(button.dataset.materialServer!==undefined){selectedMaterialServer=button.dataset.materialServer;render();}else if(button.dataset.materialBand){materialGradeBand=button.dataset.materialBand;render();}else if(button.dataset.materialEdit){openMaterialPriceEditor(button.dataset.materialServerId,button.dataset.materialEdit,Number(button.dataset.materialGrade));}else if(button.hasAttribute?.('data-material-reset')){const fields=Object.fromEntries(new FormData(document.querySelector('#material-price-form')));void saveMaterialPrice({...fields,reset:true}).catch(error=>{document.querySelector('#material-price-error').textContent=error.message;});}});
document.addEventListener('change',event=>{if(event.target.dataset.materialFamily!==undefined&&['gem','starlight','dust','clock','jingpo','point'].includes(event.target.value)){materialFamily=event.target.value;render();}});
document.addEventListener('submit',event=>{if(event.target.id!=='material-price-form')return;event.preventDefault();void saveMaterialPrice(Object.fromEntries(new FormData(event.target))).catch(error=>{document.querySelector('#material-price-error').textContent=error.message;});});
function equipmentValuationRules(task){return task.category==='召唤兽装备'?PetEquipmentValuation:task.category==='上古玉魄'?YupoValuation:task.category==='灵饰'?LingshiValuation:EquipmentValuation;}
function equipmentValuationSkipReason(task,item){return task.category==='装备'?EquipmentValuation.skipReason(item):equipmentValuationRules(task).reason(item);}
function equipmentValuationEndpoint(task){return task.category==='召唤兽装备'?'/api/pet-equipment-valuation':task.category==='上古玉魄'?'/api/yupo-valuation':task.category==='灵饰'?'/api/lingshi-valuation':'/api/equipment-valuation';}
const equipmentEstimateRecords=new Map();
const equipmentEstimateStorage=(()=>{let opening;async function operation(mode,work){if(typeof indexedDB==='undefined')return null;if(!opening)opening=new Promise((resolve,reject)=>{const r=indexedDB.open('cbg-equipment-valuations',1);r.onupgradeneeded=()=>r.result.createObjectStore('tasks',{keyPath:'taskId'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const db=await opening;return new Promise((resolve,reject)=>{const tx=db.transaction('tasks',mode),r=work(tx.objectStore('tasks'));tx.oncomplete=()=>resolve(r?.result??null);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('估价存储失败'));});}return {get:id=>operation('readonly',s=>s.get(id)),put:row=>operation('readwrite',s=>s.put(row)),remove:id=>operation('readwrite',s=>s.delete(id))};})();
function equipmentEstimateBaseSignature(task){return JSON.stringify([EquipmentValuation.COMPARISON_VERSION,task.resultRevision||'',task.roleId,task.category,task.servers,task.category==='召唤兽装备'?[PetEquipmentValuation.VERSION,task.petEquipmentFilters]:task.category==='上古玉魄'?[YupoValuation.VERSION,task.yupoFilters]:task.category==='灵饰'?[LingshiValuation.VERSION,task.lingshiFilters]:task.equipmentFilters,task.valuationEnabled===true,valuationSettings]);}
function equipmentEstimateSignature(task){return JSON.stringify(['buyer-server-gems-live-v16-dual-openings-necklace-up2',equipmentEstimateBaseSignature(task),materialDay(),materialPriceState.record?.revision||0]);}
function valuationConnectionLost(error){return error?.code==='VALUATION_CONNECTION_LOST'||/network\s?error|failed to fetch|load failed|network request failed|network connection was lost|connection reset|fetch failed|terminated/i.test(String(error?.message||error||''));}
function valuationConnectionMessage(){return '估价连接已中断，可能是本地服务重启或网络断开。已完成的估价和搜索结果已保留，可继续估价。';}
async function loadEquipmentEstimates(){if(typeof loadRoleEstimates==='function')await loadRoleEstimates();for(const task of state.tasks.filter(t=>['装备','灵饰','上古玉魄','召唤兽装备'].includes(t.category)&&t.valuationEnabled)){try{const existing=equipmentEstimateRecords.get(task.id);if(existing?.running||existing?.signature===equipmentEstimateSignature(task))continue;const record=await equipmentEstimateStorage.get(task.id);const current=equipmentEstimateRecords.get(task.id);if(current?.running||current?.signature===equipmentEstimateSignature(task))continue;if(record?.signature===equipmentEstimateSignature(task))equipmentEstimateRecords.set(task.id,{...record,...(valuationConnectionLost(record.error)?{error:valuationConnectionMessage(),resumable:true}:{}),restored:true});}catch(error){toast('估价结果读取失败：'+error.message);}}for(const task of state.tasks){const record=equipmentEstimateRecords.get(task.id);if(record?.signature===equipmentEstimateSignature(task)&&!record.running&&record.secondaryReview?.version!==ValuationReview.VERSION)finalizeTaskValuationReview(task,record);}render();}
function preserveTaskValuationCaches(previous,task){
 const retain=(store,before,after)=>{const record=store.get(task.id);if(!record||record.signature!==before)return;
  const next={...record,signature:after,running:false,bindingChanged:true,sourceRoleId:record.sourceRoleId||previous.roleId,...(record.running?{resumable:false,error:'已更换绑定角色，本轮估价已停止，已完成结果保留'}:{})};store.set(task.id,next);void equipmentEstimateStorage.put(next).catch(error=>toast('估价缓存保存失败：'+error.message));
 };
 retain(equipmentEstimateRecords,equipmentEstimateSignature(previous),equipmentEstimateSignature(task));
 if(typeof roleEstimateRecords!=='undefined')retain(roleEstimateRecords,roleEstimateSignature(previous),roleEstimateSignature(task));
}
function clearEquipmentEstimate(id){if(typeof clearRoleEstimate==='function')clearRoleEstimate(id);equipmentEstimateRecords.delete(id);void equipmentEstimateStorage.remove(id).catch(error=>toast('旧估价结果清除失败：'+error.message));}
function equipmentEstimateOptions(task){
 if(task.category==='角色'&&typeof roleEstimateOptions==='function')return roleEstimateOptions(task);
 if(!['装备','灵饰','上古玉魄','召唤兽装备'].includes(task.category))return '';
 const field=name=>`data-valuation-task="${esc(task.id)}" data-valuation-field="${name}"`,locked=busy.has(task.id);
 const run=state.taskRuns?.[task.id];
 return `<div class="equipment-estimate-options"><label class="task-start-option"><span><strong>${esc(task.category)}估价</strong><small>按挂牌价选择跨服或指定服务器采样，取有相近报价或超过 7 天挂牌依据的最低折算价 ×95%；同参数每 3 小时采样一次。</small></span><input type="checkbox" ${field('valuationEnabled')} role="switch" aria-label="${esc(task.category)}估价" ${task.valuationEnabled?'checked':''} ${locked?'disabled':''}></label><p class="valuation-task-status">估价耗时单独计算，下次搜索倒计时从估价结束后开始。${run?.valuationRunning?`<br><strong>估价中 · 已耗时 <span data-valuation-duration="${esc(task.id)}">${RunLogs.duration(Date.now()-run.valuationStartedAt)}</span></strong>`:Number.isFinite(run?.valuationDurationMs)?`<br>上次估价耗时 ${RunLogs.duration(run.valuationDurationMs)}`:''}</p>${locked?'<p class="valuation-task-status">本次搜索及估价结束后可调整开关。</p>':''}</div>`;
}
function setTaskValuationOption(id,field,enabled){
 const task=state.tasks.find(t=>t.id===id);
 if(!task||!['装备','角色','灵饰','上古玉魄'].includes(task.category)||field!=='valuationEnabled')throw Error('装备估价任务无效');
 if(busy.has(id))throw Error('请先停止本次搜索，再修改估价开关');
 const next={...task,valuationEnabled:enabled===true};delete next.fullServerValuation;
 if((task.valuationEnabled===true)===(next.valuationEnabled===true))return;
 const tasks=state.tasks.map(t=>t.id===id?next:t);persist(tasks);state.tasks=tasks;clearEquipmentEstimate(id);render();
 if(task.category==='角色'&&next.valuationEnabled){if(state.taskRuns?.[id])void revalueRoleResults(id);render();if(typeof EquipmentDisclosure==='object')EquipmentDisclosure.refreshRoleViewport?.();}
 toast(next.valuationEnabled?(task.category==='角色'?'角色估价已开启':'估价设置已保存，下一次搜索生效'):task.category+'估价已关闭');
}
document.addEventListener('change',event=>{
 const input=event.target;
 if(input.dataset?.valuationTask){try{setTaskValuationOption(input.dataset.valuationTask,input.dataset.valuationField,input.checked);}catch(error){input.checked=state.tasks.find(t=>t.id===input.dataset.valuationTask)?.[input.dataset.valuationField]===true;toast(error.message);render();}return;}
});
function valuationAmount(cents){return '¥ '+(Number(cents)/100).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});}
function valuationServerName(serverId,known=[]){
 const candidates=[...known,...(typeof availableRoles==='undefined'?[]:availableRoles.map(role=>role.server))];
 const names=candidates.filter(Boolean).map(server=>({id:server.serverId??server.id,name:server.serverId!==undefined?server.server:server.name}));
 const explicit=names.find(server=>String(server.id)===String(serverId)&&String(server.name||'').trim())?.name;if(explicit)return explicit;
 const aliases=[...new Set((typeof serverList==='undefined'?[]:serverList).filter(s=>String(s.id)===String(serverId)).map(s=>s.name).filter(Boolean))];return aliases.length===1?aliases[0]:'未知服务器';
}
function equipmentCanRefresh(result){return result?.refreshEligible===true&&typeof result.refreshToken==='string'&&Date.now()<result.nextFullAt;}
function equipmentValuationRow(taskId,itemId,currentItem,{skipReview=false}={}){
 const task=valuationTaskById(taskId),record=equipmentEstimateRecords.get(taskId);if(!task?.valuationEnabled||record?.signature!==equipmentEstimateSignature(task))return null;
 for(const result of record.results||[]){const row=result.items?.find(row=>row.target.id===itemId);if(row){
  const latest=currentItem||state.taskRuns?.[taskId]?.items?.find(item=>item.id===itemId),target=latest?{...row.target,...latest,valuationMeta:{...row.target.valuationMeta,...latest.valuationMeta}}:row.target;
  if(target.kind==='sword'&&EquipmentValuation.skipReason(target)||!target.attributeValuation&&target.price<50)return {task,result,row:{...row,target,skipped:true,estimateCents:null,sampleEstimateCents:null,marketReferenceCents:null,error:target.kind==='sword'?EquipmentValuation.skipReason(target):'挂牌价低于50元，不估价'}};
  // Stored estimates and streamed results can outlive a price update or cross
  // the fifth-day boundary. Always apply the current target cap at display time.
  const asking=EquipmentValuation.targetAskingCents(target),upper=row.superiorListing;
  const listingUpperCents=row.listingUpperCents!=null&&asking!=null&&upper&&
   upper.upperCents<asking&&Math.round(upper.sample.price*100)<asking&&
   EquipmentValuation.listingDiscount(upper.sample.valuationMeta).remainingDays!==0?row.listingUpperCents:null;
  const ordinary=row.supportedPriceCents!=null?Math.round(row.supportedPriceCents*.95):row.sampleEstimateCents??row.estimateCents;
  const pricing=EquipmentValuation.suggestedPrice(target,ordinary==null?null:Math.min(ordinary,listingUpperCents??Infinity));
  const latestRow={...row,target,listingUpperCents,superiorListing:upper&&listingUpperCents==null?{...upper,evidenceRole:'superior-comparison'}:upper,...pricing,calculatedEstimateCents:pricing.estimateCents,marketReferenceCents:row.sampleEstimateCents??null,attributeFocus:EquipmentValuation.attributeFocus(target)};const priced=typeof withSoldValuation==='function'?withSoldValuation(task,latestRow):latestRow;
  const review=!skipReview&&!record.running&&record.secondaryReview?.version===ValuationReview.VERSION?record.secondaryReview.items?.[itemId]:null;
  return {task,result,row:review?ValuationReview.apply(priced,review,id=>equipmentValuationRow(taskId,id,undefined,{skipReview:true})?.row):priced};
 }}return null;
}
function finalizeTaskValuationReview(task,record){
 if(!record||record.error||record.running||!record.results?.length)return;
 const rows=record.results.flatMap(result=>(result.items||[]).map(row=>equipmentValuationRow(task.id,row.target.id,undefined,{skipReview:true})?.row).filter(Boolean));
 record.secondaryReview=ValuationReview.review(rows,task,valuationSettings);
}
function valuationReviewSummary(row){
 const r=row.secondaryReview;if(!r)return '';
 if(r.status==='conflict')return '同任务价格上下界冲突，仅展示对比';
 const bounds=r.lowerCents!=null&&r.upperCents!=null?valuationAmount(r.lowerCents)+'～'+valuationAmount(r.upperCents):r.lowerCents!=null?'不低于 '+valuationAmount(r.lowerCents):'不高于 '+valuationAmount(r.upperCents);
 return '同任务复核：'+bounds+(r.status==='bounded'?'':r.status==='wide'?' · 区间过宽，仅供对比':' · 仅有单侧依据');
}
function valuationReviewEvidenceHtml(row,task,detailCard){
 const r=row.secondaryReview;if(!r)return '';
 const refs=[...new Map([r.lower,r.upper].filter(Boolean).map(ref=>[ref.id,ref])).values()];
 return `<section class="valuation-task-review"><h3>同任务二次复核</h3><p class="valuation-mean-formula">${esc(valuationReviewSummary(row))}</p>${r.status==='bounded'?`<p>复核参考价 ${valuationAmount(r.estimateCents)}${row.originalEstimateCents!=null?' · 原粗略估价 '+valuationAmount(row.originalEstimateCents):''}</p>`:''}<div class="valuation-evidence-grid">${refs.map(ref=>`<article class="valuation-evidence-sample"><header><strong>${esc(ref.name)}</strong><span>${esc(ref.server||'')}</span><button type="button" data-valuation-task-id="${esc(task.id)}" data-valuation-evidence="${esc(ref.id)}">查看估价</button></header><p>${ref.sourcePrecise?'精确估价':'参考估价'} ${valuationAmount(ref.sourceEstimateCents)} · 换算到本件 ${valuationAmount(ref.priceCents)}</p><p>${r.lower?.id===ref.id?'价格下界':''}${r.lower?.id===ref.id&&r.upper?.id===ref.id?'；':''}${r.upper?.id===ref.id?'价格上界':''}</p>${detailCard?detailCard(equipmentValuationRow(task.id,ref.id,undefined,{skipReview:true})?.row.target):''}<table class="valuation-comparison-table"><thead><tr><th>属性</th><th>本件商品</th><th>对比商品</th></tr></thead><tbody>${ref.comparison.map(c=>`<tr><th>${esc(c.label)}</th><td>${esc(c.target)}</td><td>${esc(c.anchor)}</td></tr>`).join('')}</tbody></table></article>`).join('')}</div></section>`;
}
function valuationSampleRequirement(row){return row?.requiredSampleCount||EquipmentValuation.sampleRequirement(row?.target);}
function equipmentPremiumQuote(row){
 // Sort and display use the same final price after the subject's age cap.
 row=EquipmentValuation.enforceRoughValidity(row);const estimateCents=row?.estimateCents;
 return row&&!row.skipped&&Number.isFinite(estimateCents)&&estimateCents>0?{estimateCents,rough:!row.precise&&(row.rough===true||Number.isFinite(row.count)&&row.count<valuationSampleRequirement(row))}:null;
}
function equipmentPremiumLabel(item,row){
 if(typeof resultSortFor!=='function'||resultSortFor({taskId:item.taskId,items:[item]}).by!=='premium')return '';const quote=equipmentPremiumQuote(row);if(!quote||!Number.isFinite(item.price)||item.price<=0)return '';
 const rate=Math.round((Math.round(item.price*100)-quote.estimateCents)/quote.estimateCents*1000)/10;
 return `<span title="（标价 − 参考估价）÷ 参考估价">溢价率 ${rate>0?'+':''}${(rate||0).toFixed(1)}%</span>`;
}
function equipmentInlineValuation(item){
 if(item.kind==='role'&&typeof roleInlineValuation==='function')return roleInlineValuation(item);
 if(!['sword','lingshi','yupo','pet-equipment'].includes(item.kind))return '';const found=equipmentValuationRow(item.taskId,item.id,item),task=valuationTaskById(item.taskId);if(!task?.valuationEnabled)return '';if(item.kind==='sword'&&EquipmentValuation.isRoleExclusive(item))return '<span class="listing-estimate-pending">角色专用装备，不估价</span>';if(!item.attributeValuation&&item.price<50)return '<span class="listing-estimate-pending">低于50元，不估价</span>';
 if(!found)return '<span class="listing-estimate-pending">估价待生成</span>';
 const {row,result}=found,price=row.estimateCents;if(row.secondaryReview?.comparisonOnly)return `<div class="listing-estimate"><strong class="is-rough">仅有对比依据</strong><span>${esc(valuationReviewSummary(row))}</span><button type="button" data-valuation-evidence="${esc(item.id)}" data-valuation-task-id="${esc(item.taskId)}">查看对比</button></div>`;if(row.insufficientSamples)return `<div class="listing-estimate"><strong class="is-unestimated">样本不足</strong><span>${row.count||0} 件样本 · 粗略估价偏差过大</span><button type="button" data-valuation-evidence="${esc(item.id)}" data-valuation-task-id="${esc(item.taskId)}">估价依据</button></div>`;if(row.skipped)return `<div class="listing-estimate"><span>${esc(row.error||'不估价')}</span></div>`;
 return `<div class="listing-estimate" data-change-key="estimate:${esc(item.id)}"><strong class="${price==null?'is-unestimated':row.rough?'is-rough':''}">${price===null||price===undefined?'暂无估价':(row.precise?'精确估价 ':row.secondaryReview?.status==='bounded'?'复核参考价 ':row.cappedByListing?'参考估价 ':row.degraded?'降级估价 ':row.rough?'粗略估价 ':'参考估价 ')+valuationAmount(price)}</strong>${equipmentPremiumLabel(item,row)}${row.secondaryReview?`<span>${esc(valuationReviewSummary(row))}</span>`:''}${row.missingCrossFeeCount?'<span class="valuation-rough-warning">样本不足，已补入缺少跨服费的商品</span>':''}${price!=null&&item.kind==='sword'&&EquipmentValuation.isMixedGems(row.target||item)?`<span class="valuation-rough-warning">${esc(EquipmentValuation.mixedGemWarning(row.target||item))}</span>`:''}${row.rough&&price!=null?'<span class="valuation-rough-warning" title="样本不足或依据有限，参考价可能偏高或偏低，可能把正常价格误判为便宜或偏贵；请核对估价依据">粗略估价可能偏高或偏低，请核对样本</span>':''}${row.supportBasis==='target-price'?'<span>低价基准与本件挂牌价相差≤10%</span>':''}${row.belowComparableAsk?'<span>低于同类在售价格</span>':''}${row.supportBasis==='listing-age'?`<span>${row.supportCount?row.supportCount+' 件相近报价 · ':''}挂牌超过 7 天</span>`:''}${row.supportCount>=(row.requiredSupportCount||((row.availableCount??row.count)<5?1:2))?`<span>另有 ${row.supportCount} 件相近报价佐证</span>`:''}${price==null&&result?.complete===false?'<span class="valuation-rough-warning">采样未完成，请查看估价依据</span>':''}${price==null&&row.count?'<span>缺少报价佐证</span>':''}<span>${row.count||0} 件样本${row.count<valuationSampleRequirement(row)?' · 不足 '+valuationSampleRequirement(row)+' 件':''}${row.degraded?' · 忽略 '+esc((row.ignoredEffects||[]).map(id=>EquipmentValuation.IMPORTANT_EFFECTS[id]).join('、')):''}</span><button type="button" data-valuation-evidence="${esc(item.id)}" data-valuation-task-id="${esc(item.taskId)}">估价依据</button></div>`;
}
function equipmentEstimateView(task){
 if(task.category==='角色'&&typeof roleEstimateView==='function')return roleEstimateView(task);
 if(!['装备','灵饰','上古玉魄','召唤兽装备'].includes(task.category))return '';const record=equipmentEstimateRecords.get(task.id),valid=record?.signature===equipmentEstimateSignature(task);
 return `<section class="panel equipment-valuation-panel"><div class="valuation-panel-heading"><h2>${esc(task.category)}估价${task.valuationEnabled?'':'未开启'}</h2><button type="button" class="text-button" data-valuation-category="${task.category==='召唤兽装备'?'petEquipment':task.category==='上古玉魄'?'yupo':task.category==='灵饰'?'lingshi':'equipment'}" data-page="valuation-settings">估价设置</button></div>${!task.valuationEnabled?'<p>在任务列表开启估价后，参考价直接显示在商品列表中。</p>':`<p>${valid&&record.running?`正在采样第 ${record.index||1} / ${record.total||1} 组${record.groupName?' · '+esc(record.groupName):''}…${record.stage?'<br>'+esc(record.stage):''}`:'估价与依据显示在每件商品旁。按商品实际附加属性组合和品类容差匹配，取有佐证的最低折算价 ×95%。5000元及以上采3件、需另1件佐证；其他商品采5件、需另2件佐证，不足5件时需另1件。佐证价差不超过20%；超过7天的挂牌依据仍可使用。'}</p>${valid&&record.bindingChanged?'<p class="setting-help">已保留更换角色前的估价；材料与跨服信息将在下次搜索估价时按新角色更新。</p>':''}${valid&&record.running?`<button type="button" class="button secondary" data-action="cancel-search" data-task-id="${esc(task.id)}">停止估价采样</button>`:''}${valid&&record.error?`<p class="error" role="alert">${esc(record.error)}</p>`:''}${valid&&!record.running&&(record.resumable||valuationConnectionLost(record.error))?`<button type="button" class="button secondary" data-valuation-resume="${esc(task.id)}" ${busy.has(task.id)?'disabled':''}>继续估价</button>`:''}${valid?(record.results||[]).filter(equipmentCanRefresh).map(r=>`<p class="valuation-warning">${esc(r.group.name)}${task.category==='上古玉魄'?'':' · '+r.group.level+'级'}：新商品的参数未被缓存充分覆盖，样本尚未达到采样目标。<button type="button" class="button secondary" data-valuation-refresh="${esc(r.group.kindId+':'+r.group.level)}" data-valuation-task-id="${esc(task.id)}" ${busy.has(task.id)?'disabled':''}>更新全服样本</button></p>`).join(''):''}`}</section>`;
}
function valuationFormulaNumber(cents){return (Number(cents)/100).toLocaleString('zh-CN',{maximumFractionDigits:2});}
function valuationEvidenceRole(ref){
 if(ref.evidenceRole==='aged-anchor')return `定价基准 · ${ref.priceSupportCount||0} 件相近报价 · 挂牌超过 7 天`;
 return {'superior-cap':'属性完全占优 · 挂牌上限参考','superior-comparison':'属性完全占优 · 仅作对照','target-price-anchor':'定价基准 · 折算价与本件挂牌价相差不超过10%',anchor:'定价基准',support:'价格佐证',isolated:'孤立低价 · 挂牌时长不足或未知，待观察','sparse-anchor':'样本不足 5 件 · 最低折算价基准',comparison:'对照报价'}[ref.evidenceRole]||'';
}
function valuationSampleMeta(ref,at=Date.now()){
 const sample=ref.sample,collect=String(sample.collectCount??''),count=/^\d+$/.test(collect)?collect:'未提供';
 const recorded=ref.listingDays??sample.adjustments?.listingDays,days=Number.isFinite(recorded)?recorded:EquipmentValuation.listingDiscount(sample.valuationMeta,at).listingDays;
 const hours=Number.isFinite(days)?Math.max(0,Math.floor(days*24+1e-6)):null;
 const age=hours===null?'挂牌时间 未提供':hours===0?'已挂牌 不足1小时':'已挂牌 '+(hours>=24?Math.floor(hours/24)+'天':'')+(hours%24?hours%24+'小时':'');
 return `<span>收藏 ${esc(count)}</span><span>${esc(age)}</span>`;
}
function valuationSnapshot(item,category){
 if(!item.description)return '';
 return EquipmentDisclosure.renderDetail({name:item.name,category,styledDescription:item.description,sections:[]});
}
function valuationDetailSlot(item,index,preview=''){
 return `<div class="valuation-detail-card" data-valuation-sample-index="${index}" data-detail-eid="${esc(item.detailEid||'')}">${preview||'<div class="valuation-detail-skeleton" role="status">正在加载详情…</div>'}</div>`;
}
function valuationConversionFormula(ref,category){
 const sample=ref.sample,a=sample.adjustments||{},p=ref.converted,number=valuationFormulaNumber;
 const gem=({'灵饰':'星辉石','上古玉魄':'五色灵尘','召唤兽装备':'精魄灵石'})[category]||'宝石';
 const extra=category==='召唤兽装备'?'点化石':'钟灵石';
 const amounts=(entries,sign)=>entries.filter(([,cents])=>cents>0).map(([label,cents])=>` ${sign} ${label} ${number(cents)}`).join('');
 const percent=factor=>Number((factor*100).toFixed(2))+'%';
 let base=number(ref.priceCents??Math.round(sample.price*100));
 if(a.timeFactor!=null&&a.timeFactor!==1)base+=' × '+percent(a.timeFactor);
 base+=amounts([[gem,a.gemCents],['开孔',a.holeCents],[extra,a.clockCents]],'−');
 if(a.repairFactor!=null&&a.repairFactor!==1)base='('+base+') ÷ '+percent(a.repairFactor);
 let total=number(p.baseCents);
 if(p.repairFactor!=null&&p.repairFactor!==1)total+=' × '+percent(p.repairFactor);
 total+=amounts([['开孔',p.holeCents],[gem,p.gem.valueCents],[extra,p.clockCents||p.pointCents]],'+');
 const equation=(expression,result)=>expression===number(result)?number(result):expression+' = '+number(result);
 return `<div class="valuation-sample-formula"><span class="valuation-formula-label">白板</span><span>${equation(base,p.baseCents)}${a.gemCapped?'<small>样本材料已封顶</small>':''}</span><span class="valuation-formula-label">换算</span><span>${equation(total,p.totalCents)}${p.gem.capped?'<small>本件材料已封顶</small>':''}</span></div>`;
}
function valuationSampleCard(ref,index,task,anchorSupportCount=0){
 const p=ref.converted;
 return `<article class="valuation-evidence-sample"><header><strong>样本 ${index+1}</strong><span>${esc(valuationServerName(ref.sample.serverId,[ref.sample,...(task.servers||[])]))}</span>${ProductActions.render({...ref.sample,taskId:task.id})}</header>${ref.evidenceRole?`<div class="valuation-downgrade-note">${valuationEvidenceRole({...ref,priceSupportCount:ref.priceSupportCount??anchorSupportCount})}</div>`:''}${ref.equivalentSuit?`<div class="valuation-downgrade-note">同组属性套 · ${esc(EquipmentValuation.importantSuits(ref.sample).map(suit=>suit.name).join('、'))}</div>`:''}${ref.ignoredEffects?.length?`<div class="valuation-downgrade-note">忽略${esc(ref.ignoredEffects.map(id=>EquipmentValuation.IMPORTANT_EFFECTS[id]).join('、'))}</div>`:''}<div class="valuation-sample-prices"><span>挂牌 ${valuationAmount(Math.round(ref.sample.price*100))}</span><strong>换算 ${valuationAmount(p.totalCents)}</strong></div><div class="valuation-evidence-meta valuation-sample-meta" data-valuation-sample-meta>${valuationSampleMeta(ref)}</div>${valuationDetailSlot(ref.sample,index)}${ref.comparison.length?`<table class="valuation-comparison-table" aria-label="本件商品与参考样本属性对照"><thead><tr><th scope="col">属性</th><th scope="col">本件商品</th><th scope="col">参考样本</th></tr></thead><tbody>${ref.comparison.map(r=>`<tr><th scope="row">${esc(r.label)}${r.preferred?'<small>重点</small>':''}</th><td>${esc(r.target)}</td><td>${esc(r.sample)}</td></tr>`).join('')}</tbody></table>`:''}${valuationConversionFormula(ref,task.category)}</article>`;
}
async function loadValuationSampleCards(modal,task,references,retryIndex){
 if(!modal||typeof EquipmentDisclosure==='undefined'||typeof EquipmentDisclosure.loadDetail!=='function')return;
 for(const [index,ref] of references.entries()){
  if(retryIndex!==undefined&&index!==retryIndex)continue;
  if(!modal.isConnected)return;const node=modal.querySelector('[data-valuation-sample-index="'+index+'"]');if(!node)continue;
  if(!ref.sample.detailEid){node.innerHTML=valuationSnapshot(ref.sample,task.category)||'商品详情未保存';continue;}
  try{
   const detail=await EquipmentDisclosure.loadDetail({roleId:task.roleId,serverId:ref.sample.serverId,eid:ref.sample.detailEid});
   if(!modal.isConnected||node.isConnected===false)return;
   node.innerHTML=EquipmentDisclosure.renderDetail(detail);
   const collect=detail.listing?.collect_num,meta=node.closest?.('.valuation-evidence-sample')?.querySelector('[data-valuation-sample-meta]');
   if(meta&&/^\d+$/.test(String(collect??'')))meta.innerHTML=valuationSampleMeta({...ref,sample:{...ref.sample,collectCount:collect}});
  }catch(error){
   if(!modal.isConnected||node.isConnected===false)return;
   node.innerHTML=valuationSnapshot(ref.sample,task.category)+`<div class="valuation-detail-error" role="alert">${esc(error.message)}<button type="button" data-valuation-detail-retry="${index}">重试详情</button></div>`;
   if(/验证|MIBAO_AUTH|OTP_AUTH|ACCOUNT_RESTRICTED|频繁|登录/.test(error.message)){
    for(const pending of modal.querySelectorAll('.valuation-detail-skeleton')){
     const slot=pending.closest('[data-valuation-sample-index]');
     pending.innerHTML=`<button type="button" data-valuation-detail-retry="${Number(slot.dataset.valuationSampleIndex)}">验证后重试详情</button>`;
    }
    return;
   }
  }
 }
}
function valuationFocusNote(row){
 if(row.target?.kind==='pet-equipment'){const risk=PetEquipmentValuation.risk(row.target);return `<div class="valuation-formula-legend">精魄灵石 ${valuationAmount(row.spiritCents||0)} · 点化石 ${valuationAmount(row.pointCents||0)}${risk?`<p class="${risk.tone==='danger'?'is-unestimated':'is-rough'}">${esc(risk.message)}</p>`:''}</div>`;}
 if(row.target?.kind==='yupo')return `<div class="valuation-formula-legend">按灵尘加成前属性比对 · 五色灵尘 ${valuationAmount(row.dustCents||0)}</div>`;
 if(row.target?.kind==='lingshi')return `<div class="valuation-formula-legend">按精炼前属性比对${row.matchTier?' · 样本不足，补充法系组别':''}${row.starCents!=null?' · 星辉石 '+valuationAmount(row.starCents):''}${row.clockQuote?.source==='group'?' · 同组补价：'+esc(row.clockQuote.basisMaterialName):''}${row.clockStone?' · '+esc(row.clockStone.name)+' '+row.clockStone.grade+'级 '+(row.clockCents?valuationAmount(row.clockCents):'不计价'):''}</div>`;
 const original=row.attributeFocus,focus=row.physicalPowerTotal&&original?{...original,keys:original.keys.filter(k=>k!=='power')}:original;if(row.physicalPowerTotal)return `<div class="valuation-formula-legend">总伤计入力量 × 0.67${focus?.keys.length?'<br>侧重 '+focus.keys.map(k=>({dex:'敏捷',magic:'魔力',physique:'体质',endurance:'耐力'})[k]||k).join('、')+'：单项及总和最多低于本件 1 点':''}</div>`;if(!focus||focus.category==='none'||!EquipmentValuation.actualAdditionKeys(row.target).length)return '';
 const names={power:'力量',magic:'魔力',dex:'敏捷',physique:'体质',endurance:'耐力'};
 return `<div class="valuation-formula-legend">${focus.keys.length?'侧重 '+focus.keys.map(key=>names[key]).join('、')+'：样本单项及总和最多低于本件 1 点':'附加属性平级比较'}<br>${esc(focus.reason)}</div>`;
}
function valuationSupportedFormula(row){
 if(row.secondaryReview)return '';
 if(row.insufficientSamples)return `<p class="valuation-warning">${esc(row.insufficientReason)}</p>`;
 const required=row.requiredSupportCount||((row.availableCount??row.count)<5?1:2);
 if(row.estimateCents==null)return row.lowestPriceCents!=null?`<p class="valuation-warning">最低折算报价 ${valuationAmount(row.lowestPriceCents)} · 缺少${required}件相近报价佐证，且无超过 7 天的挂牌依据</p>`:'';
 const formula=row.supportedPriceCents!=null?`${valuationAmount(row.supportedPriceCents)} × 95% = ${valuationAmount(Math.round(row.supportedPriceCents*.95))}`:valuationAmount(row.sampleEstimateCents??row.estimateCents);
 return `<div class="valuation-mean-formula" aria-label="参考价公式">${row.supportedPriceCents!=null?(row.supportBasis==='target-price'?'与本件挂牌价相近的最低折算价':row.supportBasis==='listing-age'?'最低参考折算价':'有佐证的最低折算价'):'样本估价'} ${formula}</div>${row.supportBasis==='listing-age'?`<p class="valuation-warning">${row.supportCount||0} 件相近报价 · 已挂牌超过 7 天</p>`:''}${row.isolatedLowCents!=null?`<p class="valuation-warning">孤立低价 ${valuationAmount(row.isolatedLowCents)} · 挂牌时长不足或未知，待观察</p>`:''}`;
}
function valuationListingFormula(row){
 if(row.secondaryReview)return '';
 if(row.estimateCents==null)return '';
 if(row.belowComparableAsk)return '<p class="valuation-warning">低于同类在售价格</p>';
 if(row.priceCapCents==null||row.sampleEstimateCents==null||row.priceCapCents>=row.sampleEstimateCents)return '';
 const percent=Number((row.targetListing.timeFactor*100).toFixed(2));
 return `<div class="valuation-mean-formula" aria-label="时长限价公式">建议价 = min(样本估价 ${valuationAmount(row.sampleEstimateCents)}, 本件挂牌 ${valuationAmount(Math.round(row.target.price*100))} × ${percent}%) = <strong>${valuationAmount(Math.min(row.priceCapCents,row.sampleEstimateCents))}</strong></div>`;
}
function openEquipmentValuationEvidence(taskId,itemId){
 const found=equipmentValuationRow(taskId,itemId);if(!found)return;const {task,result,row}=found,references=[...(row.references||[]),...(row.superiorListing?[row.superiorListing]:[])];
 const detailRefs=[...references];
 function detailCard(item,{sold=false,detail}={}){
  if(!item)return '';
  if(detail?.styledDescription)return `<div class="valuation-detail-card">${EquipmentDisclosure.renderDetail({...detail,sections:[]})}</div>`;
  if(item.description&&(sold||!item.detailEid))return `<div class="valuation-detail-card">${valuationSnapshot(item,task.category)}</div>`;
  return valuationDetailSlot(item,detailRefs.push({sample:item})-1,valuationSnapshot(item,task.category));
 }
 const traits=row.traits||{effects:[],skills:[]},names=[...traits.effects.map(id=>EquipmentValuation.IMPORTANT_EFFECTS[id]),...traits.skills.map(id=>EquipmentValuation.IMPORTANT_SKILLS[id]),...EquipmentValuation.importantSuits(row.target).map(suit=>'套装·'+suit.name)];
 openModal(`<div class="modal-head"><h2 id="dialog-title">${esc(row.target.name)} · 估价依据</h2><button class="icon-button" data-action="close" aria-label="关闭">${icon('close')}</button></div><div class="valuation-evidence-total"><div><span>${row.precise?'精确估价':row.secondaryReview?.comparisonOnly?'同任务对比':row.secondaryReview?.status==='bounded'?'复核参考价':row.degraded?'降级估价':row.rough?'粗略估价':'参考估价'}</span><strong>${row.insufficientSamples?'样本不足':row.secondaryReview?.comparisonOnly?'仅有对比依据':row.estimateCents==null?'暂无估价':valuationAmount(row.estimateCents)}</strong></div><span>${row.count||0} 件样本${row.count<valuationSampleRequirement(row)?' · 不足 '+valuationSampleRequirement(row)+' 件':''}</span></div>${valuationReviewEvidenceHtml(row,task,detailCard)}${typeof soldValuationEvidenceHtml==='function'?soldValuationEvidenceHtml(row,task,detailCard):''}${row.samplingMode==='ranked'?'<p class="valuation-evidence-meta">指定服务器采样</p>':''}${valuationFocusNote(row)}${row.missingCrossFeeCount?`<p class="valuation-warning">样本不足，补入 ${row.missingCrossFeeCount} 件缺少跨服费的匹配商品，区服年限未确认。</p>`:''}${EquipmentValuation.isMixedGems(row.target)?`<p class="valuation-warning">${esc(EquipmentValuation.mixedGemWarning(row.target))}</p>`:''}${valuationSupportedFormula(row)}${row.listingUpperCents!=null?`<p>更优在售样本 · 按本件配置换算，上限 ${valuationAmount(row.listingUpperCents)}</p>`:''}${valuationListingFormula(row)}${row.degraded?`<div class="valuation-downgrade-note">无精确样本 · 忽略${esc((row.ignoredEffects||[]).map(id=>EquipmentValuation.IMPORTANT_EFFECTS[id]).join('、'))}</div>`:''}<div class="valuation-evidence-meta"><span>${names.length?esc(names.join(' · ')):''}</span><span>${dateTime(result.sampledAt||result.at)}${result.cached?' · 缓存':''}</span></div>${row.error?`<p class="valuation-warning">${esc(row.error)}</p>`:''}${(result.warnings||[]).map(w=>`<p class="valuation-warning">${esc(w)}</p>`).join('')}${row.refreshEligible&&equipmentCanRefresh(result)?`<button type="button" class="button secondary" data-valuation-refresh="${esc(result.group.kindId+':'+result.group.level)}" data-valuation-task-id="${esc(task.id)}" ${busy.has(task.id)?'disabled':''}>更新全服样本</button>`:''}${Object.entries(row.targetQuotes||{}).length?`<div class="valuation-gem-quotes">${Object.entries(row.targetQuotes).map(([id,q])=>`<span>${esc(EquipmentValuation.GEM_TYPES[id]?.name||id)} ${q.grade}级 · ${valuationAmount(q.priceCents)}/颗 · ${q.source==='custom'?'用户定价':q.source==='computed'?'计算所得':'今日时价'} · ${esc(valuationServerName(q.serverId,[q.source,row.target,...(task.servers||[])]))}</span>`).join('')}</div>`:''}<div class="valuation-evidence-grid">${references.map((ref,index)=>valuationSampleCard(ref,index,task,row.supportCount)).join('')}</div>`,'valuation-evidence-modal');
 const modal=document.querySelector('.valuation-evidence-modal');if(modal){modal.valuationEvidence={task,references:detailRefs};void loadValuationSampleCards(modal,task,detailRefs);}
}
document.addEventListener('click',event=>{
 const button=event.target.closest('button');if(!button)return;
 if(button.dataset.valuationDetailRetry!==undefined){const modal=button.closest('.valuation-evidence-modal'),data=modal?.valuationEvidence;if(data)void loadValuationSampleCards(modal,data.task,data.references,Number(button.dataset.valuationDetailRetry));return;}
 if(button.dataset.valuationEvidence!==undefined){event.preventDefault();event.stopPropagation();openEquipmentValuationEvidence(button.dataset.valuationTaskId,button.dataset.valuationEvidence);}
 if(button.dataset.valuationResume){event.preventDefault();event.stopPropagation();void resumeEquipmentValuation(button.dataset.valuationResume);return;}
 if(button.dataset.valuationRefresh){event.preventDefault();event.stopPropagation();void refreshEquipmentValuation(button.dataset.valuationTaskId,button.dataset.valuationRefresh);}
});
async function refreshEquipmentValuation(taskId,groupKey){
 if(typeof linkValuationState==='object'&&linkValuationState.task?.id===taskId){const r=equipmentEstimateRecords.get(taskId)?.results?.find(r=>r.group.kindId+':'+r.group.level===groupKey);if(!linkValuationState.running&&equipmentCanRefresh(r)){closeModal();await (linkValuationState.task.valuationSource==='attributes'?estimateAttributes({refreshToken:r.refreshToken}):estimateListingLink({url:linkValuationState.url,roleId:linkValuationState.task.roleId},{refreshToken:r.refreshToken}));}else toast('当前无需更新全服样本');return;}
 const task=state.tasks.find(t=>t.id===taskId),record=equipmentEstimateRecords.get(taskId),result=record?.results.find(r=>r.group.kindId+':'+r.group.level===groupKey);
 if(!task||!record||busy.has(taskId)||record.signature!==equipmentEstimateSignature(task)||!equipmentCanRefresh(result)){toast('当前无需更新全服样本');return;}
 const run=state.taskRuns[taskId];if(!run){toast('请先执行一次普通搜索');return;}
 const controller=new AbortController();busy.add(taskId);searchControllers.set(taskId,controller);closeModal();
 try{await runEquipmentValuation(task,run,controller.signal,{refreshGroup:groupKey,refreshToken:result.refreshToken});}finally{busy.delete(taskId);if(searchControllers.get(taskId)===controller)searchControllers.delete(taskId);render();}
}
async function resumeEquipmentValuation(taskId){
 const task=state.tasks.find(t=>t.id===taskId),record=equipmentEstimateRecords.get(taskId),run=state.taskRuns?.[taskId];
 if(!task||!run||busy.has(taskId)||record?.running||record?.signature!==equipmentEstimateSignature(task)||!(record.resumable||valuationConnectionLost(record.error))){toast('当前无需继续估价');return;}
 const controller=new AbortController();busy.add(taskId);searchControllers.set(taskId,controller);
 try{await runEquipmentValuation(task,run,controller.signal,{resume:true});}finally{busy.delete(taskId);if(searchControllers.get(taskId)===controller)searchControllers.delete(taskId);render();}
}
function assertEquipmentValuationVersion(result){if(result?.version!==undefined&&result.version!==EquipmentValuation.COMPARISON_VERSION)throw Object.assign(Error('估价规则已更新，请重启应用或本地服务后再估价。'),{code:'VALUATION_RULES_OUTDATED'});}
async function readEquipmentValuationResponse(response,onProgress,signal){
 if(!response.ok||!response.body?.getReader||!response.headers?.get('content-type')?.includes('application/x-ndjson')){const result=await response.json();if(response.ok)assertEquipmentValuationVersion(result);return result;}
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',result;
 function line(source){if(!source.trim())return;const event=JSON.parse(source);if(event.type==='progress'){assertEquipmentValuationVersion(event.result);onProgress(event.result);}else if(event.type==='result'){assertEquipmentValuationVersion(event.result);result=event.result;}else if(event.type==='error')throw Object.assign(Error(event.message||'估价未完成'),{logs:event.logs});}
 try{for(;;){signal.throwIfAborted();const chunk=await reader.read();buffer+=decoder.decode(chunk.value,{stream:!chunk.done});let end;while((end=buffer.indexOf('\n'))>=0){line(buffer.slice(0,end));buffer=buffer.slice(end+1);}if(chunk.done)break;}line(buffer);if(!result)throw Object.assign(Error(valuationConnectionMessage()),{code:'VALUATION_CONNECTION_LOST'});return result;}catch(error){try{await reader.cancel?.();}catch{}throw error;}finally{reader.releaseLock();}
}
async function runEquipmentValuation(task,run,signal,{refreshGroup,refreshToken,resume=false}={}){
 if(task.category==='角色'&&typeof runRoleValuation==='function')return runRoleValuation(task,run,signal);
 if(!['装备','灵饰','上古玉魄','召唤兽装备'].includes(task.category)||!task.valuationEnabled)return;
 let signature=equipmentEstimateSignature(task);const baseSignature=equipmentEstimateBaseSignature(task),record={taskId:task.id,signature,at:Date.now(),running:true,results:refreshGroup||resume?[...(equipmentEstimateRecords.get(task.id)?.results||[])]:[],error:'',total:0,index:0};equipmentEstimateRecords.set(task.id,record);run.valuationRunning=true;run.valuationStartedAt=record.at;render();
 const active=()=>!run.retired&&equipmentEstimateRecords.get(task.id)===record&&state.tasks.some(t=>t.id===task.id&&equipmentEstimateSignature(t)===signature);
 try{
  await loadMaterialPrices(task,signal);signal.throwIfAborted();if(equipmentEstimateRecords.get(task.id)!==record||!state.tasks.some(t=>t.id===task.id&&equipmentEstimateBaseSignature(t)===baseSignature))return;signature=equipmentEstimateSignature(task);record.signature=signature;if(!active())return;
  if(valuationSettingsError)throw Error('请先修复全局装备估价设置：'+valuationSettingsError);
  const groups=equipmentValuationRules(task).groups(task,run.currentItems||run.items||[]);if(!groups.length)throw Error('没有可估价的装备分组，请限定装备类型和等级');const batches=groups.map(group=>({group,rows:(run.currentItems||run.items||[]).filter(item=>String(item.equipmentKindId)===String(group.kindId)&&Number(item.level)===group.level)})).filter(batch=>batch.rows.length&&(!refreshGroup||batch.group.kindId+':'+batch.group.level===refreshGroup));if(!batches.length)throw Error('本次搜索没有可估价的装备商品');record.total=batches.length;
  for(const [index,{group,rows}] of batches.entries()){
   signal.throwIfAborted();if(!active())return;record.index=index+1;record.groupName=(group.level?group.level+'级 ':'')+group.name;record.stage='';render();
   const seedRows=(run.currentItems||run.items||[]).map(item=>Object.fromEntries(['id','detailEid','orderSn','collected','collectCount','serverId','server','area','name','type','kind','equipmentKindId','level','price','priceDisplay','icon','valuationMeta','attributes','added','specialSkills','specialEffects','suits','description','lingshiMeta','yupoMeta','petEquipmentMeta'].filter(k=>item[k]!==undefined).map(k=>[k,item[k]])));
   const response=await fetch(equipmentValuationEndpoint(task),{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify({task,group,seedRows,taskItemCount:(run.currentItems||run.items||[]).length,settings:valuationSettings,...(refreshToken?{refreshToken}:{})}),signal});
   const result=await readEquipmentValuationResponse(response,partial=>{if(!active())return;if(partial.stage)record.stage=partial.stage;if(partial.progress)record.progress=partial.progress;const previous=record.results.find(r=>r.group.kindId===group.kindId&&r.group.level===group.level),items=new Map((previous?.items||[]).map(row=>[row.target.id,row]));for(const row of partial.items||[])items.set(row.target.id,row);record.results=record.results.filter(r=>r!==previous);record.results.push({...partial,items:[...items.values()]});renderBackground();},signal);if(!active())return;
   for(const log of result.logs||[])state.requestLogs.unshift({type:'request',runId:run.runId,taskId:task.id,roleId:task.roleId,name:task.name,at:log.at,url:log.url,message:'估价 · '+log.message});state.requestLogs=state.requestLogs.slice(0,500);
   if(!response.ok)throw Error(result.message||'装备估价未完成');record.results=record.results.filter(r=>r.group.kindId!==group.kindId||r.group.level!==group.level);record.results.push(result);render();
  }
 }catch(error){if(active()){record.resumable=!signal.aborted&&valuationConnectionLost(error);record.error=signal.aborted?'估价已停止，正常搜索结果已保留':record.resumable?valuationConnectionMessage():error.message;if(record.resumable){state.requestLogs.unshift({type:'request',runId:run.runId,taskId:task.id,roleId:task.roleId,name:task.name,at:Date.now(),message:'估价连接中断：'+error.message});state.requestLogs=state.requestLogs.slice(0,500);}if(/验证码|MIBAO_AUTH|OTP_AUTH|ACCOUNT_RESTRICTED/.test(error.message)){for(const peer of state.tasks.filter(t=>t.roleId===task.roleId)){peer.lastError=error.message;peer.nextRunAt=null;}void loadRoles();}}}
 finally{record.finishedAt=Date.now();record.durationMs=record.finishedAt-record.at;run.valuationDurationMs=record.durationMs;run.valuationRunning=false;record.running=false;if(active()){if(!signal.aborted)finalizeTaskValuationReview(task,record);try{await equipmentEstimateStorage.put({...record,running:false});}catch(error){record.error+=' 估价结果未能保存：'+error.message;}valuationFinishedNotice(task,`${signal.aborted?'估价已停止':record.error?'估价结束':'估价完成'}，耗时 ${RunLogs.duration(record.durationMs)}${task.enabled?'；下次搜索倒计时从现在开始。':'。'}`);render();}}
}

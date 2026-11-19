/* Link estimates live outside saved tasks and their search/change history. */
const linkValuationState={mode:'link',attributeCategory:'装备',attributeDrafts:{},url:'',roleId:'',running:false,error:'',stage:'',task:null,run:null,detail:null,controller:null};
function valuationTaskById(id){return state.tasks.find(t=>t.id===id)||(typeof roleCarriedTasks!=='undefined'?roleCarriedTasks.get(id):null)||(linkValuationState.task?.id===id?linkValuationState.task:null);}
function valuationRunById(id){return state.taskRuns?.[id]||(linkValuationState.task?.id===id?linkValuationState.run:null);}
function valuationSettingsPage(){return `<div class="valuation-subnav"><button type="button" class="text-button" data-page="valuation">${icon('arrow')} 返回估价</button></div>`+valuationSettingsView();}
function linkValuationView(){
 if(linkValuationState.mode==='attributes')return attributeValuationView();
 const s=linkValuationState,roles=(availableRoles||[]).filter(role=>!role.collectionOnly),task=s.task,item=s.run?.items?.[0];
 const card=item&&task.valuationSource!=='attributes'?`<section class="panel link-valuation-result"><div class="link-valuation-result-head"><div><h2>${esc(item.name)} <small>${task.category==='上古玉魄'?'':esc(item.level)+'级 · '}${esc(task.category)}</small></h2><p>${esc([item.area,item.server].filter(Boolean).join(' · '))} <strong>挂牌 ${valuationAmount(Math.round(item.price*100))}</strong></p></div>${ProductActions.render(item)}</div>${task.category==='角色'?roleInlineValuation(item):equipmentInlineValuation(item)}<details class="link-valuation-detail"><summary>商品详情</summary><div data-link-item-detail="${esc(item.id)}">${EquipmentDisclosure.renderDetail(s.detail)}</div></details></section>`:'';
 return heading('估价','',`<button type="button" class="button secondary" data-page="valuation-settings">估价设置</button>`)+attributeValuationTabs()+`<section class="panel link-valuation-panel"><form id="link-valuation-form"><label class="link-valuation-url"><span>藏宝阁商品详情链接</span><input type="url" name="url" value="${esc(s.url)}" required placeholder="粘贴装备、灵饰、上古玉魄、召唤兽装备或角色的藏宝阁详情链接" ${s.running?'disabled':''}></label><div class="link-valuation-controls"><button type="submit" class="button primary" ${s.running||!roles.length?'disabled':''}>${s.running?'估价中…':'开始估价'}</button>${s.running?'<button type="button" class="button secondary" data-link-valuation-cancel>停止</button>':''}</div><p class="setting-help">支持装备、灵饰、上古玉魄、召唤兽装备和角色。角色读取详情后直接估价；装备、灵饰和上古玉魄沿用全服样本及折价规则，自动使用可用的已登录角色；优先使用商品同服角色。法系武器对比初伤，物理武器对比初总伤。</p>${!roles.length?'<button type="button" class="text-button" data-page="roles">登录角色</button>':''}${s.stage?`<p class="setting-help" role="status">${esc(s.stage)}</p>`:''}${s.error?`<p class="error" role="alert">${esc(s.error)}</p>${/验证|MIBAO_AUTH|OTP_AUTH|登录|会话/.test(s.error)?'<button type="button" class="text-button" data-page="roles">前往角色管理处理验证</button>':''}`:''}</form></section>${card}`;
}
async function estimateListingLink(fields,{refreshToken}={}){
 const s=linkValuationState;if(s.running)return;
 s.url=String(fields.url||'').trim();s.error='';
 let identity;try{identity=LinkValuation.parseLink(s.url);const usable=availableRoles.filter(r=>!r.collectionOnly&&(!r.status||r.status==='ready')&&!r.requestQueue?.blocked);const role=usable.find(r=>refreshToken&&r.id===s.task?.roleId)||usable.find(r=>String(r.server?.id)===identity.serverId)||usable[0];if(!role&&availableRoles.length&&!availableRoles.some(r=>!r.collectionOnly))throw Error('仅收藏角色不能用于估价，请添加搜索角色');if(!role)throw Error(availableRoles.length?'没有可用角色会话，请前往角色管理完成登录或验证':'请先登录角色');s.roleId=role.id;}catch(error){s.error=error.message;render();return;}
 const old=s.task;if(old){equipmentEstimateRecords.delete(old.id);roleEstimateRecords.delete(old.id);}
 const controller=new AbortController();s.controller=controller;s.running=true;s.stage='正在读取商品详情…';s.task=null;s.run=null;s.detail=null;render();
 try{
  const detail=await EquipmentDisclosure.loadDetail({roleId:s.roleId,...identity});controller.signal.throwIfAborted();
  if(!['装备','角色','灵饰','上古玉魄','召唤兽装备'].includes(detail.category))throw Error('目前支持装备、灵饰、上古玉魄、召唤兽装备和角色估价');
  const task={id:'link-estimate:'+crypto.randomUUID(),name:'链接估价',valuationSource:'link',category:detail.category,roleId:s.roleId,valuationEnabled:true,servers:[],equipmentFilters:{},roleFilters:{},lingshiFilters:{},yupoFilters:{},petEquipmentFilters:{}};
  const item=LinkValuation.item(detail,identity,{taskId:task.id,config:autoSearchConfig||{},serverName:valuationServerName(identity.serverId)});
  task.equipmentFilters=detail.category==='装备'?LinkValuation.filters(item):{};s.task=task;s.run={items:[item]};s.detail=detail;
  if(detail.category==='角色'){
   if(!detail.roleInfo?.valuationData)throw Error('角色详情未提供估价数据');
   const data=detail.roleInfo.valuationData,row={targetId:item.id,name:item.name,serverId:item.serverId,serverName:item.server,detailLoaded:true,data,reportDetails:RoleValuationImage.snapshot(detail,item),result:RoleValuation.evaluate(data,{},roleValuationSettings)};
   roleEstimateRecords.set(task.id,{signature:roleEstimateSignature(task),items:[row]});s.stage='角色估价完成';
  }else{
   if(equipmentValuationSkipReason(task,item)){equipmentEstimateRecords.set(task.id,{signature:equipmentEstimateSignature(task),results:[{group:{kindId:item.equipmentKindId,level:Number(item.level)},items:[{target:item,count:0,skipped:true,estimateCents:null,error:equipmentValuationSkipReason(task,item)}]}]});s.stage=equipmentValuationSkipReason(task,item);return;}
   if(valuationSettingsError)throw Error(valuationSettingsError);
   s.stage='正在等待本服材料报价…';render();await loadMaterialPrices(task,controller.signal);controller.signal.throwIfAborted();
   const group=equipmentValuationRules(task).groups(task,[item])[0];if(!group)throw Error('当前装备类型或等级不支持估价');
   s.stage='正在全服查找相近样本… · 宝石按'+(availableRoles.find(r=>r.id===task.roleId)?.server?.name||'绑定角色所在服')+'材料价格计价';const record={signature:equipmentEstimateSignature(task),results:[],running:true};equipmentEstimateRecords.set(task.id,record);render();
   const response=await fetch(equipmentValuationEndpoint(task),{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify({task,group,seedRows:[item],settings:valuationSettings,...(refreshToken?{refreshToken}:{})}),signal:controller.signal});
   const result=await readEquipmentValuationResponse(response,partial=>{record.results=[partial];render();},controller.signal);controller.signal.throwIfAborted();
   if(!response.ok)throw Error(result.message||task.category+'估价失败');record.results=[result];record.running=false;
   s.stage=result.items?.[0]?.estimateCents!=null?task.category+'估价完成':'估价结束，暂无可用参考价';
   if(result.items?.[0]?.error)s.error=result.items[0].error;else if(result.warnings?.length)s.error=result.warnings.join('；');
  }
 }catch(error){s.error=controller.signal.aborted?'估价已停止':error.message;s.stage='';}
 finally{s.running=false;s.controller=null;if(s.task){const record=equipmentEstimateRecords.get(s.task.id);if(record)record.running=false;}render();}
}
document.addEventListener('submit',event=>{if(event.target.id!=='link-valuation-form')return;event.preventDefault();void estimateListingLink(Object.fromEntries(new FormData(event.target)));});
document.addEventListener('input',event=>{if(event.target.closest?.('#link-valuation-form')&&event.target.name==='url')linkValuationState.url=event.target.value;});

document.addEventListener('click',event=>{if(event.target.closest('[data-link-valuation-cancel]'))linkValuationState.controller?.abort();});

function attributeValuationTabs(){return `<div class="valuation-input-tabs" role="tablist" aria-label="估价方式">${[['link','链接估价'],['attributes','输入属性估价']].map(([id,name])=>`<button type="button" role="tab" aria-selected="${linkValuationState.mode===id}" class="equipment-chip ${linkValuationState.mode===id?'selected':''}" data-valuation-input-mode="${id}" ${linkValuationState.running?'disabled':''}>${name}</button>`).join('')}</div>`;}
function attributeDraft(){
 const s=linkValuationState,category=s.attributeCategory;
 return s.attributeDrafts[category]??=(category==='装备'?{category,kind:'14',level:120,basics:{},additions:[{},{}],gems:[],gemCounts:{},holeSets:[0,0],effects:[],skills:[],failures:0}:{category,kind:category==='灵饰'?'61':'61718',level:120,main:{},additions:[{},{},{}],grade:0,failures:0,clock:{},jadeEffects:{}});
}
function attributeSet(path,value){const d=attributeDraft(),keys=path.split('.');let at=d;for(const key of keys.slice(0,-1))at=at[key]??={};at[keys.at(-1)]=value;}
function attributeValuationView(){
 const s=linkValuationState,d=attributeDraft(),gear=d.category==='装备',jade=d.category==='上古玉魄',roles=availableRoles.filter(r=>!r.collectionOnly),servers=[...new Map(roles.map(r=>[String(r.server?.id),r.server])).values()].filter(Boolean);
 if(!d.serverId&&servers.length)d.serverId=String(servers[0].id);
 const get=path=>path.split('.').reduce((a,k)=>a?.[k],d),options=rows=>Array.isArray(rows)?rows.map(n=>Array.isArray(n)?n:[n,n]):Object.entries(rows);
 const select=(path,label,rows,{empty=true}={})=>`<label class="attribute-field"><span>${label}</span><select data-attribute-path="${path}" aria-label="${label}">${empty?'<option value="">请选择</option>':''}${options(rows).map(([value,name])=>`<option value="${esc(value)}" ${String(get(path)??'')===String(value)?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
 const input=(path,label,{min=0,max=100000,step=1,required=true}={})=>`<label class="attribute-field"><span>${label}</span><input type="number" min="${min}" max="${max}" step="${step}" value="${esc(get(path)??'')}" data-attribute-path="${path}" aria-label="${label}" ${required?'required':''}></label>`;
 const chips=(path,rows)=>`<div class="equipment-choices">${options(rows).map(([id,name])=>`<button type="button" class="equipment-chip ${(get(path)||[]).includes(String(id))?'selected':''}" data-attribute-toggle="${path}" data-attribute-value="${esc(id)}" aria-pressed="${(get(path)||[]).includes(String(id))}">${esc(name)}</button>`).join('')}</div>`;
 const section=(label,body)=>`<section class="attribute-section"><h3>${label}</h3>${body}</section>`,slot=(path,label,rows)=>`<div class="attribute-slot">${select(path+'.type',label,rows)}${input(path+'.value',label+'数值',{min:gear?-1000:0,max:100000,required:!!get(path+'.type')})}</div>`;
 const kinds=gear?LinkValuation.EQUIPMENT_KINDS:jade?{'61718':'上古玉魄·阳','61717':'上古玉魄·阴'}:LinkValuation.ORNAMENT_KINDS;
 let body=section(gear?'部位与等级':jade?'玉魄类型':'灵饰部位与等级',`<div class="attribute-fields">${select('kind','类型',kinds,{empty:false})}${jade?'':select('level','等级',(gear?Array.from({length:11},(_,i)=>60+10*i):[60,80,100,120,140,160]).map(n=>[n,n+'级']),{empty:false})}</div>`);
 if(gear){
  body+=section('初始属性',`<p class="setting-help">填写含熔炼、不含宝石的数值。</p><div class="attribute-fields">${LinkValuation.attributeBasics(d.category,d.kind).map(([key,label])=>input('basics.'+key,label,{min:1})).join('')}</div>`);
  if(!['17','58','19','20','21'].includes(d.kind))body+=section('附加属性',`<div class="attribute-slots">${[0,1].map(i=>slot('additions.'+i,'附加属性'+(i+1),LinkValuation.ADDITIONS)).join('')}</div>`);
  const effects=Object.fromEntries(Object.entries(EquipmentValuation.IMPORTANT_EFFECTS).filter(([id])=>(id!=='2'||[70,110,130].includes(Number(d.level)))&&(!['9','14'].includes(id)||Number(d.level)>=100)));
  body+=section('特效',chips('effects',effects))+section('特技',chips('skills',EquipmentValuation.IMPORTANT_SKILLS));
  const suits=Object.entries(EquipmentValuation.IMPORTANT_SUITS).filter(([,r])=>(!r.minLevel||Number(d.level)>=r.minLevel)&&(!r.excludeFemale||!['58','59'].includes(d.kind))).map(([id,r])=>[id,(r.source==='suit_transform_skills'?'变身术':r.source==='suit_append_skills'?'追加法术':'附加状态')+' · '+r.name]);body+=section('套装',select('suit','套装效果',suits));
  body+=section('宝石',chips('gems',Object.fromEntries(Object.entries(EquipmentValuation.GEM_TYPES).map(([id,g])=>[id,g.name])))+`<div class="attribute-fields">${d.gems.map(id=>input('gemCounts.'+id,EquipmentValuation.GEM_TYPES[id].name+'段数',{min:1,max:20})).join('')}</div>`);
  body+=section('开孔与修理失败',`<div class="attribute-fields">${input('holeSets.0','第一套开孔',{max:Number(d.level)<=60?2:Number(d.level)<=90?3:Number(d.level)<=120?4:5})}${input('holeSets.1','第二套开孔',{max:Number(d.level)<=60?2:Number(d.level)<=90?3:Number(d.level)<=120?4:5})}${select('failures','修理失败次数',[0,1,2,3].map(n=>[n,n+'次']),{empty:false})}</div>`);
 }else{
  const attrs=jade?Object.values(d.kind==='61718'?Yupo.config.minghun_attr_yang:Yupo.config.minghun_attr_yin).map(YupoValuation.canonical):LinkValuation.ORNAMENT_ADDED[['61','62'].includes(d.kind)?'front':'back'];
  const main=jade?attrs:LinkValuation.ORNAMENT_MAIN[d.kind];
  body+=section('主属性',`<p class="setting-help">填写${jade?'灵尘':'星辉石'}加成前的基础数值。</p>${slot('main','主属性词条',main)}`);
  body+=section('副属性',`${jade?'':'<p class="setting-help">按实际词条填写，未选择的位置不计入。</p>'}<div class="attribute-slots">${Array.from({length:jade?2:3},(_,i)=>slot('additions.'+i,'副属性'+(i+1),attrs)).join('')}</div>`);
  body+=section(jade?'灵尘':'精炼与修理失败',`<div class="attribute-fields">${input('grade',jade?'五色灵尘等级':'精炼等级',{max:15})}${jade?'':select('failures','修理失败次数',[0,1,2,3].map(n=>[n,n+'次']),{empty:false})}</div>`);
  if(jade)body+=section('先天特效',`<div class="attribute-fields">${[['spellChance','先天奇袭法术概率（%）'],['physicalMitigation','物伤化劲（%）'],['spellMitigation','法伤化劲（%）']].map(([key,label])=>input('jadeEffects.'+key,label,{max:100,step:0.1,required:false})).join('')}</div>`);
  else body+=section('钟灵石与特效',`<div class="attribute-fields">${select('clock.id','钟灵石',Lingshi.CLOCK_TYPES.map(m=>[m.id,m.name]))}${d.clock.id?input('clock.grade','钟灵石等级',{min:1,max:8}):''}<label class="attribute-field"><span>特效</span><input type="checkbox" data-attribute-path="superSimple" ${d.superSimple?'checked':''}> 超级简易</label></div>`);
 }
 const item=s.task?.valuationSource==='attributes'&&s.task.category===d.category?s.run?.items?.[0]:null;
 const card=item?`<section class="panel link-valuation-result"><h2>${esc(item.name)}${jade?'':' · '+esc(item.level)+'级'}</h2><p class="setting-help">${esc(item.server)}材料报价 · 输入属性估价</p>${equipmentInlineValuation(item)}${SimulatedItemImage.render(item)}<details class="link-valuation-detail"><summary>输入的属性</summary><div class="attribute-result-text">${esc(item.description)}</div></details></section>`:'';
 return heading('估价','',`<button type="button" class="button secondary" data-page="valuation-settings">估价设置</button>`)+attributeValuationTabs()+`<section class="panel link-valuation-panel attribute-valuation-panel"><div class="valuation-input-tabs" role="tablist" aria-label="商品品类">${['装备','灵饰','上古玉魄'].map(name=>`<button type="button" role="tab" class="equipment-chip ${d.category===name?'selected':''}" aria-selected="${d.category===name}" data-attribute-category="${name}" ${s.running?'disabled':''}>${name}</button>`).join('')}</div><form id="attribute-valuation-form"><fieldset ${s.running?'disabled':''}>${section('材料报价服务器',select('serverId','服务器',servers.map(r=>[r.id,r.name]),{empty:false}))}${body}</fieldset><div class="link-valuation-controls"><button type="submit" class="button primary" ${s.running||!roles.length?'disabled':''}>${s.running?'估价中…':'开始估价'}</button>${s.running?'<button type="button" class="button secondary" data-link-valuation-cancel>停止</button>':''}<button type="button" class="button secondary" data-simulated-preview ${s.running?'disabled':''}>预览属性图</button></div><p class="setting-help">按实际属性查找相近样本，不创建任务。没有挂牌价，不计算挂牌时长限价及溢价率。</p>${!roles.length?'<button type="button" class="text-button" data-page="roles">登录角色</button>':''}${s.stage?`<p role="status" class="setting-help">${esc(s.stage)}</p>`:''}${s.error?`<p class="error" role="alert">${esc(s.error)}</p>`:''}</form></section>${card}`;
}
async function estimateAttributes({refreshToken}={}){
 const s=linkValuationState;if(s.running)return;s.error='';s.stage='';
 const draft=attributeDraft(),roles=availableRoles.filter(r=>!r.collectionOnly&&(!r.status||r.status==='ready')&&!r.requestQueue?.blocked),role=roles.find(r=>String(r.server?.id)===String(draft.serverId))||(!draft.serverId?roles[0]:null);
 let item,task;try{if(!role)throw Error('没有可用角色会话，请前往角色管理完成登录或验证');task={id:'attribute-estimate:'+crypto.randomUUID(),name:'属性估价',valuationSource:'attributes',category:draft.category,roleId:role.id,valuationEnabled:true,servers:[],equipmentFilters:{},lingshiFilters:{},yupoFilters:{}};item=LinkValuation.attributeItem(draft,{taskId:task.id,serverId:role.server.id,serverName:role.server.name,id:task.id+':target'});if(task.category==='装备')task.equipmentFilters=LinkValuation.filters(item);const reason=equipmentValuationSkipReason(task,item);if(reason)throw Error(reason);}catch(e){s.error=e.message;render();return;}
 if(s.task){equipmentEstimateRecords.delete(s.task.id);roleEstimateRecords.delete(s.task.id);}const controller=new AbortController();s.controller=controller;s.running=true;s.roleId=role.id;s.task=task;s.run={items:[item]};s.detail=null;s.stage='正在准备材料报价…';render();
 try{
  if(valuationSettingsError)throw Error(valuationSettingsError);await loadMaterialPrices(task,controller.signal);controller.signal.throwIfAborted();
  const group=equipmentValuationRules(task).groups(task,[item])[0];if(!group)throw Error('当前属性无法生成估价范围');
  const record={signature:equipmentEstimateSignature(task),results:[],running:true};equipmentEstimateRecords.set(task.id,record);s.stage='正在查找相近样本…';render();
  const response=await fetch(equipmentValuationEndpoint(task),{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify({task,group,seedRows:[item],taskItemCount:1,settings:valuationSettings,...(refreshToken?{refreshToken}:{})}),signal:controller.signal});
  const result=await readEquipmentValuationResponse(response,partial=>{record.results=[partial];render();},controller.signal);controller.signal.throwIfAborted();if(!response.ok)throw Error(result.message||'估价失败');record.results=[result];record.running=false;s.stage=result.items?.[0]?.estimateCents!=null?'属性估价完成':'估价结束，暂无可用参考价';if(result.items?.[0]?.error)s.error=result.items[0].error;
 }catch(e){s.error=controller.signal.aborted?'估价已停止':e.message;s.stage='';}finally{s.running=false;s.controller=null;const record=equipmentEstimateRecords.get(task.id);if(record)record.running=false;render();}
}
document.addEventListener('click',event=>{
 const b=event.target.closest('button');if(!b||linkValuationState.running)return;
 if(b.dataset.valuationInputMode){linkValuationState.mode=b.dataset.valuationInputMode;linkValuationState.error='';linkValuationState.stage='';render();}
 if(b.dataset.attributeCategory){linkValuationState.attributeCategory=b.dataset.attributeCategory;linkValuationState.error='';linkValuationState.stage='';render();}
 if(b.dataset.attributeToggle){const d=attributeDraft(),key=b.dataset.attributeToggle,id=b.dataset.attributeValue,values=new Set(d[key]||[]);values.has(id)?values.delete(id):values.add(id);d[key]=[...values];render();}
});
for(const name of ['input','change'])document.addEventListener(name,event=>{
 const input=event.target,path=input.dataset?.attributePath;if(!path||linkValuationState.running)return;
 attributeSet(path,input.type==='checkbox'?input.checked:input.value);
 if(name==='change'&&(input.tagName==='SELECT'||input.type==='checkbox')){if(path==='kind'){const d=attributeDraft();d.basics={};d.main={};d.additions=[{},{},{}];d.effects=[];d.skills=[];d.suit='';}render();}
});
document.addEventListener('submit',event=>{if(event.target.id!=='attribute-valuation-form')return;event.preventDefault();void estimateAttributes();});

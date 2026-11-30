'use strict';
const {EventEmitter}=require('node:events');
const origins=new Set(['https://xyq.cbg.163.com','https://xyq-web.cbg.163.com']);
const {isMarketSearchType,isMaterialSearchType}=require('../search-params.js');
const transportFields=new Set(['callback','_','client_type','nweb','view_loc','exter','page_session_id']);
function resultPage(value,currentPage){
 const api=new URL(value),type=api.searchParams.get('search_type'),material=isMaterialSearchType(type);
 if(!origins.has(api.origin)||api.username||api.password||api.pathname!=='/cgi-bin/recommend.py'||!(material||isMarketSearchType(type)))throw Error('不支持的官网商品搜索');
 const page=new URL(material?'/web/equip/list':'/web/advance/search-result',api.origin);
 if(currentPage){
  const current=new URL(currentPage);
  if(origins.has(current.origin))page.host=current.host;
 }
 for(const [key,val] of api.searchParams)if(!transportFields.has(key))page.searchParams.append(key,val);
 if(material){
  const filters={search_type:type};
  for(const key of ['s_type','equip_level','skill_text']){
   const field=page.searchParams.get(key);
   if(field===null)continue;
   filters[key]=key==='skill_text'?field:Number(field);
   page.searchParams.delete(key);
  }
  if(type==='search_stone'){
   if(filters.s_type!==undefined)filters._$s_type2=filters.s_type;
   if(filters.equip_level!==undefined)filters._$equip_level2=filters.equip_level;
  }else if(type==='search_jl_stone'){
   if(filters.s_type!==undefined)filters._$s_type1=filters.s_type;
   if(filters.equip_level!==undefined)filters._$equip_level1=filters.equip_level;
  }else if(type==='wuselingchen_search'){
   if(filters.equip_level!==undefined)filters._$wuselingchegn_equip_level=filters.equip_level;
  }else{
   if(filters.s_type!==undefined)filters._$ss_type=filters.s_type;
   if(filters.s_type===50344&&filters.equip_level!==undefined)filters._$equip_level32=filters.equip_level;
  }
  page.searchParams.set('search_type','search_material');
  page.searchParams.set('filters',JSON.stringify(filters));
 }
 return page;
}
function mismatchedFields(plan,query){
 return [...plan].filter(([key,value])=>{
  if(query.get(key)===value)return false;
  if(key==='count'&&value==='15'&&!query.has(key))return false;
  if(key==='added_attr'&&value.split(',').sort().join(',')===(query.get(key)||'').split(',').sort().join(','))return false;
  return true;
 }).map(([key])=>key);
}
function matches(plan,query){return mismatchedFields(plan,query).length===0;}
// Observe only the official product-list reply in this window. Do not retain request headers or login traffic.
async function observeSearch(contents,{manual=true}={}){
 const client=contents.debugger,events=new EventEmitter(),requests=new Map();
 let latest=null,serial=0,pending=null,stopped=false,mainFrame;
 // A newly created hidden Electron window has no renderer until its first navigation.
 if(!contents.getURL())await contents.loadURL('about:blank');
 client.attach('1.3');
 function discard(){serial++;latest=null;pending=null;requests.clear();}
 function onMessage(_event,method,p){
  if(method==='Network.requestWillBeSent'){
   if(p.frameId!==mainFrame)return;
   if(!['XHR','Fetch','Script'].includes(p.type))return;
   let url,doc;try{url=new URL(p.request.url);doc=new URL(p.documentURL);}catch{return;}
   if(!origins.has(doc.origin)||!origins.has(url.origin)||url.pathname!=='/cgi-bin/recommend.py')return;
   const type=url.searchParams.get('search_type');
   const resultsPage=['/web/advance/search','/web/advance/search-result'].includes(doc.pathname)&&isMarketSearchType(type);
   const materialsPage=!manual&&doc.pathname==='/web/equip/list'&&isMaterialSearchType(type);
   if(!resultsPage&&!materialsPage)return;
   const query=new URLSearchParams(url.search);
   for(const field of transportFields)query.delete(field);
   const row={query,seq:++serial,status:0};latest=null;requests.set(p.requestId,row);
  }else if(method==='Network.responseReceived'){
   const row=requests.get(p.requestId);if(row)row.status=p.response.status;
  }else if(method==='Network.loadingFailed'){requests.delete(p.requestId);}
  else if(method==='Network.loadingFinished'){
   const row=requests.get(p.requestId);if(!row)return;requests.delete(p.requestId);
   if(row.seq!==serial)return;
   pending=(async()=>{
    if(p.encodedDataLength>3500000)throw Error('官网搜索结果过大');
    const data=await client.sendCommand('Network.getResponseBody',{requestId:p.requestId});
    const body=data.base64Encoded?Buffer.from(data.body,'base64').toString('utf8'):data.body;
    if(body.length>3000000)throw Error('官网搜索结果过大');
    let parsed;try{parsed=JSON.parse(body);}catch{}
    const success=row.status===200&&String(parsed?.status)==='1'&&[parsed.equip_list,parsed.pet_list,parsed.role_list].some(Array.isArray);
    if(stopped||row.seq!==serial)return;
    latest={success,at:Date.now()};
    events.emit('result',{...row,body,success,failed:row.status!==200||String(parsed?.status)!=='1'});
   })().catch(()=>{if(row.seq===serial)events.emit('read-failure');});
  }
 }
 function stop(){if(stopped)return;stopped=true;discard();contents.removeListener('did-start-navigation',onNavigation);client.removeListener('message',onMessage);if(client.isAttached())client.detach();}
 function onNavigation(_event,details,inPlace,main){
  const isMain=typeof details==='object'?details.isMainFrame:main;
  const sameDocument=typeof details==='object'?details.isSameDocument:inPlace;
  if(manual&&isMain&&!sameDocument)discard();
 }
 client.on('message',onMessage);contents.on('did-start-navigation',onNavigation);
 let startupTimer;
 try{
  await Promise.race([(async()=>{
   mainFrame=(await client.sendCommand('Page.getFrameTree')).frameTree.frame.id;
   if(!stopped)await client.sendCommand('Network.enable');
  })(),new Promise((_,reject)=>{startupTimer=setTimeout(()=>reject(Error('官网窗口尚未就绪，请稍后再试')),8000);})]);
 }catch(e){stop();throw e;}finally{clearTimeout(startupTimer);}
 return {events,stop,reset:discard,async confirmed(){
  if(pending)await pending;
  let doc;try{doc=new URL(contents.getURL());}catch{return false;}
  return Boolean(latest?.success&&Date.now()-latest.at<300000&&origins.has(doc.origin)&&['/web/advance/search','/web/advance/search-result'].includes(doc.pathname));
 }};
}
async function taskPageSearch(contents,value,signal,existingObserver){
 const page=resultPage(value,contents.getURL()),expected=new URL(value).searchParams;
 for(const field of transportFields)expected.delete(field);
 signal?.throwIfAborted();
 const observer=existingObserver||await observeSearch(contents,{manual:false});
 observer.reset();
 try{return await new Promise((resolve,reject)=>{
  let settled=false,mismatch=[];
  function finish(error,response){if(settled)return;settled=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);contents.removeListener('did-navigate',checkLoginPage);observer.events.removeListener('result',onResult);observer.events.removeListener('read-failure',onReadFailure);if(error)reject(error);else resolve(response);}
  const abort=()=>finish(signal.reason||Error('搜索已取消'));
  function checkLoginPage(){
   let url;try{url=new URL(contents.getURL());}catch{return;}
   if(origins.has(url.origin)&&['/web/show_login','/cgi-bin/show_login.py'].includes(url.pathname)){
    const response=Response.json({status:0,status_code:'LOGIN_TIMEOUT',msg:'官网搜索页要求登录'});
    finish(null,Object.assign(response,{loginPageReason:'login-page'}));
   }
  }
  const timer=setTimeout(()=>{
   checkLoginPage();
   finish(Error(mismatch.length?'官网返回的筛选条件或页码与任务不符（'+mismatch.join('、')+'）':'等待官网搜索结果超时'));
  },25000);
  function onReadFailure(){finish(Error('无法读取官网搜索结果'));}
  function onResult(row){
   if(row.query.get('search_type')!==expected.get('search_type'))return;
   if(!row.failed){
    mismatch=mismatchedFields(expected,row.query);
    if(mismatch.length)return;
   }
   finish(null,new Response(row.body,{status:row.status,headers:{'content-type':'application/json'}}));
  }
  contents.on('did-navigate',checkLoginPage);
  observer.events.on('read-failure',onReadFailure);
  observer.events.on('result',onResult);
  signal?.addEventListener('abort',abort,{once:true});
  if(signal?.aborted){abort();return;}
  contents.loadURL(page.href).catch(error=>{
   if(settled)return;
   checkLoginPage();
   if(error.code!=='ERR_ABORTED'&&error.errno!==-3&&!/ERR_ABORTED/.test(error.message))finish(Error('官网搜索结果页加载失败'));
  });
 });}finally{if(!existingObserver)observer.stop();}
}
module.exports={observeSearch,taskPageSearch,resultPage,matches};

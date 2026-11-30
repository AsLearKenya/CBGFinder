'use strict';
const crypto=require('node:crypto');
const {inferredAccountSecurity}=require('../auth/account-security.cjs');
const {allowedUrl,seedCookie,savedCookies}=require('./verification-session.cjs');
const {isOfficialLoginPage}=require('./official-password-login.cjs');
const {LINGSHI_SEARCH_PAGE}=require('../search-params.js');
const DEFAULT_PAGE='https://xyq.cbg.163.com/cgi-bin/equipquery.py?act=show_overall_search_equip';
// Electron includes the localized app name in HTTP User-Agent. Keep the native
// browser/version tokens but use an ASCII app product token accepted by HTTP servers.
function officialUserAgent(value){return String(value).replace(/[^\x20-\x7e]+/g,'CBG-Finder');}
function pageFor(url,referer){
 const target=new URL(url),type=target.searchParams.get('search_type');
 // The legacy recommendation landing page redirects to the new SPA. Collection
 // still uses the legacy JSON endpoint, so prepare a stable same-origin document.
 if(target.pathname==='/cgi-bin/userinfo.py'&&['ajax_add_collect','ajax_del_collect'].includes(target.searchParams.get('act')))return DEFAULT_PAGE;
 const pages={overall_search_pet:'https://xyq.cbg.163.com/cgi-bin/equipquery.py?act=show_overall_search_pet',overall_search_equip:DEFAULT_PAGE,overall_search_lingshi:LINGSHI_SEARCH_PAGE,yupo_search:'https://xyq.cbg.163.com/cgi-bin/xyq_overall_search.py?act=show_overall_search_yupo',overall_search_pet_equip:'https://xyq.cbg.163.com/cgi-bin/xyq_overall_search.py?act=show_pet_equip_search_form',overall_search_role:'https://xyq.cbg.163.com/cgi-bin/xyq_overall_search.py?act=show_search_role_form'};
 if(pages[type])return pages[type];
 // Material landing pages can redirect to the new SPA, which has no legacy JSONP adapter.
 if(['search_stone','search_material','search_jl_stone'].includes(type))return DEFAULT_PAGE;
 try{const candidate=new URL(referer);if(candidate.origin==='https://xyq.cbg.163.com'&&['/cgi-bin/equipquery.py','/cgi-bin/xyq_overall_search.py','/cgi-bin/query.py'].includes(candidate.pathname))return candidate.href;}catch{}
 return DEFAULT_PAGE;
}
function usesJsonp(url,method){
 const u=new URL(url);
 return method==='GET'&&u.pathname==='/cgi-bin/recommend.py'&&u.searchParams.get('search_type')!=='overall_search_lingshi';
}
function validateTarget(value,method){
 const url=new URL(value);
 if(url.origin!=='https://xyq.cbg.163.com'||url.username||url.password||!['GET','POST'].includes(method))throw Error('官方请求地址无效');
 if(url.pathname==='/cgi/api/get_equip_detail'){
  const {detailUrl}=require('../item-detail.js'),server=url.searchParams.get('serverid'),eid=url.searchParams.get('eid');
  if(method!=='GET'||url.href!==detailUrl(server,eid))throw Error('官方请求地址无效');
 }else if(['/cgi/api/add_collect','/cgi/api/delete_collect'].includes(url.pathname)){
  if(method!=='POST'||url.search!=='?client_type=web&nweb=1')throw Error('官方收藏地址无效');
 }else if(!['/cgi-bin/recommend.py','/equip','/cgi-bin/userinfo.py','/cgi-bin/login.py'].includes(url.pathname))throw Error('官方请求地址无效');
 return url;
}
function responseKey(value){const u=new URL(value);u.searchParams.delete('callback');u.searchParams.delete('_');u.searchParams.sort();return u.href;}
function pageStateScript(){return `(()=>{
 const text=document.body?.innerText||'';
 const restriction=text.match(/(?:账号|帐号|账户)(?:数据)?异常[，,：: 　]*(?:已)?(?:被)?(?:保护性)?冻结(?:至[ 　]*[0-9年月日./-]+)?|(?:账号|帐号|账户)(?:已被?|被|保护性|(?=冻结至))(?:保护性)?冻结(?:至[ 　]*[0-9年月日./-]+)?/)?.[0]||'';
 return {restriction,ready:typeof Request!=='undefined'&&typeof Request.JSONP==='function',security:text.match(/MIBAO_AUTH|OTP_AUTH|CAPTCHA_AUTH/)?.[0]||'',login:/请先登录|登录状态已失效|登录已过期/.test(text),captcha:/请输入验证码|人机验证/.test(text),busy:/系统繁忙|系统忙|稍候再试/.test(text),errorCode:text.match(/\\be(?:b)?[-_][a-z0-9_-]*\\d+\\b/i)?.[0]||''};
})()`;}
// Classify only the document that actually committed. A switch to another
// official origin can also be a normal redirect to the new marketplace.
function checkPageAccess(location,state){
 const account=location.pathname==='/cgi-bin/login.py'&&location.searchParams.get('act')==='show_mbauth';
 const loginPage=location.pathname==='/cgi-bin/show_login.py'||isOfficialLoginPage(location);
 const login=loginPage||state?.login;
 const code=state?.security||(account?'MIBAO_AUTH':state?.captcha?'CAPTCHA_AUTH':login?'LOGIN_TIMEOUT':'');
 if(code){
  const msg=code==='LOGIN_TIMEOUT'?'登录状态已失效':code==='CAPTCHA_AUTH'?'官网需要验证码':'官网需要账号安全验证';
  throw Object.assign(Error(msg),{officialResponse:{status:0,status_code:code,msg},loginPageReason:code==='LOGIN_TIMEOUT'?(loginPage?'login-page':'page-text'):undefined});
 }
}
function wait(ms,signal){return new Promise((resolve,reject)=>{signal?.throwIfAborted();let timer;const abort=()=>{clearTimeout(timer);reject(signal.reason||Error('请求已取消'));};timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);signal?.addEventListener('abort',abort,{once:true});});}
// Execute only a fixed transport adapter in a sandboxed official page. Credentials stay in Chromium.
function requestScript(url,options,id){
 const method=options.method||'GET',u=validateTarget(url,method),headers=Object.fromEntries(Object.entries(options.headers||{}).filter(([key])=>['accept','content-type','x-requested-with','x-request'].includes(key.toLowerCase())));
 const params=Object.fromEntries(u.searchParams);delete params.callback;delete params._;
 const input={url:u.href,base:u.origin+u.pathname,params,method,headers,body:options.body,id,search:u.pathname==='/cgi-bin/recommend.py',jsonp:usesJsonp(url,method)};
 return `(async function(input){
  window.__cbgOfficialRequests=window.__cbgOfficialRequests||new Map();
  if(input.jsonp){
   if(typeof Request.JSONP!=='function')throw Error('官方搜索页面尚未就绪，请稍后重试');
   return await new Promise((resolve,reject)=>{
    let request,timer,done=false;const finish=(error,data)=>{if(done)return;done=true;clearTimeout(timer);window.__cbgOfficialRequests.delete(input.id);if(error){request?.cancel();reject(Error(error));}else resolve({status:200,headers:{'content-type':'application/json; charset=UTF-8'},body:JSON.stringify(data)});};
    request=new Request.JSONP({url:input.base,data:input.params,timeout:25000,onSuccess:data=>finish(null,data),onFailure:()=>finish('官方页面请求失败，请稍后重试'),onTimeout:()=>finish('官方页面请求超时')});
    window.__cbgOfficialRequests.set(input.id,()=>finish('请求已取消'));timer=setTimeout(()=>finish('官方页面请求超时'),26000);request.send();
   });
  }
  const controller=new AbortController();window.__cbgOfficialRequests.set(input.id,()=>controller.abort());
  try{const response=await fetch(input.url,{method:input.method,headers:input.headers,body:input.body,credentials:'include',redirect:'manual',signal:controller.signal});
   const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>3000000)throw Error('官网响应过大');
   return {status:response.status||302,headers:Object.fromEntries(response.headers),...(input.search?{body:new TextDecoder().decode(bytes)}:{bytes:Array.from(bytes)})};
  }finally{window.__cbgOfficialRequests.delete(input.id);}
 })(${JSON.stringify(input)})`;
}
function createOfficialClient({BrowserWindow,session,roles,delay=wait,now=Date.now,pageLoadTimeoutMs=30000}){
 const workers=new Map();let disposed=false;
 const partitionFor=roleId=>'persist:cbg-official-'+crypto.createHash('sha256').update(roleId).digest('hex');
 function workerFor(roleId){
  if(disposed)throw Error('官方请求通道已关闭');
  let worker=workers.get(roleId);
  if(!worker||worker.window.isDestroyed()){
   const browserSession=session.fromPartition(partitionFor(roleId));
   browserSession.setUserAgent(officialUserAgent(browserSession.getUserAgent()));
   browserSession.setPermissionRequestHandler((_w,_p,done)=>done(false));browserSession.on('will-download',event=>event.preventDefault());
   const window=new BrowserWindow({title:'官方安全验证 · 当前角色会话',width:1000,height:800,minWidth:520,minHeight:600,show:false,webPreferences:{session:browserSession,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,backgroundThrottling:false}});
   const guard=(event,url)=>{if(!allowedUrl(url))event.preventDefault();};window.webContents.on('will-navigate',guard);window.webContents.on('will-redirect',guard);
   window.webContents.setWindowOpenHandler(({url})=>{if(workers.get(roleId)?.interactive&&allowedUrl(url))void window.loadURL(url).catch(()=>{});return {action:'deny'};});
   // Official scripts may request focus or open a page after a failed request.
   // A transport window can become visible only during a user-opened verification flow.
   const keepBackground=()=>{if(!workers.get(roleId)?.interactive&&!disposed&&!window.isDestroyed())window.hide();};
   for(const name of ['show','showInactive','focus'])if(typeof window[name]==='function'){const original=window[name].bind(window);window[name]=(...args)=>{if(workers.get(roleId)?.interactive)return original(...args);};}
   // Native page focus can bypass the JS methods; hide after its show event completes.
   window.on('show',()=>queueMicrotask(keepBackground));window.on('focus',()=>queueMicrotask(keepBackground));
   window.on('close',event=>{if(!disposed){event.preventDefault();window.hide();}});
   const httpStatuses=new Map();browserSession.webRequest?.onResponseStarted({urls:['https://xyq.cbg.163.com/cgi-bin/recommend.py*']},details=>{if(httpStatuses.size>=100)httpStatuses.delete(httpStatuses.keys().next().value);httpStatuses.set(responseKey(details.url),{at:Date.now(),status:details.statusCode});});
   worker={interactive:false,roleId,session:browserSession,window,version:null,queue:Promise.resolve(),page:null,httpStatuses};workers.set(roleId,worker);
  }
  return worker;
 }
 // Refresh/cancel must not call WebContents.stop(): stopping an in-flight
 // navigation triggers a Chromium NavigationRequest assertion on supported Electron builds.
 // Keep the native navigation alive, but let the cancelled caller return immediately.
 async function awaitNavigation(flight,signal){
  signal?.throwIfAborted();let timer,abort;
  try{return await Promise.race([flight.promise,new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('官方页面仍在加载，请稍后重试')),pageLoadTimeoutMs);
   if(signal){abort=()=>reject(signal.reason||Error('请求已取消'));signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();}
  })]);}catch(error){if(error.code==='ERR_ABORTED'||error.errno===-3||/ERR_ABORTED\s*\(-3\)/.test(error.message||''))throw Object.assign(Error('官方页面导航中断（ERR_ABORTED），请稍后重试；尚未确认需要安全验证'),{code:'OFFICIAL_NAVIGATION_ABORTED'});throw error;}finally{clearTimeout(timer);if(abort)signal.removeEventListener('abort',abort);}
 }
 // On restart, preserve native attributes such as SameSite when the persisted
 // jar agrees with the role vault. Restore session-only cookies from the vault.
 function cookieKey(cookie){
  return JSON.stringify([String(cookie.domain).replace(/^\./,''),cookie.path||'/',cookie.name,Boolean(cookie.hostOnly)]);
 }
 async function restoreCookies(worker,cookies){
  const firstUse=worker.version===null&&!worker.invalidated;
  const valid=cookies.filter(row=>seedCookie(row));
  const native=firstUse?savedCookies(await worker.session.cookies.get({})):[];
  const byKey=new Map(valid.map(row=>[cookieKey(row),row]));
  const reusable=native.length>0&&native.every(row=>{
   const saved=byKey.get(cookieKey(row));
   if(!saved||saved.value!==row.value||!!saved.secure!==row.secure||!!saved.httpOnly!==row.httpOnly)return false;
   if(saved.sameSite&&saved.sameSite!==row.sameSite)return false;
   return Number.isFinite(saved.expires)?Number.isFinite(row.expires)&&Math.abs(saved.expires-row.expires)<=1:row.expires===null;
  });
  if(!reusable)await worker.session.clearStorageData(firstUse?{storages:['cookies']}:undefined);
  const existing=new Set(reusable?native.map(cookieKey):[]);
  for(const row of valid){
   if(existing.has(cookieKey(row)))continue;
   const cookie=seedCookie(row);
   if(cookie)await worker.session.cookies.set(cookie);
  }
 }
 async function acquire(roleId,{signal}={}){
  const role=await roles.get(roleId),worker=workerFor(roleId),version=role.cookieVersion||0;
  if(worker.loading)await awaitNavigation({promise:worker.loading.promise.catch(()=>{})},signal);
  signal?.throwIfAborted();
  if(worker.version!==version){
   await restoreCookies(worker,role.cookies);
   worker.version=version;worker.invalidated=false;worker.page=null;worker.cooldown=null;
  }
  return worker;
 }
 async function inspectPage(contents){
  const state=await contents.executeJavaScript(pageStateScript());
  if(state.restriction)throw Object.assign(Error(state.restriction),{officialResponse:{status:0,status_code:'ACCOUNT_RESTRICTED',msg:state.restriction}});
  return state;
 }
 async function prepare(worker,page,signal,{jsonp=false}={}){
  signal?.throwIfAborted();
  if(worker.page===page&&worker.window.webContents.getURL()===page){const state=await inspectPage(worker.window.webContents);checkPageAccess(new URL(page),state);if(!jsonp||state.ready)return;worker.page=null;}
  let state;
  for(let attempt=0;attempt<2;attempt++){
   signal?.throwIfAborted();worker.page=null;
   const flight={promise:worker.window.loadURL(page)};worker.loading=flight;
   const clear=()=>{if(worker.loading===flight)worker.loading=null;};flight.promise.then(clear,clear);
   try{await awaitNavigation(flight,signal);}catch(error){
    if(error.code!=='OFFICIAL_NAVIGATION_ABORTED'||signal?.aborted)throw error;
    // Chromium may abort the original load when another navigation commits.
    // Inspect that document without reloading or touching the role's cookies.
    let recovered=false;
    for(let poll=0;poll<9;poll++){
     signal?.throwIfAborted();
     const current=worker.window.webContents,actual=current.getURL();let state;
     try{if(allowedUrl(actual))state=await inspectPage(current);}catch(inspectError){if(inspectError.officialResponse)throw inspectError;}
     const location=allowedUrl(actual)?new URL(actual):null;
     if(location&&state&&!current.isLoadingMainFrame?.())checkPageAccess(location,state);
     if(location?.origin==='https://xyq.cbg.163.com'&&state?.ready&&!current.isLoadingMainFrame?.()){recovered=true;break;}
     if(!current.isLoadingMainFrame?.())break;
     await delay(250,signal);
    }
    if(!recovered)throw error;
   }
   signal?.throwIfAborted();
   const actual=worker.window.webContents.getURL();
   if(!allowedUrl(actual))throw Object.assign(Error('官方页面未能完成加载'),{code:'OFFICIAL_PAGE_UNAVAILABLE'});
   const location=new URL(actual);
   if(!jsonp||location.origin!=='https://xyq.cbg.163.com'){
    checkPageAccess(location,await inspectPage(worker.window.webContents));
    if(location.origin!=='https://xyq.cbg.163.com')throw Object.assign(Error('官网搜索入口跳转到 '+location.hostname+'，当前页面无法执行原搜索请求'),{code:'OFFICIAL_PAGE_UNAVAILABLE'});
    if(!jsonp){worker.page=actual===page?page:null;return;}
   }
   for(let poll=0;poll<9;poll++){
    signal?.throwIfAborted();state=await inspectPage(worker.window.webContents);
    if(state.ready||state.security||state.login||state.captcha||state.busy||state.errorCode||poll===8)break;
    await delay(250,signal);
   }
   checkPageAccess(location,state);
   if(state.ready){worker.page=actual===page?page:null;return;}
   if(attempt===0)await delay(1000,signal);
  }

  const inferred=inferredAccountSecurity(state.errorCode);if(inferred)throw Object.assign(Error(inferred.msg),{officialResponse:inferred});
  throw Object.assign(Error(state.busy||state.errorCode?'官网搜索页面暂时繁忙'+(state.errorCode?'（'+state.errorCode+'）':'')+'，已重新加载一次；稍后可重试':'官方搜索页面的请求组件加载失败，已重新加载一次；请检查网络后重试'),{code:'OFFICIAL_PAGE_UNAVAILABLE'});
 }
 async function perform(roleId,url,options={}){
  const target=validateTarget(url,options.method||'GET');const {signal}=options;signal?.throwIfAborted();await roles.get(roleId);const worker=workerFor(roleId);
  const operation=async()=>{
   signal?.throwIfAborted();const current=await acquire(roleId,{signal}),search=target.pathname==='/cgi-bin/recommend.py';
   if(['/cgi/api/add_collect','/cgi/api/delete_collect'].includes(target.pathname)){
    const {collectPath,collectFromPage}=require('./collection-page.cjs');
    const item=options.collection;
    if(!item||typeof item.collected!=='boolean'||collectPath(item.collected)!==target.pathname)throw Error('收藏参数无效');
    const role=await roles.get(roleId);
    current.page=null;
    try{
     const response=await collectFromPage(current,role,item,signal);
     return Object.assign(response,{fromCollectionPage:true});
    }finally{
     if(roles.syncBrowserCookies&&!roles.verifying?.has(roleId))await roles.syncBrowserCookies(roleId,{version:current.version,cookies:savedCookies(await current.session.cookies.get({}))});
    }
   }
   if(target.pathname==='/cgi/api/get_equip_detail'){
    const {detailPage}=require('../item-detail.js');
    const referrer=detailPage(target.searchParams.get('serverid'),target.searchParams.get('eid'));
    try{
     const response=await current.session.fetch(target.href,{method:'GET',credentials:'include',headers:{Accept:'application/json'},referrer,redirect:'manual',signal});
     if(response.ok){
      const body=await response.clone().json().catch(()=>null);
      if(body?.status_code==='AUTO_LOGIN'||String(body?.status)==='8'){
       current.page=null;
       const result=await require('./detail-page.cjs').loadDetailFromPage(current.window.webContents,{serverId:target.searchParams.get('serverid'),eid:target.searchParams.get('eid')},signal);
       return Object.assign(result,{fromDetailApi:true});
      }
     }
     return Object.assign(response,{fromDetailApi:true});
    }finally{
     if(roles.syncBrowserCookies&&!roles.verifying?.has(roleId))await roles.syncBrowserCookies(roleId,{version:current.version,cookies:savedCookies(await current.session.cookies.get({}))});
    }
   }
   if(options.taskPageSearch){
    try{
     const result=await require('./page-search.cjs').taskPageSearch(current.window.webContents,url,signal);
     current.page=null;
     return Object.assign(result,{fromTaskPage:true});
    }finally{if(roles.syncBrowserCookies)await roles.syncBrowserCookies(roleId,{version:current.version,cookies:savedCookies(await current.session.cookies.get({}))});}
   }
   if(search&&current.cooldown?.until>now())throw Object.assign(Error(current.cooldown.message+'；已暂停该角色搜索，请 '+Math.ceil((current.cooldown.until-now())/1000)+' 秒后重试'),{code:'OFFICIAL_TEMPORARILY_UNAVAILABLE',retryAfterSeconds:Math.ceil((current.cooldown.until-now())/1000)});
   try{await prepare(current,pageFor(url,options.headers?.Referer),signal,{jsonp:usesJsonp(url,options.method||'GET')});}catch(error){current.page=null;if(error.code==='OFFICIAL_PAGE_UNAVAILABLE'){current.cooldown={until:now()+30000,message:error.message};error.retryAfterSeconds=30;}if(error.officialResponse&&!signal?.aborted){
    if(error.officialResponse.status_code==='ACCOUNT_RESTRICTED')await roles.requireVerification?.(roleId,error.officialResponse.msg+' · ACCOUNT_RESTRICTED');
    return Object.assign(Response.json(error.officialResponse),{loginPageReason:error.loginPageReason});
   }throw error;}
   signal?.throwIfAborted();
   const id=crypto.randomUUID(),startedAt=Date.now();current.httpStatuses.delete(responseKey(url));let abort;
   try{
    const pending=current.window.webContents.executeJavaScript(requestScript(url,options,id));
    const result=await Promise.race([pending,new Promise((_,reject)=>{if(signal){abort=()=>{void current.window.webContents.executeJavaScript(`window.__cbgOfficialRequests?.get(${JSON.stringify(id)})?.()`).catch(()=>{});reject(signal.reason||Error('请求已取消'));};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();}})]);
    signal?.throwIfAborted();
    if((result.bytes?.length||result.body?.length||0)>3000000)throw Error('官网响应过大');
    const securityBody=result.body||(result.bytes?new TextDecoder().decode(new Uint8Array(result.bytes)): '');let restriction=inferredAccountSecurity(securityBody);
    try{const data=JSON.parse(securityBody);if(data.status_code==='ACCOUNT_RESTRICTED'||data.code==='ACCOUNT_RESTRICTED')restriction={status_code:'ACCOUNT_RESTRICTED',msg:String(data.msg||data.message||'官网限制该账号')};}catch{}
    if(restriction?.status_code==='ACCOUNT_RESTRICTED')await roles.requireVerification?.(roleId,restriction.msg+' · ACCOUNT_RESTRICTED');
    if(search&&result.body){let data;try{data=JSON.parse(result.body);}catch{}const inferred=data&&String(data.status_code||data.code||'')==='ERR'&&inferredAccountSecurity(data.msg||data.message);if(inferred)return new Response(JSON.stringify(inferred),{status:200,headers:{'content-type':'application/json; charset=UTF-8'}});if(data&&String(data.status_code||data.code||'')==='ERR'&&/系统繁忙|系统忙/.test(String(data.msg||data.message||''))){current.cooldown={until:now()+30000,message:String(data.msg||data.message)};throw Object.assign(Error(current.cooldown.message+'；已暂停该角色搜索，请 30 秒后重试'),{code:'OFFICIAL_TEMPORARILY_UNAVAILABLE',retryAfterSeconds:30});}}
    return new Response(result.bytes?new Uint8Array(result.bytes):result.body,{status:result.status,headers:result.headers});
   }catch(error){
    current.page=null;
    const http=current.httpStatuses.get(responseKey(url));if(!signal?.aborted&&http?.at>=startedAt&&http.status>=400)return new Response('',{status:http.status});throw error;
   }finally{if(abort)signal.removeEventListener('abort',abort);if(roles.syncBrowserCookies&&!roles.verifying?.has(roleId)){await roles.syncBrowserCookies(roleId,{version:current.version,cookies:savedCookies(await current.session.cookies.get({}))});}}
  };
  const result=worker.queue.then(operation,operation);worker.queue=result.catch(()=>{});return result;
 }
 async function remove(roleId){
  const worker=workers.get(roleId);
  if(worker){await worker.queue;worker.window.destroy();workers.delete(roleId);}
  await (worker?.session||session.fromPartition(partitionFor(roleId))).clearStorageData();
 }
 return {
  acquire,fetch:perform,remove,
  setInteractive(roleId,value){
   const worker=workers.get(roleId);
   if(worker){worker.interactive=value===true;if(!worker.interactive&&!worker.window.isDestroyed())worker.window.hide();}
  },
  async adoptVersion(roleId,version){
   const worker=workers.get(roleId);
   if(!worker)return;
   worker.version=version;worker.cooldown=null;worker.page=worker.window.webContents.getURL();
   await worker.session.cookies.flushStore?.().catch(()=>{});
  },
  invalidate(roleId){
   const worker=workers.get(roleId);
   if(worker){worker.version=null;worker.invalidated=true;worker.page=null;}
  },
  dispose(){
   disposed=true;
   for(const worker of workers.values()){worker.window.destroy();worker.session.flushStorageData?.();}
   workers.clear();
  }
 };
}
module.exports={createOfficialClient,pageFor,requestScript,validateTarget,pageStateScript,officialUserAgent};

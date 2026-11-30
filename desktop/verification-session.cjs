'use strict';
const crypto=require('node:crypto');
const {webLoginUrl}=require('../auth/login.cjs');
const {observeSearch,taskPageSearch}=require('./page-search.cjs');
const {watchPasswordLogin}=require('./official-password-login.cjs');
const SearchParams=require('../search-params.js');
const {parseResponse}=require('../search-results.js');
const AUTH_URL='https://xyq.cbg.163.com/cgi-bin/login.py?act=show_mbauth';
const SEARCH_URL=require('../search-params.js').officialSearchPage('角色');
const SAME_SITE=new Set(['unspecified','no_restriction','lax','strict']);
const COOKIE_DOMAINS=new Set(['163.com','cbg.163.com','xyq.cbg.163.com','xyq-web.cbg.163.com','reg.163.com','dl.reg.163.com']);
function domain(value){return String(value||'').replace(/^\./,'').toLowerCase();}
function allowedUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&['xyq.cbg.163.com','xyq-web.cbg.163.com','xyq-m.cbg.163.com','cbg.163.com','reg.163.com','dl.reg.163.com','mkey.163.com','epay.163.com'].includes(u.hostname)&&!u.username&&!u.password;}catch{return false;}}
function seedCookie(row,now=Date.now()){
 const host=domain(row.domain);if(!COOKIE_DOMAINS.has(host))return null;
 if(Number.isFinite(row.expires)&&row.expires<=now)return null;
 const cookie={url:'https://'+host+(row.path||'/'),name:row.name,value:row.value,path:row.path||'/',secure:!!row.secure,httpOnly:!!row.httpOnly};
 if(!row.hostOnly)cookie.domain='.'+host;
 if(Number.isFinite(row.expires))cookie.expirationDate=row.expires/1000;
 if(SAME_SITE.has(row.sameSite))cookie.sameSite=row.sameSite;
 return cookie;
}
function savedCookies(rows){return rows.filter(c=>COOKIE_DOMAINS.has(domain(c.domain))).map(c=>({name:c.name,value:c.value,domain:domain(c.domain),path:c.path||'/',hostOnly:!!c.hostOnly,secure:!!c.secure,httpOnly:!!c.httpOnly,...(SAME_SITE.has(c.sameSite)?{sameSite:c.sameSite}:{}),expires:c.session||!Number.isFinite(c.expirationDate)?null:c.expirationDate*1000}));}
// Return only page state, never input values, cookies or account information.
async function verificationPage(window){
 return window.webContents.executeJavaScript(`(()=>{const text=document.body?.innerText||'';const code=text.match(/\\be(?:b)?[-_][a-z0-9_-]*\\d+\\b/i)?.[0]||'';return {state:code||/系统繁忙|系统忙|稍候再试/.test(text)?'error':/登录超时|请先登录|登录状态已失效|登录已过期/.test(text)?'login':'open',code};})()`);
}
function hasBoundLogin(cookies,role,hosts=['xyq.cbg.163.com','xyq-web.cbg.163.com']){
 return hosts.some(host=>{
  const field=name=>(cookies.find(row=>row.name===name&&row.domain===host)||cookies.find(row=>row.name===name&&!row.hostOnly&&host.endsWith('.'+row.domain)))?.value;
  let account;try{account=decodeURIComponent(field('login_user_urs')||'').toLowerCase();}catch{return false;}
  return account&&account===String(role.account||'').toLowerCase()&&String(field('login_user_roleid'))===String(role.gameRoleId)
   &&field('is_user_login')==='1';
 });
}
function verificationSearch(task,role,roleId){
 if(task&&(task.roleId!==roleId||!SearchParams.supportsCategory(task.category)))throw Error('验证任务与当前角色不一致');
 const [plan]=SearchParams.buildPlans(task||{category:'角色',servers:[]});
 if(!plan.server.id&&/^[1-9]\d*$/.test(String(role.server?.id||'')))plan.params.cross_buy_serverid=String(role.server.id);
 return SearchParams.requestUrl(plan);
}
async function loadVerificationPage(flow,{entry='account'}={}){
 const target=entry==='login'?flow.loginUrl:entry==='search'?flow.returnUrl:AUTH_URL;
 // Match AjaxGuard.show_mibao: remove both path variants and URL-encode the
 // return cookie (MooTools Cookie.write encodes by default).
 for(const path of ['/','/cgi-bin'])await flow.session.cookies.set({url:AUTH_URL,name:'return_url',value:'',path,expirationDate:1});
 await flow.session.cookies.set({url:AUTH_URL,name:'return_url',value:encodeURIComponent(flow.returnUrl),path:'/cgi-bin',secure:true});
 let timer;try{await Promise.race([flow.window.loadURL(target,{httpReferrer:flow.returnUrl}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('官方页面加载超时')),30000);})]);}finally{clearTimeout(timer);}
 return verificationPage(flow.window);
}
function createVerificationWindows({BrowserWindow,session,roles,server,officialClient,watchSearch=observeSearch,searchPage=taskPageSearch,userAgent='Mozilla/5.0',onClosed=()=>{}}){
 const flows=new Map(),outcomes=new Map();
 function report(roleId,result){
  if(outcomes.size>=100)outcomes.delete(outcomes.keys().next().value);
  const value={roleId,...result};
  outcomes.set(roleId,{value,expires:Date.now()+300000});
  onClosed(value);
 }
 function status({roleId}={}){
  const flow=flows.get(roleId);
  if(flow)return {pending:true,message:flow.autoMessage||''};
  const outcome=outcomes.get(roleId);
  if(outcome?.expires>Date.now())return outcome.value;
  outcomes.delete(roleId);
  return {ok:false,message:'验证窗口已关闭，请重新打开后验证。'};
 }
 function watchCompletion(flow,role){
  if(flow.collectionOnly)return;
  const contents=flow.window.webContents,observer=flow.observer;
  let timer,canProbe=false,probeUsed=false,watching=true;
  function schedule(){
   clearTimeout(timer);
   timer=setTimeout(()=>void check(),300);
   timer.unref?.();
  }
  function onLanding(){canProbe=true;schedule();}
  function onInPage(_event,_url,isMainFrame){if(isMainFrame)onLanding();}
  function onSearch(result){if(result.success)schedule();}
  function onCookie(_event,cookie,_cause,removed){
   if(!removed&&COOKIE_DOMAINS.has(domain(cookie.domain))&&['is_user_login','login_user_roleid','sid'].includes(cookie.name))onLanding();
  }
  async function check(){
   if(!watching||flow.finishing||flows.get(flow.roleId)!==flow)return;
   try{
    const confirmed=await observer.confirmed();
    if(!watching||flow.finishing)return;
    if(!confirmed){
     if(!canProbe||probeUsed)return;
     const url=new URL(contents.getURL());
     if(!['https://xyq.cbg.163.com','https://xyq-web.cbg.163.com'].includes(url.origin)||
       (url.pathname!=='/'&&!/^\/web(?:\/(?:index|advance\/search(?:-result)?|equip(?:\/[^/]+\/[^/]+)?))?\/?$/.test(url.pathname)))return;
     const cookies=savedCookies(await flow.session.cookies.get({}));
     if(!hasBoundLogin(cookies,role,[url.hostname])||!watching||flow.finishing)return;
     probeUsed=true;
    }
    flow.stopLogin?.();
    flow.autoMessage='正在确认官网登录状态…';
    const result=await finish(flow);
    if(result.pending){flow.autoMessage=result.message;return;}
    report(flow.roleId,result);
   }catch(error){
    if(flows.get(flow.roleId)===flow)flow.autoMessage='自动检查未完成，请按官网提示操作后手动检查。';
    else report(flow.roleId,{ok:false,error:'验证会话同步失败，请重新打开验证窗口'});
   }
  }
  contents.on('did-finish-load',onLanding);
  contents.on('did-navigate-in-page',onInPage);
  observer.events?.on('result',onSearch);
  flow.session.cookies.on?.('changed',onCookie);
  schedule();
  flow.stopAuto=()=>{
   watching=false;clearTimeout(timer);
   contents.removeListener('did-finish-load',onLanding);
   contents.removeListener('did-navigate-in-page',onInPage);
   observer.events?.removeListener('result',onSearch);
   flow.session.cookies.removeListener?.('changed',onCookie);
  };
 }

 async function finish(flow,{closing=false}={}){
  if(flow.finishing)return flow.finishing;
  flow.finishing=(async()=>{
   let verified=flow.observer?await flow.observer.confirmed():false;
   if(!flow.collectionOnly&&!verified&&!closing){
    const role=await roles.get(flow.roleId),cookies=savedCookies(await flow.session.cookies.get({}));
    const contents=flow.window.webContents,current=contents.getURL?.();
    if(!hasBoundLogin(cookies,role)||!allowedUrl(current)||/\/web\/show_login|\/cgi-bin\/show_login\.py/.test(new URL(current).pathname)){
     return {ok:false,pending:true,message:'请先在官方窗口完成登录或安全验证，并选中绑定角色。'};
    }
    if(flow.checkAfter>Date.now())return {ok:false,pending:true,message:'官网请求过于频繁，请稍后再试'};
    try{
     const response=await searchPage(contents,flow.searchUrl,AbortSignal.timeout(28000),flow.observer);
     if(response.status===429){flow.checkAfter=Date.now()+30000;throw Error('官网请求过于频繁，请稍后再试');}
     if(!response.ok)throw Error('官网搜索失败（HTTP '+response.status+'）');
     parseResponse(await response.text());
     verified=true;
    }catch(error){flow.observer?.reset?.();return {ok:false,pending:true,message:error.message};}
   }
   try{
    if(closing&&(flow.collectionOnly||!verified))return {ok:false,message:'官方窗口已关闭，本次未确认验证成功'};
    await roles.importBrowserSession(flow.roleId,{version:flow.version,cookies:savedCookies(await flow.session.cookies.get({})),verifiedSearch:verified});
    if(flow.shared)await officialClient.adoptVersion(flow.roleId,(await roles.get(flow.roleId)).cookieVersion||0);
    flow.verified=verified;flow.allowCollectionRetry=flow.collectionOnly;
    return {ok:true,verifiedSearch:verified};
   }catch(error){if(flow.shared)officialClient.invalidate(flow.roleId);throw error;}
   finally{
    flow.stopLogin?.();flow.stopAuto?.();flow.observer?.stop();flows.delete(flow.roleId);
    server.endBrowserVerification(flow.roleId,{verifiedSearch:flow.verified===true,allowCollectionRetry:flow.allowCollectionRetry===true});
    if(flow.shared){officialClient.setInteractive?.(flow.roleId,false);flow.window.removeListener('close',flow.onClose);if(!flow.window.isDestroyed())flow.window.hide();}
    else{if(!flow.window.isDestroyed())flow.window.destroy();await flow.session.clearStorageData().catch(()=>{});}
   }
  })();
  try{return await flow.finishing;}finally{flow.finishing=null;}
 }
 async function open(input){
  const roleId=input?.roleId;if(typeof roleId!=='string'||!roleId)throw Error('请选择角色');
  const automaticLogin=input.automaticLogin===true;
  const existing=flows.get(roleId);if(existing){if(automaticLogin)return {opened:false};if(input.retry||['search','login'].includes(input.entry))existing.stopLogin?.();existing.page=input.retry||['search','login'].includes(input.entry)?await loadVerificationPage(existing,{entry:['search','login'].includes(input.entry)?input.entry:existing.kind}):await verificationPage(existing.window);existing.window.show();existing.window.focus();return {opened:true,page:existing.page};}
  const snapshot=await server.beginBrowserVerification(roleId,{automaticLogin});
  if(!snapshot)return {opened:false};
  outcomes.delete(roleId);
  let browserSession,child,flow;
  try{
   if(officialClient){const worker=await officialClient.acquire(roleId);browserSession=worker.session;child=worker.window;officialClient.setInteractive?.(roleId,true);}
   else{
    browserSession=session.fromPartition('cbg-verification-'+crypto.randomUUID());
    browserSession.setUserAgent(userAgent);
    browserSession.setPermissionRequestHandler((_wc,_p,done)=>done(false));
    browserSession.on('will-download',(event)=>event.preventDefault());
    for(const row of snapshot.cookies){const cookie=seedCookie(row);if(cookie)await browserSession.cookies.set(cookie);}
   }
   const role=await roles.get(roleId),boundServer=role.server||{};
   const searchUrl=verificationSearch(input.task,role,roleId);
   const returnUrl=input.task?SearchParams.officialSearchPage(input.task.category):allowedUrl(input.url)&&new URL(input.url).origin==='https://xyq.cbg.163.com'?input.url:SEARCH_URL;
   const loginUrl=webLoginUrl(boundServer);
   if(!child)child=new BrowserWindow({title:'官方安全验证 · 当前角色会话',width:1000,height:800,minWidth:520,minHeight:600,show:false,webPreferences:{session:browserSession,nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}});
   flow={roleId,collectionOnly:role.collectionOnly===true,observer:role.collectionOnly?null:await watchSearch(child.webContents),version:snapshot.version,session:browserSession,window:child,shared:!!officialClient,returnUrl,searchUrl,loginUrl,kind:automaticLogin||input.kind==='login'?'login':input.kind==='account'?'account':'search'};flows.set(roleId,flow);
   if(!officialClient){const guard=(event,url)=>{if(!allowedUrl(url))event.preventDefault();};
    child.webContents.on('will-navigate',guard);child.webContents.on('will-redirect',guard);
    child.webContents.setWindowOpenHandler(({url})=>{if(allowedUrl(url))void child.loadURL(url).catch(()=>{});return {action:'deny'};});}
   flow.onClose=event=>{event.preventDefault();flow.stopLogin?.();void finish(flow,{closing:true}).then(async result=>{
    if(result.pending)result=await finish(flow,{closing:true});
    report(roleId,result);
   }).catch(()=>report(roleId,{ok:false,error:'验证会话同步失败，请重新打开验证窗口'}));};child.on('close',flow.onClose);
   if(!officialClient)child.once('ready-to-show',()=>child.show());
   flow.page=await loadVerificationPage(flow,{entry:flow.kind});
   if(automaticLogin||input.autoComplete===true)watchCompletion(flow,role);
   if(automaticLogin)flow.stopLogin=watchPasswordLogin(flow,role);
   child.show();child.focus();return {opened:true,page:flow.page};
  }catch(error){officialClient?.setInteractive?.(roleId,false);if(flow){flow.stopLogin?.();flow.stopAuto?.();flow.observer?.stop();flows.delete(roleId);if(flow.shared){officialClient.setInteractive?.(roleId,false);child.removeListener('close',flow.onClose);if(!child.isDestroyed())child.hide();}else if(!child.isDestroyed())child.destroy();}server.endBrowserVerification(roleId);if(!officialClient)await browserSession?.clearStorageData().catch(()=>{});throw Error('官方验证窗口无法加载，请检查网络后重试');}
 }
 async function finishRole({roleId}={}){const flow=flows.get(roleId);if(!flow)return status({roleId});return finish(flow);}
 function dispose(){for(const flow of flows.values()){flow.stopLogin?.();flow.stopAuto?.();flow.observer?.stop();server.endBrowserVerification(flow.roleId);if(flow.shared){officialClient.setInteractive?.(flow.roleId,false);flow.window.removeListener('close',flow.onClose);if(!flow.window.isDestroyed())flow.window.hide();}else{flow.window.destroy();void flow.session.clearStorageData().catch(()=>{});}}flows.clear();outcomes.clear();}
 return {open,finish:finishRole,status,dispose};
}
function install({ipcMain,win,origin,...options}){
 const windows=createVerificationWindows({...options,userAgent:win.webContents.getUserAgent(),onClosed:value=>{if(!win.isDestroyed())win.webContents.send('official-verification-closed',value);}});
 const trusted=event=>{try{return event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&new URL(event.senderFrame.url).origin===origin;}catch{return false;}};
 ipcMain.handle('official-verification-open',async(event,input)=>{if(!trusted(event))throw Error('请求来源无效');return windows.open(input);});
 ipcMain.handle('official-verification-finish',async(event,input)=>{if(!trusted(event))throw Error('请求来源无效');return windows.finish(input);});
 ipcMain.handle('official-verification-status',async(event,input)=>{if(!trusted(event))throw Error('请求来源无效');return windows.status(input);});
 win.on('closed',windows.dispose);return windows;
}
module.exports={install,createVerificationWindows,allowedUrl,seedCookie,savedCookies,COOKIE_DOMAINS,hasBoundLogin};

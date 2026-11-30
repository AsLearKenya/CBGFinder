'use strict';

const {collectionPage,detailByOrderUrl}=require('../item-detail.js');
const {loadDetailFromPage}=require('./detail-page.cjs');
const {hasBoundLogin,savedCookies}=require('./verification-session.cjs');
const origins=new Set(['https://xyq.cbg.163.com','https://xyq-web.cbg.163.com']);

function collectPath(collected){return collected?'/cgi/api/add_collect':'/cgi/api/delete_collect';}

async function collectFromPage(worker,role,{serverId,orderSn,eid,collected},signal){
 const contents=worker.window.webContents;
 if(!eid){
  const response=await worker.session.fetch(detailByOrderUrl(serverId,orderSn),{method:'GET',credentials:'include',headers:{Accept:'application/json'},redirect:'manual',signal});
  if(!response.ok)return response;
  const data=await response.clone().json();
  if(data.status_code==='AUTO_LOGIN'||String(data.status)==='8'){
   return Response.json({status:2,status_code:'SESSION_TIMEOUT',msg:'请在官方窗口确认收藏角色已登录'});
  }
  if(String(data.status)!=='1')return response;
  const equip=data.equip;
  if(String(equip?.serverid)!==String(serverId)||equip?.game_ordersn!==orderSn||!equip.eid)throw Error('官网无法确认旧结果的商品，请重新搜索后收藏');
  eid=equip.eid;
 }
 const identity={serverId,orderSn,eid};
 const summary=await loadDetailFromPage(contents,identity,signal,{summaryOnly:true});
 if(!summary.ok)return summary;
 const data=await summary.clone().json();
 if(String(data.status)!=='1')return summary;
 const equip=data.equip;
 if(String(equip?.serverid)!==String(serverId)||String(equip?.game_ordersn)!==orderSn||eid&&equip?.eid!==eid)throw Error('官网详情与待收藏商品不一致');
 const page=new URL(collectionPage(serverId,orderSn,eid)),current=new URL(contents.getURL());
 if(!origins.has(current.origin)||current.pathname!==page.pathname)throw Error('官网未打开对应的商品详情');
 const cookies=savedCookies(await worker.session.cookies.get({}));
 if(!hasBoundLogin(cookies,role,[current.hostname]))return Response.json({status:2,status_code:'SESSION_TIMEOUT',msg:'请在官方窗口确认收藏角色已登录'});
 const state=equip.have_collect;
 const collectedOnSite=[true,1,'1'].includes(state);
 const known=collectedOnSite||[false,0,'0'].includes(state);
 if(known&&collectedOnSite===collected)return Response.json({status:1,collect_num:equip.collect_num});
 signal?.throwIfAborted();
 return clickCollect(contents,current,collected,identity,signal);
}

async function clickCollect(contents,page,collected,{serverId,orderSn},signal){
 const client=contents.debugger;
 client.attach('1.3');
 try{
  const frame=(await client.sendCommand('Page.getFrameTree')).frameTree.frame.id;
  await client.sendCommand('Network.enable',{maxPostDataSize:4096});
  const requests=new Map(),expectedPath=collectPath(collected);
  const label=collected?'收藏':'取消收藏';
  return await new Promise((resolve,reject)=>{
   let finished=false,clicked=false;
   function finish(error,response){
    if(finished)return;
    finished=true;clearTimeout(timer);
    client.removeListener('message',observe);
    contents.removeListener('did-navigate',onNavigate);
    signal?.removeEventListener('abort',abort);
    if(error)reject(error);else resolve(response);
   }
   function observe(_event,method,event){
    if(method==='Network.requestWillBeSent'){
     if(event.frameId!==frame||event.request.method!=='POST')return;
     let url,doc;try{url=new URL(event.request.url);doc=new URL(event.documentURL);}catch{return;}
     if(!origins.has(url.origin)||doc.origin!==page.origin||doc.pathname!==page.pathname||url.pathname!==expectedPath)return;
     const form=new URLSearchParams(event.request.postData||'');
     if(form.get('serverid')!==String(serverId)||form.get('ordersn')!==orderSn)return;
     requests.set(event.requestId,0);
    }else if(method==='Network.responseReceived'&&requests.has(event.requestId)){
     requests.set(event.requestId,event.response.status);
    }else if(method==='Network.loadingFailed'&&requests.has(event.requestId)){
     requests.delete(event.requestId);
     finish(Error('官网响应中断，请核对收藏状态'));
    }else if(method==='Network.loadingFinished'&&requests.has(event.requestId)){
     const status=requests.get(event.requestId);
     requests.delete(event.requestId);
     if(status===429||status===401){finish(null,new Response('',{status}));return;}
     if(!status||event.encodedDataLength>262144){finish(Error('收藏接口响应异常'));return;}
     void client.sendCommand('Network.getResponseBody',{requestId:event.requestId}).then(({body,base64Encoded})=>{
      const text=base64Encoded?Buffer.from(body,'base64').toString('utf8'):body;
      if(text.length>262144)throw Error('收藏接口响应异常');
      const result=JSON.parse(text);
      if(result.status_code==='AUTO_LOGIN'||String(result.status)==='8')return;
      finish(null,Response.json(result,{status}));
     }).catch(()=>finish(Error('官网收藏响应格式异常，请核对收藏状态')));
    }
   }
   function onNavigate(){
    let url;try{url=new URL(contents.getURL());}catch{return;}
    if(origins.has(url.origin)&&url.pathname==='/web/show_login'){
     finish(null,Response.json({status:2,status_code:'SESSION_TIMEOUT',msg:'官网要求重新登录'}));
    }
   }
   const abort=()=>finish(signal.reason||Error('收藏请求已取消'));
   const timer=setTimeout(()=>finish(Error(clicked?'等待官网确认收藏状态超时，请核对收藏状态':'官网页面暂未提供收藏按钮')),15000);
   client.on('message',observe);
   contents.on('did-navigate',onNavigate);
   signal?.addEventListener('abort',abort,{once:true});
   if(signal?.aborted){abort();return;}
   const script=`(()=>{
    if(location.origin!==${JSON.stringify(page.origin)}||location.pathname!==${JSON.stringify(page.pathname)})return 'wrong-page';
    const links=[...document.querySelectorAll('a[stat]')].filter(link=>link.getAttribute('stat')===${JSON.stringify('cid:tkied7ox;text:'+label)}&&link.getClientRects().length);
    if(links.length!==1)return 'waiting';
    links[0].click();
    return 'clicked';
   })()`;
   void (async()=>{
    for(let attempts=0;attempts<16&&!finished&&!signal?.aborted;attempts++){
     const result=await contents.executeJavaScript(script);
     if(result==='clicked'){clicked=true;return;}
     if(result==='wrong-page'){finish(Error('官网已离开原商品详情'));return;}
     await new Promise(resolve=>setTimeout(resolve,250));
    }
    if(!finished)finish(Error('官网页面暂未提供收藏按钮'));
   })().catch(()=>finish(Error('无法操作官网收藏按钮')));
  });
 }finally{if(client.isAttached())client.detach();}
}
module.exports={collectFromPage,collectPath};

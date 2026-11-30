'use strict';
const {detailPage}=require('../item-detail.js');
const origins=new Set(['https://xyq.cbg.163.com','https://xyq-web.cbg.163.com']);
const apiPaths=new Set(['/cgi/api/get_equip_detail','/cgi/api/get_equip_desc']);

async function loadDetailFromPage(contents,{serverId,eid},signal,{summaryOnly=false}={}){
 const page=detailPage(serverId,eid),pathname=new URL(page).pathname;
 const client=contents.debugger,requests=new Map();
 let equipReply,descriptionReply,waitingForOfficialLogin=false;
 if(!contents.getURL())await contents.loadURL('about:blank');
 signal?.throwIfAborted();
 client.attach('1.3');
 try{
  const frame=(await client.sendCommand('Page.getFrameTree')).frameTree.frame.id;
  await client.sendCommand('Network.enable');
  return await new Promise((resolve,reject)=>{
   let finished=false;
   function finish(error,value){
    if(finished)return;
    finished=true;
    clearTimeout(timer);
    client.removeListener('message',onMessage);
    contents.removeListener('did-navigate',onNavigate);
    signal?.removeEventListener('abort',abort);
    if(error)reject(error);else resolve(value);
   }
   const abort=()=>finish(signal.reason);
   const login=()=>Response.json({status:2,status_code:'SESSION_TIMEOUT',msg:'请先登录再查看'});
   function onNavigate(){
    let current;try{current=new URL(contents.getURL());}catch{return;}
    if(origins.has(current.origin)&&['/web/show_login','/cgi-bin/show_login.py'].includes(current.pathname))finish(null,login());
   }
   function onMessage(_event,method,event){
    if(method==='Network.requestWillBeSent'){
     if(event.frameId!==frame||!['XHR','Fetch'].includes(event.type))return;
     let request,doc;
     try{request=new URL(event.request.url);doc=new URL(event.documentURL);}catch{return;}
     if(!origins.has(request.origin)||!origins.has(doc.origin)||doc.pathname!==pathname||!apiPaths.has(request.pathname))return;
     if(request.searchParams.get('eid')!==eid||request.searchParams.get('serverid')!==String(serverId))return;
     requests.set(event.requestId,{detail:request.pathname.endsWith('get_equip_detail'),metadataOnly:request.searchParams.get('exclude_equip_desc')==='1'});
    }else if(method==='Network.responseReceived'){
     const request=requests.get(event.requestId);
     if(request)request.status=event.response.status;
    }else if(method==='Network.loadingFailed'){
     requests.delete(event.requestId);
    }else if(method==='Network.loadingFinished'){
     const request=requests.get(event.requestId);
     requests.delete(event.requestId);
     if(!request||event.encodedDataLength>3500000)return;
     if(request.status===429){
      finish(null,new Response('',{status:429}));
      return;
     }
     void client.sendCommand('Network.getResponseBody',{requestId:event.requestId}).then(data=>{
      if(finished)return;
      const text=data.base64Encoded?Buffer.from(data.body,'base64').toString('utf8'):data.body;
      if(text.length>3000000)return;
      const reply=JSON.parse(text);
      if(request.detail){
       if(reply.status_code==='AUTO_LOGIN'||String(reply.status)==='8'){waitingForOfficialLogin=true;return;}
       if(String(reply.status)!=='1'||summaryOnly||reply.equip?.equip_desc||!request.metadataOnly){
        finish(null,Response.json(reply,{status:request.status||200}));return;
       }
       equipReply=reply;
      }else if(typeof reply.equip_desc==='string'){descriptionReply=reply;}
      if(equipReply?.equip?.equip_desc_version&&descriptionReply?.version===equipReply.equip.equip_desc_version){
       equipReply.equip.equip_desc=descriptionReply.equip_desc;
       finish(null,Response.json(equipReply));
      }
     }).catch(()=>{});
    }
   }
   const timer=setTimeout(()=>{
    if(equipReply)finish(null,Response.json(equipReply));
    else if(waitingForOfficialLogin)finish(null,login());
    else finish(Error('等待官网商品详情超时'));
   },18000);
   client.on('message',onMessage);
   contents.on('did-navigate',onNavigate);
   signal?.addEventListener('abort',abort,{once:true});
   if(signal?.aborted){abort();return;}
   contents.loadURL(page).catch(error=>{
    if(finished)return;
    onNavigate();
    if(error?.code!=='ERR_ABORTED'&&error?.errno!==-3&&!/ERR_ABORTED/.test(error?.message||''))finish(Error('官网详情页加载失败'));
   });
  });
 }finally{if(client.isAttached())client.detach();}
}
module.exports={loadDetailFromPage};

'use strict';

const LOGIN_ORIGINS=new Set(['https://xyq.cbg.163.com','https://xyq-web.cbg.163.com']);
const PASSWORD_ORIGIN='https://dl.reg.163.com';
const PASSWORD_PAGE=/^\/webzj\/v[\d.]+\/pub\/index2_new\.html$/;

function isOfficialLoginPage(url){
 return LOGIN_ORIGINS.has(url.origin)&&url.pathname==='/web/show_login'&&!url.username&&!url.password;
}

function officialLoginPage({serverId,serverName,nickname,gameRoleId,submitted,focused,entered,phoneDeferred}){
 const url=new URL(location.href);
 if(!['https://xyq.cbg.163.com','https://xyq-web.cbg.163.com'].includes(url.origin)||url.pathname!=='/web/show_login'||url.username||url.password)return 'outside';
 if(/请输入.{0,8}验证码|人机验证|滑块验证|将军令验证|保护性冻结|账号冻结|帐号冻结/.test(document.body?.innerText||''))return 'manual';
 if(url.searchParams.get('serverid')!==serverId)return 'manual';
 const visible=node=>Boolean(node?.getClientRects().length)&&getComputedStyle(node).visibility==='visible';
 if(entered){
  if(phoneDeferred)return 'waiting';
  const controls='button, a, [role="button"]';
  const later=[...document.querySelectorAll(controls)].filter(node=>visible(node)&&node.textContent.trim()==='以后再说');
  if(later.length!==1||later[0].disabled||later[0].getAttribute('aria-disabled')==='true')return 'waiting';
  for(let dialog=later[0].parentElement;dialog&&dialog!==document.body;dialog=dialog.parentElement){
   const hasTitle=(dialog.innerText||'').includes('您尚未绑定手机号码');
   if(!hasTitle)continue;
   const hasBind=[...dialog.querySelectorAll(controls)].some(node=>visible(node)&&node.textContent.trim()==='去绑定');
   if(!hasBind)continue;
   later[0].click();
   return 'phone-deferred';
  }
  return 'waiting';
 }
 if(url.searchParams.get('step')==='urs'){
  if(submitted)return 'waiting';
  const frames=[...document.querySelectorAll('iframe')].filter(node=>{
   const source=new URL(node.src,location.href);
   return visible(node)&&source.origin==='https://dl.reg.163.com'&&/^\/webzj\/v[\d.]+\/pub\/index2_new\.html$/.test(source.pathname);
  });
  if(frames.length===1)return 'password';
  const tabs=[...document.querySelectorAll('li')].filter(node=>visible(node)&&node.textContent.trim()==='密码登录');
  if(tabs.length===1&&!tabs[0].className.split(/\s+/).some(name=>name.startsWith('current_')))tabs[0].click();
  return 'waiting';
 }
 if(!url.searchParams.has('choose_role'))return 'waiting';
 const enter=[...document.querySelectorAll('[stat^="cid:select_role_btn_enter"]')].filter(visible);
 if(enter.length!==1||enter[0].textContent.trim()!=='进入'||enter[0].disabled)return 'waiting';
 const preview=[...document.querySelectorAll('li')].filter(node=>visible(node)&&/^ID\s*[：:]\s*\d+$/.test(node.textContent.trim()));
 if(preview.length!==1)return 'waiting';
 if(preview[0].textContent.split(/[：:]/)[1].trim()===gameRoleId){
  const matchingServer=[...preview[0].parentElement.querySelectorAll('li')].some(node=>{
   const [label,value]=node.textContent.split(/[：:]/);
   return visible(node)&&label.trim()==='服务器'&&value?.trim()===serverName;
  });
  if(!matchingServer)return 'manual';
  enter[0].click();
  return 'entered';
 }
 if(focused)return 'waiting';
 const rows=[...document.querySelectorAll('[stat^="cid:select_role;text:"]')].filter(node=>visible(node)&&node.getAttribute('stat')==='cid:select_role;text:'+nickname);
 if(rows.length!==1)return 'manual';
 // CBG previews the focused role. Clicking a row that is already selected would enter it.
 rows[0].focus();
 return 'focused';
}

async function submitPassword({account,password}){
 const url=new URL(location.href);
 if(url.origin!=='https://dl.reg.163.com'||!/^\/webzj\/v[\d.]+\/pub\/index2_new\.html$/.test(url.pathname))return 'manual';
 const visible=node=>Boolean(node?.getClientRects().length)&&getComputedStyle(node).visibility==='visible';
 if(/请输入.{0,8}验证码|人机验证|滑块验证|将军令验证|保护性冻结/.test(document.body?.innerText||'')||
   [...document.querySelectorAll('input[autocomplete="one-time-code"]')].some(visible))return 'manual';
 const email=document.querySelector('input[name="email"]'),secret=document.querySelector('input[type="password"][name="password"]');
 const form=email?.closest('form');
 if(!form||secret?.closest('form')!==form||!visible(email)||!visible(secret)||email.disabled||email.readOnly||secret.disabled||secret.readOnly)return 'waiting';
 if(secret.value)return 'manual';
 const buttons=[...form.querySelectorAll('a,button')].filter(node=>visible(node)&&node.textContent.replace(/\s/g,'')==='登录');
 if(buttons.length!==1)return 'waiting';
 const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
 for(const [input,value] of [[email,account],[secret,password]]){
  setValue.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
  input.dispatchEvent(new Event('change',{bubbles:true}));
 }
 await Promise.resolve();
 if(!visible(buttons[0])||buttons[0].disabled||buttons[0].getAttribute('aria-disabled')==='true')return 'manual';
 buttons[0].click();
 return 'submitted';
}

function runPage(frame,fn,args){
 return frame.executeJavaScript(`(${fn.toString()})(${JSON.stringify(args)})`);
}

function watchPasswordLogin(flow,role){
 const contents=flow.window.webContents,serverId=String(role.server?.id),gameRoleId=String(role.gameRoleId);
 let deadline=Date.now()+30000;
 let timer,stopped=false,submitted=false,focused=false,entered=false,phoneDeferred=false;
 function stop(){stopped=true;clearTimeout(timer);}
 function manual(message='自动登录未完成，请在官方窗口按提示操作。'){flow.autoMessage=message;stop();}
 function schedule(){if(!stopped){timer=setTimeout(()=>void check(),500);timer.unref?.();}}
 async function check(){
  if(stopped)return;
  if(Date.now()>deadline)return manual();
  try{
   const main=contents.mainFrame;
   const url=new URL(main.url);
   if(!isOfficialLoginPage(url)){
    if(!LOGIN_ORIGINS.has(url.origin))return manual('官网已跳转，请在官方窗口按提示操作。');
    if(!flow.finishing)flow.autoMessage='正在确认官网会话…';
    schedule();
    return;
   }
   const action=await runPage(main,officialLoginPage,{serverId,serverName:role.server.name,nickname:role.nickname,gameRoleId,submitted,focused,entered,phoneDeferred});
   if(stopped)return;
   if(action==='manual')return manual();
   if(action==='outside'){schedule();return;}
   if(action==='entered'){
    entered=true;
    deadline=Date.now()+30000;
    flow.autoMessage='已选择绑定角色，正在等待官网确认…';
   }
   if(action==='phone-deferred'){
    phoneDeferred=true;
    deadline=Date.now()+30000;
    flow.autoMessage='已暂缓绑定手机号，正在等待官网确认登录…';
   }
   if(action==='focused')focused=true;
   if(action==='password'&&!submitted){
    flow.autoMessage='正在等待官网密码表单…';
    const frames=main.frames.filter(frame=>{
     try{const url=new URL(frame.url);return url.origin===PASSWORD_ORIGIN&&PASSWORD_PAGE.test(url.pathname);}catch{return false;}
    });
    if(frames.length===1){
     const result=await runPage(frames[0],submitPassword,{account:role.account,password:role.password});
     if(stopped)return;
     if(result==='manual')return manual();
     if(result==='submitted'){submitted=true;flow.autoMessage='已提交官网登录，等待选择绑定角色…';}
    }
   }
  }catch{
   // The iframe can be replaced while a login step is committing.
   // If a submission could have run, leave any retry to the user.
   return manual();
  }
  schedule();
 }
 if(!role.account||!role.password||!/^\d+$/.test(gameRoleId)||!/^\d+$/.test(serverId)){manual();return stop;}
 flow.autoMessage='正在切换到官网密码登录…';
 schedule();
 return stop;
}

module.exports={isOfficialLoginPage,watchPasswordLogin,officialLoginPage,submitPassword};

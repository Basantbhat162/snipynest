const names={'capture-full-page':'Visible-area PNG','capture-long-page':'Full-page PNG','capture-full-page-pdf':'Full-page PDF + PNG'};
async function shortcuts(){
  const commands=await chrome.commands.getAll();const list=document.getElementById('commandList');list.replaceChildren();
  for(const [name,title]of Object.entries(names)){
    const row=document.createElement('div'),term=document.createElement('dt'),value=document.createElement('dd');
    term.textContent=title;value.textContent=commands.find(command=>command.name===name)?.shortcut||'Not assigned';row.append(term,value);list.append(row);
  }
}
const status=document.getElementById('desktopStatus');
async function connection(){try{const result=await chrome.runtime.sendMessage({action:'desktop-control-status'});status.textContent=result.message;document.getElementById('disconnectDesktop').disabled=!result.enabled;}catch{status.textContent='Reload Companion, then try again.';}}
document.getElementById('editShortcuts').addEventListener('click',()=>void chrome.tabs.create({url:'chrome://extensions/shortcuts'}));
document.getElementById('refreshShortcuts').addEventListener('click',()=>void shortcuts().catch(error=>status.textContent=error.message));
document.getElementById('connectDesktop').addEventListener('click',async()=>{
  try{
    const granted=await chrome.permissions.request({permissions:['nativeMessaging'],origins:['<all_urls>']});
    if(!granted){status.textContent='Access was not granted. Standard captures and shortcuts remain available.';return;}
    await chrome.runtime.sendMessage({action:'desktop-control-set',enabled:true});await connection();
  }catch(error){status.textContent=error.message||String(error);}
});
document.getElementById('disconnectDesktop').addEventListener('click',async()=>{
  try{await chrome.runtime.sendMessage({action:'desktop-control-set',enabled:false});await chrome.permissions.remove({permissions:['nativeMessaging'],origins:['<all_urls>']});await connection();}catch(error){status.textContent=error.message||String(error);}
});
window.addEventListener('focus',()=>{void shortcuts();void connection();});
void shortcuts();void connection();const timer=setInterval(()=>void connection(),2000);window.addEventListener('pagehide',()=>clearInterval(timer));

// Full-page method: the one-go render needs the optional debugger permission; scroll and stitch does not.
const engineStatus=document.getElementById('engineStatus');
async function engineChoice(){
  try{
    const saved=(await chrome.storage.local.get('captureEngine')).captureEngine;
    const granted=await chrome.permissions.contains({permissions:['debugger']});
    const value=saved==='scroll'||!granted?'scroll':'render';
    for(const input of document.querySelectorAll('input[name=engine]'))input.checked=input.value===value;
    engineStatus.textContent=value==='render'?'Full pages are rendered in one go.':'Full pages are scrolled and stitched.';
  }catch{engineStatus.textContent='Reload Companion, then try again.';}
}
for(const input of document.querySelectorAll('input[name=engine]'))input.addEventListener('change',async()=>{
  try{
    if(input.value==='render'){
      const granted=await chrome.permissions.request({permissions:['debugger']});
      await chrome.storage.local.set({captureEngine:granted?'render':'scroll'});
    }else{
      await chrome.storage.local.set({captureEngine:'scroll'});
      await chrome.permissions.remove({permissions:['debugger']}).catch(()=>{});
    }
  }catch(error){engineStatus.textContent=error.message||String(error);}
  await engineChoice();
});
void engineChoice();

const names={'capture-full-page':'Visible-area PNG','capture-long-page':'Full-page PNG','capture-full-page-pdf':'Full-page PNG + PDF'};
const status=document.getElementById('shortcutStatus');
async function shortcuts(){
  const commands=await chrome.commands.getAll();const list=document.getElementById('commandList');list.replaceChildren();
  for(const [name,title]of Object.entries(names)){
    const row=document.createElement('div'),term=document.createElement('dt'),value=document.createElement('dd');
    term.textContent=title;value.textContent=commands.find(command=>command.name===name)?.shortcut||'Not set';row.append(term,value);list.append(row);
  }
}
document.getElementById('editShortcuts').addEventListener('click',()=>void chrome.tabs.create({url:'chrome://extensions/shortcuts'}).catch(()=>{status.textContent='Open chrome://extensions/shortcuts in a new tab (Brave and Edge open their own page).';}));
document.getElementById('refreshShortcuts').addEventListener('click',()=>void shortcuts().catch(error=>status.textContent=error.message));
window.addEventListener('focus',()=>void shortcuts());
void shortcuts();

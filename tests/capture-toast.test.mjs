import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
const compiled=ts.transpileModule(readFileSync(new URL("../src/components/CaptureToast.tsx",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function load(invokeImpl){
 const slots=[],effects=[],subscriptions=[],listeners=new Map(),reads=[],calls=[];
 let cursor=0,tree;
 const hooks={useState(initial){const n=cursor++;if(!(n in slots))slots[n]=initial;return [slots[n],v=>{slots[n]=typeof v==='function'?v(slots[n]):v;}];},useRef(initial){const n=cursor++;return slots[n]??(slots[n]={current:initial});},useEffect(fn,deps){const n=cursor++;if(!slots[n]||deps.some((v,i)=>v!==slots[n][i]))effects.push(fn);slots[n]=deps;}};
 const jsx=(type,props)=>({type,props});
 const modules={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  '@tauri-apps/api/core':{invoke:async(name,args)=>{calls.push({name,args});if(name==='get_clips')return new Promise(resolve=>reads.push(resolve));if(name==='get_pad_unread')return 1;if(name==='get_preferences')return {padPrivacy:false};return invokeImpl?.(name,args);}},
  '@tauri-apps/api/event':{listen:(name,handler)=>new Promise(resolve=>{listeners.set(name,handler);subscriptions.push(()=>resolve(()=>listeners.delete(name)));})},
  '../lib/useNativeDrag':{useNativeDrag:start=>({onPointerMove:start})},'./ClipThumb':{ClipThumb:'img'},
  '../lib/clipText':{ICONS:new Proxy({},{get:()=>'i'}),detail:clip=>clip.clip_type==='file'?'2 MB':(clip.dimensions??'Image')},
  './CaptureToast.css':{}};
 const exports={};new Function('require','exports',compiled)(name=>{assert.ok(name in modules,name);return modules[name];},exports);
 return {exports,slots,effects,subscriptions,listeners,reads,calls,setCursor:v=>cursor=v,get tree(){return tree;},set tree(v){tree=v;}};
}
async function fixture(invokeImpl){
 const m=load(invokeImpl);
 const render=()=>{m.setCursor(0);m.tree=m.exports.CaptureToast();return m.tree;};
 const previous=globalThis.window;globalThis.window={addEventListener(){},removeEventListener(){}};
 render();const cleanups=m.effects.splice(0).map(fn=>fn());
 const flush=async()=>{await tick();render();};
 const nodes=()=>{const found=[];const walk=n=>{if(Array.isArray(n))return n.forEach(walk);if(n&&typeof n==='object'){found.push(n);walk(n.props?.children);}};walk(m.tree);return found;};
 const button=label=>nodes().find(n=>n.type==='button'&&(n.props['aria-label']===label||[].concat(n.props.children).includes(label)));
 const ready=async clip=>{m.subscriptions.forEach(done=>done());await flush();m.reads[0]([clip]);await flush();};
 return {calls:m.calls,reads:m.reads,listeners:m.listeners,flush,render,nodes,button,ready,cleanup(){cleanups.forEach(fn=>fn?.());globalThis.window=previous;}};
}

test('toast attaches arrival listeners before reading and ignores an older image response',async()=>{
 const toast=await fixture();try{
  assert.equal(toast.reads.length,0);
  await toast.ready({id:'first',clip_type:'image'});
  toast.listeners.get('pad-updated')({payload:{copied:true}});await toast.flush();
  assert.equal(toast.reads.length,2);
  toast.listeners.get('pad-updated')({payload:{copied:true}});await toast.flush();
  toast.reads[2]([{id:'latest',clip_type:'image'}]);await toast.flush();toast.reads[1]([{id:'older',clip_type:'image'}]);await toast.flush();
  assert.equal(toast.nodes().find(n=>n.type==='img').props.clip.id,'latest');
 }finally{toast.cleanup();}
});

test('the picture starts one native share per gesture, and Dismiss and Open Library work',async()=>{
 const toast=await fixture();try{
  await toast.ready({id:'image',clip_type:'image'});
  const thumb=toast.nodes().find(n=>n.props?.className==='thumb');
  thumb.props.onPointerMove();thumb.props.onPointerMove();
  assert.equal(toast.calls.filter(c=>c.name==='start_native_drag').length,1);
  toast.render();
  assert.equal(toast.button('Open Library').props.disabled,true,'no window action while sharing');
  await toast.flush();
  toast.button('Open Library').props.onClick();
  assert.deepEqual(toast.calls.at(-1),{name:'open_from_pad',args:undefined});
  toast.button('Dismiss').props.onClick();
  assert.equal(toast.calls.filter(c=>c.name==='dismiss_capture_pad').length,1);
 }finally{toast.cleanup();}
});

test('Edit opens the shown image in the editor; a PDF offers Open instead',async()=>{
 const toast=await fixture();try{
  await toast.ready({id:'image',clip_type:'image'});
  toast.button('Edit').props.onClick();
  assert.deepEqual(toast.calls.at(-1),{name:'open_from_pad',args:{quickCropId:'image'}});
  toast.listeners.get('pad-updated')({payload:{copied:false}});await toast.flush();
  toast.reads[1]([{id:'pdf',clip_type:'file'}]);await toast.flush();
  assert.equal(toast.button('Edit'),undefined);
  toast.button('Open').props.onClick();
  assert.deepEqual(toast.calls.at(-1),{name:'open_clip_file',args:{id:'pdf'}});
 }finally{toast.cleanup();}
});

test('Save as asks Rust for the dialog and names the saved file',async()=>{
 const toast=await fixture(name=>name==='save_clip_as'?'C:\\Users\\Someone\\Pictures\\shot.jpg':undefined);try{
  await toast.ready({id:'image',clip_type:'image',dimensions:'800x600'});
  toast.button('Save as…').props.onClick();
  assert.deepEqual(toast.calls.at(-1),{name:'save_clip_as',args:{id:'image'}});
  await toast.flush();await toast.flush();
  assert.ok(toast.nodes().some(n=>n.type==='small'&&n.props.children==='Saved as shot.jpg'));
 }finally{toast.cleanup();}
});

test('the toast says what happened to the capture',()=>{
 const {toastText}=load().exports;
 const image={clip_type:'image',dimensions:'800 × 600'};
 assert.deepEqual(toastText(image,{copied:true},1,false),{icon:'check',title:'Copied to clipboard',sub:'800 × 600 · in Library'});
 assert.deepEqual(toastText(image,{copied:false},3,false),{icon:'save',title:'Saved to Library',sub:'800 × 600 · 3 new'});
 assert.equal(toastText(image,null,0,false).title,'Copied to clipboard','an image arriving from the clipboard is on it');
 // Recordings say where their file is: Videos for screen recordings, Downloads for the browser's.
 const video={clip_type:'video',dimensions:'1920x1080',char_count:0,byte_size:3*1024*1024,duration_ms:42000};
 assert.match(toastText({...video,source_app:'SnipyNest'},null,1,false).sub,/in Videos$/);
 assert.equal(toastText({...video,source_app:'SnipyNest Companion'},null,1,false).title,'Browser recording added');
 assert.match(toastText({...video,source_app:'SnipyNest Companion'},null,1,false).sub,/in Downloads$/);
 assert.equal(toastText({clip_type:'file'},{copied:true},1,false).title,'PDF saved to Library');
 assert.equal(toastText(image,{copied:true},4,true).sub,'800 × 600 · saving paused');
 assert.equal(toastText(null,null,0,false).title,'Your captures appear here');
 assert.equal(toastText(null,null,0,false,'Page Up').sub,'Snip with Page Up','the hint names the snip shortcut the person chose');
});

test('Delete moves the capture to Trash and Undo restores it; a new capture ends the Undo',async()=>{
 const toast=await fixture(async()=>undefined);try{
  await toast.ready({id:'shot',clip_type:'image',dimensions:'800 × 600'});
  toast.button('Move the capture to Trash').props.onClick();await toast.flush();
  assert.deepEqual(toast.calls.filter(c=>c.name==='trash_clip').map(c=>c.args),[{id:'shot'}]);
  assert.ok(toast.nodes().some(n=>n.type==='b'&&[].concat(n.props.children).includes('Moved to Trash')));
  assert.equal(toast.button('Move the capture to Trash'),undefined,'Delete is replaced by Undo');
  toast.button('Undo').props.onClick();await toast.flush();
  assert.deepEqual(toast.calls.filter(c=>c.name==='restore_clip').map(c=>c.args),[{id:'shot'}]);
  assert.ok(toast.button('Move the capture to Trash'),'the capture is back with its actions');
  toast.button('Move the capture to Trash').props.onClick();await toast.flush();
  toast.listeners.get('pad-updated')({payload:{copied:true}});await toast.flush();
  assert.equal(toast.button('Undo'),undefined,'a new arrival replaces the deleted one');
 }finally{toast.cleanup();}
});

test('a toast shown again (closing the Library) never repeats an old "Moved to Trash"',async()=>{
 const toast=await fixture(async()=>undefined);try{
  await toast.ready({id:'shot',clip_type:'image',dimensions:'800 × 600'});
  toast.button('Move the capture to Trash').props.onClick();await toast.flush();
  assert.ok(toast.button('Undo'));
  toast.listeners.get('pad-shown')();await toast.flush();
  assert.equal(toast.button('Undo'),undefined,'the old Undo is gone');
  assert.ok(!toast.nodes().some(n=>n.type==='b'&&[].concat(n.props.children).includes('Moved to Trash')));
  toast.reads.at(-1)([{id:'older',clip_type:'image',dimensions:'640 × 480'}]);await toast.flush();
  assert.equal(toast.nodes().find(n=>n.type==='img').props.clip.id,'older','it shows the latest capture still in the Library');
  assert.ok(toast.nodes().some(n=>n.type==='b'&&[].concat(n.props.children).includes('Latest capture')),'and does not claim it was just copied');
 }finally{toast.cleanup();}
});

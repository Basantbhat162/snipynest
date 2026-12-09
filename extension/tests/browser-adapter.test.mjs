import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const styles = new Map();
function pageNode(position, top = 'auto', boundsTop = 0) {
  const values = new Map([['visibility', ['visible', 'important']]]);
  return {
    position, top,
    style: {
      getPropertyValue: key => values.get(key)?.[0] || '',
      getPropertyPriority: key => values.get(key)?.[1] || '',
      setProperty: (key, value, priority) => values.set(key, [value, priority]),
      removeProperty: key => values.delete(key),
    },
    getBoundingClientRect: () => ({ top: boundsTop, bottom: boundsTop + 50 }),
  };
}
const fixed = pageNode('fixed');
const stickyInFlow = pageNode('sticky', '0px', 500);
let listener;
let commandListener;
let failCapture = false;
let focused = true;
let currentUrl = 'https://example.test/page';
let offscreenOpen = false;
let frames = [];
let metrics;
globalThis.window = {
  innerWidth: 1000, innerHeight: 800, devicePixelRatio: 1, scrollX: 42, scrollY: 300,
  scrollTo({ left, top }) { this.scrollX = left; this.scrollY = Math.min(top, 1100); },
};
globalThis.document = {
  body: { scrollHeight: 1900, offsetHeight: 1900 },
  documentElement: { scrollHeight: 1900, offsetHeight: 1900 },
  head: { append(node) { styles.set(node, true); } },
  createElement: () => ({ remove() { styles.delete(this); } }),
  querySelectorAll: () => [fixed, stickyInFlow],
};
globalThis.getComputedStyle = node => ({ position: node.position, top: node.top, bottom: 'auto' });
// Pages paint about every 16 ms.
globalThis.requestAnimationFrame = callback => setTimeout(callback, 16);
globalThis.chrome = {
  runtime: {
    id: 'companion', getURL: path => `chrome-extension://companion/${path}`,
    getContexts: async () => offscreenOpen ? [{}] : [],
    sendMessage: async message => {
      if (message.target !== 'offscreen') return {};
      if (message.action === 'start') { frames = []; metrics = message.data; }
      if (message.action === 'append') frames.push(message.data.y);
      return { success: true, width: 1000, height: 1900 };
    },
    onMessage: { addListener(callback) { listener = callback; } },
  },
  scripting: { executeScript: async ({func,args}) => {
    // Injection has no module closure, crosses JSON, and may lose thrown errors.
    try {
      const run = vm.runInThisContext(`(${func.toString()})`);
      const value = await run(...JSON.parse(JSON.stringify(args)));
      return [{result:value === undefined ? null : JSON.parse(JSON.stringify(value))}];
    } catch { return [{result:null}]; }
  } },
  tabs: {
    query: async () => [{ id: 7, windowId: 3, url: currentUrl }],
    captureVisibleTab: async () => { if (failCapture) throw new Error('Capture permission was revoked'); return 'data:image/png;base64,frame'; },
  },
  windows: { get: async () => ({ focused }) },
  offscreen: {
    createDocument: async () => { offscreenOpen = true; },
    closeDocument: async () => { offscreenOpen = false; },
  },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  commands: { onCommand: { addListener(callback) {commandListener=callback;} } },
};
await import('../background.js');
function request(action, options = {}) { return new Promise(resolve => listener({ action, ...options }, { id: 'companion' }, resolve)); }

test('shortcuts select visible PNG, full PNG and full PDF independently of saved popup mode', async () => {
  const storage=chrome.storage;
  chrome.storage={local:{get:async()=>({captureSettings:{mode:'feed',format:'pdf'}})}};
  try {
    for(const [command,height,format] of [['capture-full-page',800,'png'],['capture-long-page',1900,'png'],['capture-full-page-pdf',1900,'pdf']]) {
      commandListener(command,{id:7,windowId:3,url:currentUrl});
      do { await new Promise(resolve=>setTimeout(resolve,30)); } while((await request('capture-status')).busy);
      assert.equal(metrics.totalHeight,height);assert.equal(metrics.outputFormat,format);
      assert.equal(window.scrollY,300);assert.equal(styles.size,0);
    }
  } finally {chrome.storage=storage;}
});

test('a capture nobody could copy opens no window and waits for the next popup, which copies it once', async () => {
  const send = chrome.runtime.sendMessage;
  let popup = false, opened = 0, badge = '';
  const create = chrome.windows.create, setBadge = chrome.action.setBadgeText;
  chrome.windows.create = async () => { opened++; };
  chrome.action.setBadgeText = async ({text}) => { badge = text; };
  chrome.runtime.sendMessage = async message => message.target === 'popup' && message.action === 'deliver-capture' ? {accepted:popup} : message.target === 'offscreen' && message.action === 'finish'
    ? {success:true,copied:false,warning:'Clipboard denied',resultId:'capture-delivery',resultAvailable:true,width:1000,height:800}
    : send(message);
  try {
    const result = await request('capture-full-page',{mode:'visible'});
    assert.equal(result.success,true);
    assert.equal(opened,0,'No "Your capture" window opens');
    assert.equal(badge,'PNG');
    const status = await request('capture-status');
    assert.equal(status.copyPending,'capture-delivery');
    assert.match(status.message,/Click the SnipyNest button to copy/);
    assert.equal((await request('claim-copy',{resultId:'wrong'})).success,false);
    assert.equal((await request('claim-copy',{resultId:'capture-delivery'})).success,true);
    assert.equal((await request('claim-copy',{resultId:'capture-delivery'})).success,false,'Copied once');
    assert.equal((await request('copy-complete',{resultId:'capture-delivery'})).success,true);
    const copied = await request('capture-status');
    assert.equal(copied.warning,undefined); assert.equal(copied.copyPending,undefined); assert.equal(badge,'');
    // A focused popup owns the copy: nothing is left pending.
    popup = true;
    const handed = await request('capture-full-page',{mode:'visible'});
    assert.equal(handed.copied,'popup');
    assert.equal((await request('capture-status')).copyPending,undefined);
    assert.equal(opened,0);
  } finally {chrome.windows.create=create;chrome.action.setBadgeText=setBadge;chrome.runtime.sendMessage=send;offscreenOpen=false;}
});

test('a new capture drops the copy still waiting for an older one', async () => {
  const send = chrome.runtime.sendMessage;
  let finishes = 0;
  chrome.runtime.sendMessage = async message => message.target === 'offscreen' && message.action === 'finish'
    ? {success:true,copied:false,resultId:`older-${++finishes}`,resultAvailable:true,width:1000,height:800}
    : message.target === 'popup' ? {accepted:false} : send(message);
  try {
    await request('capture-full-page',{mode:'visible'});
    assert.equal((await request('capture-status')).copyPending,'older-1');
    await request('capture-full-page',{mode:'visible'});
    assert.equal((await request('claim-copy',{resultId:'older-1'})).success,false);
    assert.equal((await request('capture-status')).copyPending,'older-2');
  } finally {chrome.runtime.sendMessage=send;offscreenOpen=false;}
});

test('capture keeps its base style free of animation pauses and preserves large pinned scenes', async () => {
  const query = document.querySelectorAll, capture = chrome.tabs.captureVisibleTab;
  const scene = pageNode('fixed');
  scene.getBoundingClientRect=()=>({width:1000,height:700,top:0,bottom:700});
  document.querySelectorAll=()=>[fixed,scene];
  chrome.tabs.captureVisibleTab=async()=>{
    assert.equal(scene.style.getPropertyValue('visibility'),'visible');
    assert.doesNotMatch(window.__omnicopyCapture.style.textContent,/animation-play-state:paused/);
    freezeSeen.push(Boolean(window.__omnicopyCapture.freeze));
    return 'data:image/png;base64,frame';
  };
  const freezeSeen = [];
  try {
    const result = await request('capture-full-page',{slow:true});
    assert.equal(result.success,true,result.error);
    assert.equal(metrics.settleMs,1400);
    // Pause animations is on by default, as its own removable style; it can be turned off.
    assert.ok(freezeSeen.every(Boolean));
    freezeSeen.length = 0;
    assert.equal((await request('capture-full-page',{freeze:false})).success,true);
    assert.ok(freezeSeen.length && !freezeSeen.some(Boolean));
  } finally {document.querySelectorAll=query;chrome.tabs.captureVisibleTab=capture;}
});

test('normal pages use the actual scrolling element instead of overflowing body dimensions', async () => {
  document.scrollingElement = {scrollHeight:1900};
  document.body.offsetHeight = 3000;
  try {
    const result = await request('capture-full-page');
    assert.equal(result.success,true,result.error);
    assert.equal(metrics.totalHeight,1900);
  } finally {document.body.offsetHeight=1900;delete document.scrollingElement;}
});

test('Chrome adapter restores horizontal/vertical position, pinned visibility, styles, and offscreen document', async () => {
  const result = await request('capture-full-page');
  assert.equal(result.success, true);
  assert.deepEqual(frames, [0, 800, 1100]);
  assert.equal(window.scrollX, 42);
  assert.equal(window.scrollY, 300);
  assert.equal(window.__omnicopyCapture, undefined);
  assert.equal(styles.size, 0);
  assert.equal(offscreenOpen, false);
  assert.equal(fixed.style.getPropertyValue('visibility'), 'visible');
  assert.equal(fixed.style.getPropertyPriority('visibility'), 'important');
  assert.equal(stickyInFlow.style.getPropertyValue('visibility'), 'visible');
});

test('Chrome adapter restores modified page on capture API failure', async () => {
  failCapture = true;
  assert.match((await request('capture-full-page')).error, /permission was revoked/);
  assert.equal(window.scrollY, 300);
  assert.equal(window.scrollX, 42);
  assert.equal(styles.size, 0);
  assert.equal(window.__omnicopyCapture, undefined);
  assert.equal(offscreenOpen, false);
});

test('extension popup uses MV3-compatible external scripts and module worker/offscreen', async () => {
  const root = new URL('../', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const popup = await readFile(new URL('popup.html', root), 'utf8');
  const offscreen = await readFile(new URL('offscreen.html', root), 'utf8');
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.minimum_chrome_version, '116');
  assert.match(popup, /<script src="popup\.js" defer><\/script>/);
  assert.doesNotMatch(popup, /<script>/);
  assert.doesNotMatch(popup, /onclick=/);
  assert.match(offscreen, /type="module" src="offscreen\.js"/);
});

 test('focus changes and same-document URL changes do not discard the capture', async () => {
   failCapture = false; focused = false;
   const originalScroll = window.scrollTo;
   window.scrollTo = function(position) { originalScroll.call(this, position); currentUrl = 'https://example.test/page#section'; };
   const result = await request('capture-full-page');
   assert.equal(result.success, true, result.error);
   window.scrollTo = originalScroll; focused = true;
 });

test('visible capture preserves the current scroll and captures just one viewport', async () => {
  failCapture = false;
  const result = await request('capture-full-page', {mode:'visible'});
  assert.equal(result.success,true,result.error);
  assert.equal(metrics.totalHeight,800);
  assert.deepEqual(frames,[0]);
  assert.equal(window.scrollY,300);
  assert.equal(window.scrollX,42);
});

test('feed capture is bounded to five viewports and restores the page', async () => {
  const originalScroll=window.scrollTo;
  const originalHeight=document.documentElement.scrollHeight;
  document.documentElement.scrollHeight=100000;
  window.scrollTo=function({left,top}){this.scrollX=left;this.scrollY=top;};
  try {
    const result=await request('capture-full-page',{mode:'feed'});
    assert.equal(result.success,true,result.error);
    assert.equal(metrics.totalHeight,4000);
    assert.deepEqual(frames,[0,800,1600,2400,3200]);
    assert.equal(window.scrollY,300);
  } finally {window.scrollTo=originalScroll;document.documentElement.scrollHeight=originalHeight;}
});

test('selected scroll panel captures its own bounds and restores its original position',async()=>{
  const panel={scrollHeight:1050,clientHeight:400,clientWidth:500,clientLeft:2,clientTop:2,scrollTop:75,
    getBoundingClientRect:()=>({left:98,top:98}),parentElement:document.body};
  let scrollTop=75;
  Object.defineProperty(panel,'scrollTop',{get:()=>scrollTop,set:value=>{scrollTop=Math.min(value,650);}});
  const originalCreate=document.createElement, originalStyle=globalThis.getComputedStyle;
  document.createElement=()=>({style:{},remove(){styles.delete(this);}});
  document.documentElement.append=node=>styles.set(node,true);
  document.addEventListener=(kind,handler)=>{if(kind==='click')queueMicrotask(()=>handler({target:panel,preventDefault(){},stopPropagation(){}}));};
  document.removeEventListener=()=>{};
  globalThis.getComputedStyle=node=>node===panel?{overflowY:'auto'}:originalStyle(node);
  try {
    const result=await request('capture-full-page',{mode:'region'});
    assert.equal(result.success,true,result.error);
    assert.deepEqual(frames,[0,400,650]);
    assert.deepEqual(metrics.region,{x:100,y:100,width:500,height:400,windowWidth:1000,windowHeight:800});
    assert.equal(panel.scrollTop,75);
    assert.equal(window.scrollY,300);
    assert.equal(styles.size,0);
  } finally {document.createElement=originalCreate;globalThis.getComputedStyle=originalStyle;}
});

test('manual scrolling during a screenshot aborts rather than stitching wrong rows',async()=>{
  const original=chrome.tabs.captureVisibleTab;
  chrome.tabs.captureVisibleTab=async()=>{window.scrollY+=40;return 'data:image/png;base64,frame';};
  try {
    const result=await request('capture-full-page');
    assert.equal(result.success,false);
    assert.match(result.error,/scroll|moved/i);
    assert.equal(window.scrollY,300);
  } finally {chrome.tabs.captureVisibleTab=original;}
});

test('scroll positions are sampled after asynchronous scrolling settles', async () => {
  const original = window.scrollTo;
  window.scrollTo = function(position) { setTimeout(() => original.call(this, position), 20); };
  try {
    const result = await request('capture-full-page');
    assert.equal(result.success, true, result.error);
    assert.deepEqual(frames, [0, 800, 1100]);
  } finally { window.scrollTo = original; await new Promise(resolve => setTimeout(resolve, 30)); }
});

test('full-page capture detects the main inner scrolling panel', async () => {
  const query = document.querySelectorAll, computed = globalThis.getComputedStyle;
  const rootHeight = document.documentElement.scrollHeight;
  const bodyHeight = document.body.scrollHeight;
  let top = 75;
  const panel = { clientWidth:900,clientHeight:700,scrollHeight:2100,clientLeft:0,clientTop:0,
    getBoundingClientRect:()=>({left:50,top:50,width:900,height:700}),
    get scrollTop(){return top;},set scrollTop(value){top=Math.min(value,1400);} };
  document.documentElement.scrollHeight=document.body.scrollHeight=800;
  document.querySelectorAll=()=>[panel];
  globalThis.getComputedStyle=node=>node===panel?{overflowY:'auto',visibility:'visible',display:'block'}:computed(node);
  try {
    const result=await request('capture-full-page');
    assert.equal(result.success,true,result.error);
    assert.equal(metrics.totalHeight,2100);
    assert.equal(metrics.region.width,900);
    assert.deepEqual(frames,[0,700,1400]);
    assert.equal(top,75);
  } finally {document.querySelectorAll=query;globalThis.getComputedStyle=computed;document.documentElement.scrollHeight=rootHeight;document.body.scrollHeight=bodyHeight;}
});


test('a shortcut capture is copied in the focused page, in chunks, with the SnipyNest marker', async () => {
  const send = chrome.runtime.sendMessage;
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const oldFocus = document.hasFocus, oldItem = globalThis.ClipboardItem;
  const written = [];
  const chunkRequests = [];
  document.hasFocus = () => true;
  globalThis.ClipboardItem = class { constructor(data) { this.data=data; } };
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{write:async items=>{ written.push(items[0].data); }}}});
  // Three PNG chunks and one PDF chunk; the page joins them.
  // Parts are cut at whole 3-byte groups, as the offscreen document cuts them, so only the last is padded.
  const png = [btoa('synthe'), btoa('tic PN'), btoa('G by parts')];
  chrome.runtime.sendMessage = async message => {
    if(message.target==='popup') return {accepted:false};
    if(message.target==='offscreen' && message.action==='finish') return {success:true,copied:false,resultAvailable:true,resultId:'ready',width:1000,height:800};
    if(message.target==='offscreen' && message.action==='clipboard-chunk') {
      chunkRequests.push(`${message.data.kind}${message.data.index}`);
      assert.equal(message.data.resultId,'ready');
      return message.data.kind === 'png' ? {success:true,count:3,part:png[message.data.index]} : {success:true,count:1,part:btoa('%PDF')};
    }
    return send(message);
  };
  try {
    const result=await request('capture-full-page',{mode:'visible'});
    assert.equal(result.copied,true,result.error); assert.equal(written.length,1);
    assert.deepEqual(chunkRequests,['png0','png1','png2','pdf0']);
    const data = written[0];
    assert.equal(await data['image/png'].text(),'synthetic PNG by parts');
    assert.equal(await data['web application/x-snipynest-capture'].text(),'ready');
    assert.equal(await data['web application/x-snipynest-capture-pdf'].text(),'%PDF');
    assert.equal(window.__snipynestTransfer,undefined,'Staged parts are dropped after the copy');
    assert.equal((await request('capture-status')).copied,true);
    // Without focus nothing is moved into the page at all.
    document.hasFocus=()=>false; chunkRequests.length = 0;
    assert.equal((await request('capture-full-page',{mode:'visible'})).copied,false);
    assert.equal(written.length,1); assert.deepEqual(chunkRequests,[]);
  } finally {
    chrome.runtime.sendMessage=send; document.hasFocus=oldFocus; globalThis.ClipboardItem=oldItem;
    if(previousNavigator) Object.defineProperty(globalThis,'navigator',previousNavigator); else delete globalThis.navigator;
  }
});

test('a page dialog that never answers ends the capture instead of blocking every later one', async () => {
  const execute = chrome.scripting.executeScript;
  const realTimeout = globalThis.setTimeout;
  // The page script never returns (an alert is open); time runs fast for this test.
  chrome.scripting.executeScript = () => new Promise(() => {});
  globalThis.setTimeout = (fn, ms, ...rest) => realTimeout(fn, Math.min(ms, 5), ...rest);
  try {
    const result = await request('capture-full-page',{mode:'visible'});
    assert.equal(result.success,false);
    assert.match(result.error,/did not respond/);
  } finally { chrome.scripting.executeScript = execute; globalThis.setTimeout = realTimeout; }
  assert.equal((await request('capture-full-page',{mode:'visible'})).success,true,'The next capture runs');
});

test('page preparation errors survive Chrome injection serialization and restore page state', async () => {
  const execute = chrome.scripting.executeScript, query = document.querySelectorAll;
  const computed = globalThis.getComputedStyle;
  const panel = () => ({clientWidth:900,clientHeight:700,scrollHeight:2100,clientLeft:0,clientTop:0,
    getBoundingClientRect:()=>({left:50,top:50,width:900,height:700}),scrollTop:0});
  document.querySelectorAll=()=>[panel(),panel()];
  globalThis.getComputedStyle=()=>({overflowY:'auto',visibility:'visible',display:'block'});
  // Chrome may fulfill the injection with no useful result when page code rejects.
  // Execute the production function, with JSON serialization and that failure contract.
  chrome.scripting.executeScript=async ({func,args})=>{
    try {const value=await func(...args);return [{result:value===undefined?null:JSON.parse(JSON.stringify(value))}];}
    catch {return [{result:null}];}
  };
  const originalCreate=document.createElement;
  document.createElement=()=>({style:{},remove(){styles.delete(this);}});
  document.documentElement.append=node=>styles.set(node,true);
  // A chosen panel that is entirely below the window cannot be captured: the page says why.
  const hidden={...panel(),getBoundingClientRect:()=>({left:50,top:5000,width:900,height:700})};
  document.addEventListener=(kind,handler)=>{if(kind==='click')queueMicrotask(()=>handler({target:hidden,preventDefault(){},stopPropagation(){}}));};
  document.removeEventListener=()=>{};
  try {
    const result=await request('capture-full-page',{mode:'region'});
    assert.equal(result.success,false);
    assert.match(result.error,/Scroll the panel into view/);
    assert.doesNotMatch(result.error,/Cannot read properties/);
    assert.equal(window.__omnicopyCapture,undefined);
    assert.equal(styles.size,0);
  } finally {chrome.scripting.executeScript=execute;document.querySelectorAll=query;globalThis.getComputedStyle=computed;document.createElement=originalCreate;}
});

test('several scrolling panels no longer stop the capture: the largest one is captured', async () => {
  const query = document.querySelectorAll, computed = globalThis.getComputedStyle;
  const rootHeight = document.documentElement.scrollHeight, bodyHeight = document.body.scrollHeight;
  const panel = (width, height) => { let top = 0; return {clientWidth:width,clientHeight:height,scrollHeight:height*2,clientLeft:0,clientTop:0,
    getBoundingClientRect:()=>({left:0,top:50,width,height}),get scrollTop(){return top;},set scrollTop(value){top=Math.min(value,height);}}; };
  const small = panel(420, 700), large = panel(560, 700);
  document.documentElement.scrollHeight=document.body.scrollHeight=800;
  document.querySelectorAll=()=>[small, large];
  globalThis.getComputedStyle=node=>node===small||node===large?{overflowY:'auto',visibility:'visible',display:'block'}:computed(node);
  try {
    const result=await request('capture-full-page');
    assert.equal(result.success,true,result.error);
    assert.equal(metrics.region.width,560);
    assert.equal(metrics.totalHeight,1400);
  } finally {document.querySelectorAll=query;globalThis.getComputedStyle=computed;document.documentElement.scrollHeight=rootHeight;document.body.scrollHeight=bodyHeight;}
});

test('a panel that runs past the window is trimmed to what shows instead of refused', async () => {
  const query = document.querySelectorAll, computed = globalThis.getComputedStyle;
  const rootHeight = document.documentElement.scrollHeight, bodyHeight = document.body.scrollHeight;
  let top = 0;
  // A 100vh panel under a 64 px header: its last 64 px are below the window.
  const panel = {clientWidth:1000,clientHeight:800,scrollHeight:2400,clientLeft:0,clientTop:0,
    getBoundingClientRect:()=>({left:0,top:64,width:1000,height:800}),get scrollTop(){return top;},set scrollTop(value){top=Math.min(value,1600);}};
  document.documentElement.scrollHeight=document.body.scrollHeight=800;
  document.querySelectorAll=()=>[panel];
  globalThis.getComputedStyle=node=>node===panel?{overflowY:'auto',visibility:'visible',display:'block'}:computed(node);
  try {
    const result=await request('capture-full-page');
    assert.equal(result.success,true,result.error);
    assert.deepEqual(metrics.region,{x:0,y:64,width:1000,height:736,windowWidth:1000,windowHeight:800});
    assert.equal(metrics.totalHeight,2336);
    assert.match(result.notice,/trimmed/);
    assert.deepEqual(frames,[0,736,1472,1600]);
    assert.equal(top,0);
  } finally {document.querySelectorAll=query;globalThis.getComputedStyle=computed;document.documentElement.scrollHeight=rootHeight;document.body.scrollHeight=bodyHeight;}
});

test('a client-side route change during capture stops instead of stitching two pages', async () => {
  const original = window.scrollTo;
  window.scrollTo = function(position) { original.call(this, position); if (this.scrollY >= 800) currentUrl = 'https://example.test/other'; };
  try {
    const result = await request('capture-full-page');
    assert.equal(result.success, false);
    assert.match(result.error, /page changed/);
    assert.equal(window.__omnicopyCapture, undefined);
  } finally { window.scrollTo = original; currentUrl = 'https://example.test/page'; }
});

test('In 3 seconds counts down, then captures the visible area; Cancel stops the countdown', async () => {
  const statuses = [], send = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async message => { if (message.target === 'popup') statuses.push(message.status); return send(message); };
  const timeout = globalThis.setTimeout;
  // Run the countdown fast: the one-second steps are not what this test checks.
  globalThis.setTimeout = (fn, ms, ...rest) => timeout(fn, ms === 1000 ? 1 : ms, ...rest);
  try {
    const result = await request('capture-full-page', {mode:'visible', delay:3});
    assert.equal(result.success, true, result.error);
    assert.deepEqual(statuses.filter(s => s.phase === 'waiting').map(s => s.seconds), [3, 2, 1]);
    assert.deepEqual(frames, [0]);
    globalThis.setTimeout = timeout;
    const pending = request('capture-full-page', {mode:'visible', delay:3});
    await new Promise(resolve => timeout(resolve, 20));
    await request('cancel-capture');
    const cancelled = await pending;
    assert.equal(cancelled.success, false);
    assert.match(cancelled.error, /cancelled/);
  } finally { chrome.runtime.sendMessage = send; globalThis.setTimeout = timeout; }
});

test('Area captures the dragged box from one frame and removes the selection layer', async () => {
  const originalCreate = document.createElement, appended = new Set();
  let layer;
  document.createElement = () => { const node = {style:{},listeners:{},addEventListener(type,fn){this.listeners[type]=fn;},remove(){appended.delete(this);styles.delete(this);}}; layer ??= node; return node; };
  document.documentElement.append = (...nodes) => nodes.forEach(node => appended.add(node));
  document.addEventListener = () => {}; document.removeEventListener = () => {};
  const frame = globalThis.requestAnimationFrame;
  try {
    layer = undefined;
    const pending = request('capture-full-page', {mode:'area'});
    await new Promise(resolve => setTimeout(resolve, 20));
    const picker = [...appended].find(node => node.listeners.pointerdown);
    picker.listeners.pointerdown({button:0,clientX:300,clientY:100,preventDefault(){}});
    picker.listeners.pointerup({clientX:100,clientY:400});
    const result = await pending;
    assert.equal(result.success, true, result.error);
    assert.deepEqual(metrics.region, {x:100,y:100,width:200,height:300,windowWidth:1000,windowHeight:800});
    assert.equal(metrics.totalHeight, 300);
    assert.deepEqual(frames, [0]);
    assert.equal([...appended].length, 0);
    assert.equal(window.scrollY, 300);
  } finally { document.createElement = originalCreate; globalThis.requestAnimationFrame = frame; }
});

test('a new capture recovers page state left by an interrupted worker',async()=>{
 let restored=0;
 window.__omnicopyCapture={token:'old-worker-session',restore(){restored++;delete window.__omnicopyCapture;}};
 try {const result=await request('capture-full-page',{mode:'visible'});assert.equal(result.success,true,result.error);assert.equal(restored,1);assert.equal(window.__omnicopyCapture,undefined);assert.equal(styles.size,0);} finally {delete window.__omnicopyCapture;}
});

test('inner-panel capture includes its pinned header once and restores its visibility',async()=>{
 const query=document.querySelectorAll,computed=globalThis.getComputedStyle,capture=chrome.tabs.captureVisibleTab;
 const rootHeight=document.documentElement.scrollHeight,bodyHeight=document.body.scrollHeight;let top=75,captures=0;
 const header=pageNode('sticky','0px',50);header.getBoundingClientRect=()=>({left:50,top:50,width:900,height:40,bottom:90});
 const panel={clientWidth:900,clientHeight:700,scrollHeight:2100,clientLeft:0,clientTop:0,contains:node=>node===header,getBoundingClientRect:()=>({left:50,top:50,width:900,height:700}),get scrollTop(){return top;},set scrollTop(value){top=Math.min(value,1400);}};
 document.documentElement.scrollHeight=document.body.scrollHeight=800;document.querySelectorAll=()=>[panel,header];
 globalThis.getComputedStyle=node=>node===panel?{overflowY:'auto',visibility:'visible',display:'block'}:computed(node);
 chrome.tabs.captureVisibleTab=async()=>{assert.equal(header.style.getPropertyValue('visibility'),captures===0?'visible':'hidden');captures++;return 'data:image/png;base64,frame';};
 try{const result=await request('capture-full-page');assert.equal(result.success,true,result.error);assert.equal(captures,3);assert.equal(top,75);assert.equal(header.style.getPropertyValue('visibility'),'visible');assert.equal(header.style.getPropertyPriority('visibility'),'important');assert.equal(styles.size,0);}
 finally{document.querySelectorAll=query;globalThis.getComputedStyle=computed;chrome.tabs.captureVisibleTab=capture;document.documentElement.scrollHeight=rootHeight;document.body.scrollHeight=bodyHeight;}
});

test('extension stores and pages the browser protects explain why they cannot be captured', async () => {
  const previous = currentUrl;
  const execute = chrome.scripting.executeScript;
  try {
    currentUrl = 'https://chromewebstore.google.com/detail/example';
    assert.match((await request('capture-full-page')).error, /does not let extensions capture this page/);
    currentUrl = 'https://example.test/report.pdf';
    chrome.scripting.executeScript = async () => { throw new Error('Cannot access contents of url "chrome-extension://viewer/index.html". Extension manifest must request permission to access this host.'); };
    assert.match((await request('capture-full-page')).error, /does not let extensions capture this page/);
    // A missing site permission on a normal page is not reported as a protected page.
    currentUrl = 'https://example.test/page';
    chrome.scripting.executeScript = async () => { throw new Error('Cannot access contents of the page. Extension manifest must request permission to access the respective host.'); };
    assert.match((await request('capture-full-page')).error, /Click the SnipyNest button on this page first/);
  } finally { currentUrl = previous; chrome.scripting.executeScript = execute; }
});

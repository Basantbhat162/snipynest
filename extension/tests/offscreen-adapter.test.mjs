import test from 'node:test';
import assert from 'node:assert/strict';

let listener;
let failClipboard = false;
let clipboardWrites = 0;
let lastClipboardItem;
const drawCalls = [];
const bitmaps = [];
globalThis.chrome = { runtime: { id: 'companion', onMessage: { addListener(callback) { listener = callback; } } } };
globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ fillRect() {}, drawImage: (...args) => drawCalls.push(args.slice(1)) }),
    toBlob: (callback,type='image/png') => callback(new Blob([type === 'image/jpeg' ? new Uint8Array([255,216,255,217]) : 'PNG encoded data'], { type })),
  }),
};
globalThis.fetch = async () => ({ blob: async () => new Blob(['viewport PNG']) });
globalThis.createImageBitmap = async () => {
  const bitmap = { width: 1000, height: 800, closed: false, close() { this.closed = true; } };
  bitmaps.push(bitmap);
  return bitmap;
};
globalThis.ClipboardItem = class { constructor(data) { this.data = data; } };
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { write: async items => {
  if (failClipboard) throw new Error('Clipboard permission denied');
  assert.equal(items[0].data['image/png'].type, 'image/png');
  lastClipboardItem=items[0];
  clipboardWrites += 1;
} } }, configurable: true });
await import('../offscreen.js');
function request(action, data) { return new Promise(resolve => listener({ target: 'offscreen', action, data }, { id: 'companion' }, resolve)); }
const metrics = { viewportWidth: 1000, viewportHeight: 800, totalHeight: 1900, devicePixelRatio: 1 };

test('offscreen adapter stitches only new pixels, releases decoded images, and writes a PNG clipboard item', async () => {
  await request('start', metrics);
  for (const y of [0, 800, 1100]) assert.equal((await request('append', { y, dataUrl: 'data:image/png;base64,AA==' })).success, true);
  assert.deepEqual(drawCalls[2], [0, 500, 1000, 300, 0, 1600, 1000, 300]);
  assert.ok(bitmaps.every(bitmap => bitmap.closed));
  const result = await request('finish');
  assert.equal(result.success, true);
  assert.equal(result.width, 1000);
  assert.equal(result.height, 1900);
  assert.equal(clipboardWrites, 1);
});

test('offscreen adapter refuses partial images without overwriting the clipboard', async () => {
  await request('start', metrics);
  await request('append', { y: 0, dataUrl: 'data:image/png;base64,AA==' });
  assert.match((await request('finish')).error, /incomplete/);
  assert.equal(clipboardWrites, 1);
});

test('offscreen clipboard permission failure reaches the capture caller', async () => {
  await request('start', { ...metrics, totalHeight: 800 });
  await request('append', { y: 0, dataUrl: 'data:image/png;base64,AA==' });
  failClipboard = true;
  const result = await request('finish');
  assert.equal(result.success, true);
  assert.equal(result.copied, false);
  assert.equal(result.resultAvailable, true);
  assert.match(result.warning, /Click the SnipyNest button to copy it/);
  assert.equal((await request('result-preview')).success, true);
});

test('a failed new attempt preserves the previous completed PNG',async()=>{
  const previous=await request('result-preview');
  await request('start',metrics);
  await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
  assert.equal((await request('finish')).success,false);
  const retained=await request('result-preview');
  assert.equal(retained.success,true);
  assert.equal(retained.resultId,previous.resultId);
});

test('explicit partial finish crops output to covered rows without automatic copy',async()=>{
  await request('start',metrics);
  await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
  const writes=clipboardWrites;
  const result=await request('finish',{partial:true});
  assert.equal(result.success,true);
  assert.equal(result.height,800);
  assert.equal(result.partial,true);
  assert.equal(result.copied,false);
  assert.equal(clipboardWrites,writes);
});


test('clipboard parts are bound to the completed result and exclude partial output',async()=>{
  assert.equal((await request('clipboard-chunk',{resultId:'stale',kind:'png',index:0})).success,false);
  await request('start',{...metrics,totalHeight:800});
  await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
  const result=await request('finish');
  const payload=await request('clipboard-chunk',{resultId:result.resultId,kind:'png',index:0});
  assert.equal(payload.success,true);assert.equal(payload.count,1);
  // A single full-viewport frame is delivered as captured, without a second PNG encode.
  assert.equal(atob(payload.part),'viewport PNG');
  assert.equal((await request('clipboard-chunk',{resultId:result.resultId,kind:'png',index:1})).success,false);
  assert.equal((await request('clipboard-chunk',{resultId:result.resultId,kind:'pdf',index:0})).success,false,'No PDF was made');
  await request('start',metrics);
  await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
  const partial=await request('finish',{partial:true});
  assert.equal((await request('clipboard-chunk',{resultId:partial.resultId,kind:'png',index:0})).success,false);
});

test('PDF completion retains PNG and PDF and copies them in one clipboard item',async()=>{
  failClipboard=false;
  await request('start',{...metrics,totalHeight:800,outputFormat:'pdf'});
  await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
  const result=await request('finish');assert.equal(result.success,true,result.error);assert.equal(result.copied,true);
  // The marker tells SnipyNest desktop the copy is a new capture.
  assert.equal(await lastClipboardItem.data['web application/x-snipynest-capture'].text(),result.resultId);
  const pdf=lastClipboardItem.data['web application/x-snipynest-capture-pdf'];
  assert.equal(pdf.type,'application/x-snipynest-capture-pdf');assert.match(await pdf.text(),/^%PDF-1.4/);
  const preview=await request('result-preview');assert.ok(preview.pdfUrl);
  const png=await request('clipboard-chunk',{resultId:result.resultId,kind:'png',index:0});
  const pdfPart=await request('clipboard-chunk',{resultId:result.resultId,kind:'pdf',index:0});
  assert.equal(atob(png.part),'viewport PNG');assert.match(atob(pdfPart.part),/^%PDF-1.4/);
});

test('a large capture is handed over in 6 MB parts that join back exactly',async()=>{
  failClipboard=false;
  const fetchBefore=globalThis.fetch;
  // 13 MB of synthetic bytes: three parts.
  const big=new Uint8Array(13*1024*1024);for(let i=0;i<big.length;i+=4099)big[i]=i%251;
  globalThis.fetch=async()=>({blob:async()=>new Blob([big],{type:'image/png'})});
  try{
    await request('start',{...metrics,totalHeight:800});
    await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
    const result=await request('finish');assert.equal(result.success,true,result.error);
    const first=await request('clipboard-chunk',{resultId:result.resultId,kind:'png',index:0});
    assert.equal(first.count,3);
    let text=first.part;
    for(let index=1;index<first.count;index++){const part=(await request('clipboard-chunk',{resultId:result.resultId,kind:'png',index})).part;assert.ok(part.length<=8*1024*1024);text+=part;}
    const joined=Buffer.from(text,'base64');
    assert.equal(joined.length,big.length);assert.ok(joined.equals(Buffer.from(big)));
  }finally{globalThis.fetch=fetchBefore;}
});

test('stitched pages are encoded once from the canvas; single frames skip encoding',async()=>{
  failClipboard=false;
  await request('start',metrics);
  for (const y of [0,800,1100]) await request('append',{y,dataUrl:'data:image/png;base64,AA=='});
  const stitched=await request('finish');
  assert.equal(stitched.success,true,stitched.error);
  assert.equal(await lastClipboardItem.data['image/png'].text(),'PNG encoded data');
  await request('start',{...metrics,totalHeight:800});
  await request('append',{y:0,dataUrl:'data:image/png;base64,AA=='});
  await request('finish');
  assert.equal(await lastClipboardItem.data['image/png'].text(),'viewport PNG');
  assert.equal(lastClipboardItem.data['image/png'].type,'image/png');
});

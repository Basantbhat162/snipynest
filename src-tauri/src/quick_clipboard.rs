//! The clipboard popup window and its one-shot paste session (ADR 0026).
use parking_lot::Mutex;
use tauri::{Emitter, Manager};
use std::sync::atomic::Ordering;
use crate::{AppState, paste::{Content, Destination, Keys, Plan}};

/// Waits up to 1.2 s for the user to release the shortcut keys. Returns whether they did;
/// fails when Quick Clipboard closes meanwhile.
fn wait_for_release(current:&State,id:&str)->Result<bool,String>{
    let deadline=std::time::Instant::now()+std::time::Duration::from_millis(1200);
    while !crate::paste::keys_released() && std::time::Instant::now()<deadline {
        if !current.0.lock().as_ref().is_some_and(|s|s.public.id==id){return Err("Automatic paste cancelled because the clipboard closed".into());}
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    Ok(crate::paste::keys_released())
}

/// A path typed into a terminal: quoted when it has spaces, as Windows Terminal does on drop.
fn quoted_path(path:&std::path::Path)->String{
    let text=path.display().to_string();
    if text.contains(' '){format!("\"{text}\"")}else{text}
}
#[derive(Clone, serde::Serialize)]
pub struct QuickSession { pub id:String, pub can_paste:bool, pub message:Option<String>, pub paused:bool }
struct Session {
    public:QuickSession, destination:Option<Destination>, claimed:bool,
    active:std::sync::Arc<std::sync::atomic::AtomicBool>,
    opened:std::time::Instant,
}
/// A second press this soon after opening is the same press (a bounce, or presses queued
/// while the PC was busy); it never closes the popup it just opened.
const SAME_PRESS:std::time::Duration=std::time::Duration::from_millis(400);
/// Whether the popup opened this recently; Windows may move focus once more while the
/// shortcut's keys are still held, which must not close it.
pub fn just_opened(app:&tauri::AppHandle)->bool {
    app.state::<State>().0.lock().as_ref().is_some_and(|s|s.opened.elapsed()<SAME_PRESS)
}
#[derive(Default)]
pub struct State(Mutex<Option<Session>>);
/// The popup's own window. It is created hidden at start, already the right size, and is
/// only ever moved, shown and hidden (ADR 0026).
pub const LABEL:&str="clipboard";
const WIDTH:f64=360.;
const HEIGHT:f64=460.;
fn require_popup(window:&tauri::WebviewWindow)->Result<(),String> {
    if window.label()==LABEL {Ok(())} else {Err("This action belongs to the clipboard popup".into())}
}
pub fn active(app:&tauri::AppHandle)->bool { app.state::<State>().0.lock().is_some() }
pub fn toggle(app:&tauri::AppHandle)->Result<(),String> {
    if just_opened(app) { return Ok(()); }
    if active(app) { return dismiss(app,None); }
    open(app,None)
}
pub fn from_tray(app:&tauri::AppHandle)->Result<(),String>{
    if active(app){return dismiss(app,None);}
    // Opening the tray changes foreground ownership; do not guess its former destination.
    open(app,Some("Choose a clip to copy. Use the clipboard shortcut to paste straight into an app.".into()))
}
/// A screen rectangle in physical pixels.
#[derive(Clone,Copy,Debug,PartialEq)]
pub struct Anchor { pub left:i32, pub top:i32, pub right:i32, pub bottom:i32 }
/// The text cursor of the window that will receive the paste, when the app shows a
/// standard Windows caret. Apps that draw their own cursor fall back to the pointer.
fn caret(destination:&Destination)->Option<Anchor>{
    use windows_sys::Win32::{Foundation::{POINT,RECT},Graphics::Gdi::ClientToScreen,UI::WindowsAndMessaging::{GetGUIThreadInfo,GetWindowRect,GUITHREADINFO}};
    unsafe{
        let mut info:GUITHREADINFO=std::mem::zeroed();
        info.cbSize=std::mem::size_of::<GUITHREADINFO>() as u32;
        if GetGUIThreadInfo(destination.thread,&mut info)==0 || info.hwndCaret.is_null(){return None;}
        let r=info.rcCaret;
        if r.bottom<=r.top {return None;}
        let (mut a,mut b)=(POINT{x:r.left,y:r.top},POINT{x:r.right.max(r.left+1),y:r.bottom});
        if ClientToScreen(info.hwndCaret,&mut a)==0 || ClientToScreen(info.hwndCaret,&mut b)==0 {return None;}
        let mut window:RECT=std::mem::zeroed();
        if GetWindowRect(destination.hwnd as _,&mut window)==0 {return None;}
        // A caret left behind by a hidden control can sit outside the window; ignore it.
        let inside=a.x>=window.left-2 && a.x<=window.right+2 && a.y>=window.top-2 && b.y<=window.bottom+2;
        inside.then_some(Anchor{left:a.x,top:a.y,right:b.x,bottom:b.y})
    }
}
fn pointer()->Anchor{
    let mut point=windows_sys::Win32::Foundation::POINT{x:0,y:0};
    unsafe{windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point);}
    Anchor{left:point.x,top:point.y,right:point.x,bottom:point.y}
}
fn open(app:&tauri::AppHandle,message:Option<String>)->Result<(),String> {
    crate::perf::mark("quick","start");
    let state=app.state::<AppState>();
    if crate::screen_capture::in_progress() || state.native_drag_active.load(Ordering::Relaxed) || state.window_move_active.load(Ordering::Relaxed) {
        return Err("Finish the current capture or drag before opening the clipboard".into());
    }
    let window=app.get_webview_window(LABEL).ok_or("The clipboard window is unavailable")?;
    let destination=if message.is_some(){None}else{Destination::current()};
    let anchor=destination.as_ref().and_then(caret).unwrap_or_else(pointer);
    let area=crate::window::monitor_work_area_at((anchor.left,anchor.bottom));
    let (x,y,width,height)=placement(area,anchor);
    window.set_position(tauri::PhysicalPosition::new(x,y)).map_err(|e|e.to_string())?;
    // Only a monitor with a different scale (or a short work area) changes the size; the
    // same monitor never resizes. A pixel of rounding is not a reason to resize.
    let current=window.inner_size().map_err(|e|e.to_string())?;
    if current.width.abs_diff(width)>2 || current.height.abs_diff(height)>2 {
        window.set_size(tauri::PhysicalSize::new(width,height)).map_err(|e|e.to_string())?;
    }
    let public=QuickSession{id:uuid::Uuid::new_v4().to_string(),can_paste:destination.is_some(),message,paused:state.capture_paused.load(Ordering::Relaxed)};
    *app.state::<State>().0.lock()=Some(Session{public:public.clone(),destination,claimed:false,active:std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true)),opened:std::time::Instant::now()});
    crate::window::strip_frame(&window);
    crate::perf::mark("quick","positioned");
    // The list is already loaded in the hidden window: show first, then tell it a session began.
    let shown=window.show().and_then(|_|window.set_focus()).map_err(|e|e.to_string());
    if let Err(error)=shown { let _=dismiss(app,None);return Err(error); }
    crate::perf::mark("quick","shown");
    let _=app.emit_to(LABEL,"clipboard-opened",&public);
    Ok(())
}
/// Below the text cursor, or above it when there is more room there; inside the work area.
pub fn placement(area:crate::window::MonitorBounds,anchor:Anchor)->(i32,i32,u32,u32){
    let scale=area.scale_factor;
    let width=((WIDTH*scale).round() as i32).clamp(1,area.width.max(1));
    let height=((HEIGHT*scale).round() as i32).clamp(1,area.height.max(1));
    let gap=(6.*scale).round() as i32;
    let below=area.y+area.height-(anchor.bottom+gap);
    let above=anchor.top-gap-area.y;
    let y=if below>=height || below>=above {anchor.bottom+gap} else {anchor.top-gap-height};
    // The search icon lines up with the cursor, as the list opens where you type.
    let x=anchor.left-(20.*scale).round() as i32;
    (x.clamp(area.x,(area.x+area.width-width).max(area.x)),y.clamp(area.y,(area.y+area.height-height).max(area.y)),width as u32,height as u32)
}
pub fn dismiss(app:&tauri::AppHandle,id:Option<&str>)->Result<(),String>{
    let session={
        let state=app.state::<State>();let mut current=state.0.lock();
        if id.is_some_and(|id|current.as_ref().is_none_or(|s|s.public.id!=id)){return Ok(());}
        current.take()
    };
    if let Some(session)=session {
        session.active.store(false,Ordering::SeqCst);
        let window=app.get_webview_window(LABEL).ok_or("The clipboard window is unavailable")?;
        let hidden=crate::commands::hide_history_window(&window);
        // The hidden popup resets its search and selection, so the next open starts clean.
        let _=app.emit_to(LABEL,"clipboard-closed",&session.public.id);
        hidden?;
    }
    Ok(())
}
#[tauri::command]
pub fn get_quick_session(window:tauri::WebviewWindow,state:tauri::State<'_,State>)->Result<Option<QuickSession>,String>{
    require_popup(&window)?;Ok(state.0.lock().as_ref().map(|s|s.public.clone()))
}
#[tauri::command]
pub fn dismiss_quick_clipboard(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String)->Result<(),String>{
    require_popup(&window)?;dismiss(&app,Some(&id))
}
/// Leaves the popup for the main window: to show a clip there, edit an image, or open Settings.
#[tauri::command]
pub fn open_quick_workspace(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String,clip_id:Option<String>,action:Option<String>)->Result<(),String>{
    require_popup(&window)?;
    if !app.state::<State>().0.lock().as_ref().is_some_and(|s|s.public.id==id){return Err("The clipboard has closed".into());}
    let action=action.unwrap_or_else(||"reveal".into());
    if !matches!(action.as_str(),"reveal"|"edit"|"settings"){return Err("Unknown action".into());}
    let edit=if action=="edit"{
        let clip_id=clip_id.as_deref().ok_or("Choose an image to edit")?;
        Some(app.state::<AppState>().db.get_clip(clip_id).map_err(|e|e.to_string())?
            .filter(|clip|!clip.is_deleted && clip.clip_type==crate::storage::ClipType::Image)
            .ok_or("The image is no longer available")?)
    }else{None};
    dismiss(&app,Some(&id))?;
    crate::window::library::show(&app)?;
    match (action.as_str(),edit,clip_id) {
        ("edit",Some(clip),_)=>{let _=app.emit_to("main","quick-crop-request",clip);}
        ("settings",..)=>{let _=app.emit_to("main","open-settings",());}
        (_,_,Some(clip_id))=>{let _=app.emit_to("main","reveal-clip",clip_id);}
        _=>{}
    }
    Ok(())
}
#[tauri::command]
pub async fn get_quick_clips(app:tauri::AppHandle,search:String,kind:Option<String>,pinned:bool,offset:usize)->Result<Vec<crate::storage::Clip>,String>{
    let db=app.state::<AppState>().db.clone();
    tauri::async_runtime::spawn_blocking(move||db.quick_clips(&search,kind.as_deref(),pinned,offset).map_err(|e|e.to_string())).await.map_err(|e|e.to_string())?
}
#[derive(serde::Serialize)]
pub struct PasteResult { pub pasted:bool, pub message:Option<String> }
#[tauri::command]
pub async fn paste_quick_clip(app:tauri::AppHandle,window:tauri::WebviewWindow,id:String,clip_id:String,copy_only:bool)->Result<PasteResult,String>{
    require_popup(&window)?;
    {
        let state=app.state::<State>();let mut current=state.0.lock();
        let session=current.as_mut().filter(|s|s.public.id==id && !s.claimed).ok_or("This selection has already finished")?;
        session.claimed=true;
    }
    let request_id=id.clone();
    let popup_hwnd=window.hwnd().map_err(|e|e.to_string())?.0 as usize;
    let handle=app.clone();
    let result=tauri::async_runtime::spawn_blocking(move||{
        let state=handle.state::<AppState>();
        let current=handle.state::<State>();
        let (destination,active)={
            let session=current.0.lock();
            let session=session.as_ref().filter(|s|s.public.id==id).ok_or("The clipboard has closed")?;
            (session.destination,session.active.clone())
        };
        // Decode/file I/O and bounded clipboard retries never hold the native UI session lock.
        let allowed=||active.load(Ordering::SeqCst) && unsafe {windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() as usize==popup_hwnd};
        // The destination decides the keys, and for files or images in a terminal whether
        // the clip or its stored path is pasted (ADR 0025).
        let plan=match destination.filter(|_|!copy_only){
            Some(destination)=>{
                let clip=state.db.get_clip(&clip_id).map_err(|e|e.to_string())?.ok_or("This Clip no longer exists")?;
                let content=match clip.clip_type{crate::storage::ClipType::Image=>Content::Image,crate::storage::ClipType::File=>Content::File,_=>Content::Text};
                let preferences=state.preferences.read();
                let plan=crate::paste::avoid_shortcuts(crate::paste::plan(destination.target,destination.app().as_deref(),content,preferences.terminal_images,&preferences.paste_overrides),&[&preferences.snip_shortcut,&preferences.history_shortcut,&preferences.quick_capture_shortcut,&preferences.quick_clipboard_shortcut]);
                drop(preferences);
                if let Plan::Path(_)=plan{
                    let store=state.db.get_blob_store();
                    let path=if content==Content::File{store.get_pdf_path(&clip.hash)}else{store.get_blob_path(&clip.hash)};
                    if !path.exists(){return Err("The stored file is missing. Copy the Clip instead.".into());}
                    if !crate::clipboard::win32::set_clipboard_text_if(&quoted_path(&path),allowed){return Err("The Clip could not be copied, or the clipboard lost focus. Try again.".into());}
                    let sequence=crate::clipboard::win32::last_write_sequence();
                    return wait_for_release(&current,&id).map(|released|(id,Some(destination),sequence,released,plan.keys()));
                }
                plan
            }
            None=>Plan::Clip(Keys::CtrlV),
        };
        if !crate::commands::copy_stored_clip_if(&state.db,&state.stager,&clip_id,allowed)? {return Err("The Clip could not be copied, or the clipboard lost focus. Try again.".into());}
        let sequence=crate::clipboard::win32::last_write_sequence();
        if copy_only {return Ok((id,destination,sequence,false,plan.keys()));}
        let released=wait_for_release(&current,&id)?;
        Ok::<_,String>((id,destination,sequence,released,plan.keys()))
    }).await.map_err(|e|e.to_string())?;
    let (id,destination,sequence,released,keys)=match result{
        Ok(value)=>value,
        Err(error)=>{if let Some(s)=app.state::<State>().0.lock().as_mut(){if s.public.id==request_id{s.claimed=false;}}return Err(error);}
    };
    if copy_only {
        if let Some(s)=app.state::<State>().0.lock().as_mut(){if s.public.id==id{s.claimed=false;}}
        return Ok(PasteResult{pasted:false,message:Some("Copied. Paste with Ctrl+V.".into())});
    }
    let (sent,received)=std::sync::mpsc::channel();
    let handle=app.clone();
    app.run_on_main_thread(move||{
        let result=(||{
            if !handle.state::<State>().0.lock().as_ref().is_some_and(|s|s.public.id==id){return Err("Automatic paste cancelled because the clipboard closed".to_string());}
            if !released || destination.is_none(){
                if let Some(s)=handle.state::<State>().0.lock().as_mut(){s.claimed=false;}
                return Ok(PasteResult{pasted:false,message:Some(format!("Copied. Release the shortcut keys and paste with {}.",keys.label()))});
            }
            let destination=destination.unwrap();
            dismiss(&handle,Some(&id))?;
            let result=crate::paste::dispatch_once(&mut crate::paste::WindowsAdapter(destination),sequence,keys);
            match result{
                Ok(())=>Ok(PasteResult{pasted:true,message:None}),
                Err(message)=>{
                    let message=if message==crate::paste::ELEVATED{
                        format!("This app runs as administrator, so Windows blocks SnipyNest from pasting into it. The Clip is copied; press {}.",keys.label())
                    }else{message.to_string()};
                    let message=message.as_str();
                    let _=handle.emit("quick-paste-fallback",message);
                    // Show a small copy-only session so failure feedback is visible, never silently lost.
                    open(&handle,Some(message.into()))?;
                    Ok(PasteResult{pasted:false,message:Some(message.into())})
                }
            }
        })();let _=sent.send(result);
    }).map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||received.recv_timeout(std::time::Duration::from_secs(3)).map_err(|_|"The clipboard could not finish closing".to_string())?).await.map_err(|e|e.to_string())?
}
#[cfg(test)]
mod tests{
    use super::{placement,Anchor};
    use crate::window::MonitorBounds;
    const AREA:MonitorBounds=MonitorBounds{x:0,y:0,width:1920,height:1040,scale_factor:1.};
    fn at(x:i32,y:i32)->Anchor{Anchor{left:x,top:y,right:x+1,bottom:y+20}}
    #[test]fn opens_below_the_cursor_with_the_search_icon_under_it(){
        assert_eq!(placement(AREA,at(400,300)),(380,326,360,460));
    }
    #[test]fn flips_above_the_cursor_near_the_bottom_and_stays_on_screen(){
        let (x,y,_,h)=placement(AREA,at(1900,900));
        assert_eq!((x,y+h as i32),(1560,894));
        let (_,y,_,_)=placement(AREA,at(10,0));
        assert_eq!(y,26);
    }
    #[test]fn scales_with_the_monitor_and_fits_negative_mixed_dpi_work_areas(){
        for scale in [1.,1.25,1.5,2.]{
            let area=MonitorBounds{x:-700,y:-500,width:700,height:400,scale_factor:scale};
            let (x,y,w,h)=placement(area,at(-1,-101));
            assert!(x>=area.x&&y>=area.y&&x+w as i32<=0&&y+h as i32<=-100,"{scale}");
        }
        let hi=MonitorBounds{x:1920,y:0,width:2560,height:1400,scale_factor:1.5};
        let (_,_,w,h)=placement(hi,at(2400,200));
        assert_eq!((w,h),(540,690));
    }
}

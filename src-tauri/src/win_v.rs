//! Opt-in chord interception only. No typed content is retained or logged.
use std::cell::{Cell, RefCell};
use windows_sys::Win32::{Foundation::*, UI::{Input::KeyboardAndMouse::*, WindowsAndMessaging::*}, System::LibraryLoader::GetModuleHandleW};

/// Win+V as one key chord, from the low-level keyboard hook. Used only until Windows' own
/// Win+V is switched off (see `turn_off_windows_win_v`); then Win+V is a normal hotkey.
#[derive(Default)]
pub struct Chord { v:bool, held:bool, last_v:u32, wins:u32, v_wins:u32 }
impl Chord {
    /// (suppress, first activation) for one key event. `win` says whether a Windows key is
    /// physically down now, so a key-up the hook missed (it timed out, the desktop locked)
    /// can't leave a stale chord behind; `time` is the event's time in milliseconds.
    pub fn event(&mut self,key:u32,down:bool,injected:bool,other_modifiers:bool,win:bool,time:u32)->(bool,bool){
        if injected{return(false,false);}
        match key {
            // Each release of a Windows key ends its chord; the next V is a new press.
            0x5b|0x5c=>{ if !down {self.wins=self.wins.wrapping_add(1);} (false,false) }
            0x56=>{
                if !down {
                    let consumed=self.v;self.v=false;self.held=false;return(consumed,false);
                }
                // Auto-repeat comes at least every second; a later V is a new press even when
                // its release was never seen.
                let fresh=!self.held || self.v_wins!=self.wins || time.wrapping_sub(self.last_v)>1500;
                self.last_v=time;
                if !fresh{return(self.v,false);}
                self.held=true;self.v_wins=self.wins;
                self.v=win && !other_modifiers;
                (self.v,self.v)
            }
            _=>(false,false)
        }
    }
}
thread_local!{
    static CHORD:RefCell<Chord>=RefCell::new(Chord::default());
    static THREAD:Cell<u32>=const{Cell::new(0)};
}
/// Presses and releases an unassigned key (vkE8), so releasing Win doesn't open Start.
unsafe fn mask_windows_key()->bool{
    let input=|flags|INPUT{r#type:INPUT_KEYBOARD,Anonymous:INPUT_0{ki:KEYBDINPUT{wVk:0xE8,wScan:0,dwFlags:flags,time:0,dwExtraInfo:0}}};
    let keys=[input(0),input(KEYEVENTF_KEYUP)];
    SendInput(2,keys.as_ptr(),std::mem::size_of::<INPUT>() as i32)==2
}
unsafe extern "system" fn hook(code:i32,wparam:WPARAM,lparam:LPARAM)->LRESULT{
    if code==0 {
        let event=&*(lparam as *const KBDLLHOOKSTRUCT);
        let down=matches!(wparam as u32,WM_KEYDOWN|WM_SYSKEYDOWN);
        let up=matches!(wparam as u32,WM_KEYUP|WM_SYSKEYUP);
        if down||up {
            let pressed=|key:u16|GetAsyncKeyState(i32::from(key))<0;
            let modifiers=[VK_CONTROL,VK_MENU,VK_SHIFT].into_iter().any(pressed);
            let win=pressed(VK_LWIN)||pressed(VK_RWIN);
            let (mut consume,trigger)=CHORD.with(|chord|chord.borrow_mut().event(event.vkCode,down,event.flags&LLKHF_INJECTED!=0,modifiers,win,event.time));
            if trigger {
                // When the mask can't be sent (an app running as administrator is in front),
                // let V through rather than leave Start to open on release.
                if !mask_windows_key(){consume=false;}
                THREAD.with(|thread|{PostThreadMessageW(thread.get(),WM_APP+87,0,0);});
            }
            if consume{return 1;}
        }
    }
    CallNextHookEx(std::ptr::null_mut(),code,wparam,lparam)
}
pub unsafe fn install(thread:u32)->Result<HHOOK,String>{
    THREAD.with(|value|value.set(thread));
    CHORD.with(|value|*value.borrow_mut()=Chord{held:GetAsyncKeyState(0x56)<0,..Chord::default()});
    let result=SetWindowsHookExW(WH_KEYBOARD_LL,Some(hook),GetModuleHandleW(std::ptr::null()),0);
    if result.is_null(){Err("Windows could not enable Win+V replacement. Keep using your Quick Clipboard shortcut.".into())}else{Ok(result)}
}
pub unsafe fn remove(hook:HHOOK){
    if !hook.is_null(){UnhookWindowsHookEx(hook);}
    CHORD.with(|value|*value.borrow_mut()=Chord::default());
}

const ADVANCED:&str="Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced";
const DISABLED:&str="DisabledHotkeys";
const OURS:&str="Software\\SnipyNest";
const MARK:&str="TurnedOffWindowsWinV";

/// Explorer's list of Win+letter shortcuts it leaves alone, with V added once.
pub fn with_v(list:&str)->String{ if list.chars().any(|c|c.eq_ignore_ascii_case(&'v')){list.to_string()}else{format!("{list}V")} }
/// The same list without V; the person's other letters stay.
pub fn without_v(list:&str)->String{ list.chars().filter(|c|!c.eq_ignore_ascii_case(&'v')).collect() }

fn wide(text:&str)->Vec<u16>{ text.encode_utf16().chain(Some(0)).collect() }
fn read_string(key:&str,name:&str)->Option<String>{
    use windows_sys::Win32::System::Registry::{RegGetValueW,HKEY_CURRENT_USER,RRF_RT_REG_SZ};
    let (key,name)=(wide(key),wide(name));
    let mut buffer=[0u16;256];
    let mut size=(buffer.len()*2) as u32;
    let status=unsafe{RegGetValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr(),RRF_RT_REG_SZ,std::ptr::null_mut(),buffer.as_mut_ptr() as _,&mut size)};
    (status==0).then(||String::from_utf16_lossy(&buffer[..(size as usize/2).saturating_sub(1)]))
}
fn write_string(key:&str,name:&str,value:&str)->Result<(),String>{
    use windows_sys::Win32::System::Registry::{RegSetKeyValueW,HKEY_CURRENT_USER,REG_SZ};
    let (key,name,data)=(wide(key),wide(name),wide(value));
    let status=unsafe{RegSetKeyValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr(),REG_SZ,data.as_ptr() as _,(data.len()*2) as u32)};
    if status==0{Ok(())}else{Err(format!("Windows settings could not be changed (error {status})"))}
}
fn delete_value(key:&str,name:&str){
    use windows_sys::Win32::System::Registry::{RegDeleteKeyValueW,HKEY_CURRENT_USER};
    let (key,name)=(wide(key),wide(name));
    unsafe{RegDeleteKeyValueW(HKEY_CURRENT_USER,key.as_ptr(),name.as_ptr());}
}

/// Asks Explorer to leave Win+V alone, so its clipboard panel never opens over SnipyNest's.
/// Explorer reads this when it starts. Only a V that SnipyNest added is ever taken out again.
/// Returns true when the V was added now.
pub fn turn_off_windows_win_v()->Result<bool,String>{
    let list=read_string(ADVANCED,DISABLED).unwrap_or_default();
    if without_v(&list)!=list{return Ok(false);}
    write_string(OURS,MARK,"1")?;
    write_string(ADVANCED,DISABLED,&with_v(&list))?;
    Ok(true)
}
/// Gives Win+V back to Windows: takes out the V SnipyNest added, if it did. Returns true when
/// Explorer needs a restart to see it.
pub fn give_back_windows_win_v()->bool{
    if read_string(OURS,MARK).as_deref()!=Some("1"){return false;}
    let list=without_v(&read_string(ADVANCED,DISABLED).unwrap_or_default());
    if list.is_empty(){delete_value(ADVANCED,DISABLED);}else{let _=write_string(ADVANCED,DISABLED,&list);}
    delete_value(OURS,MARK);
    true
}
/// Restarts Explorer, which reads its Win+letter list only when it starts. The taskbar
/// blinks once; File Explorer windows close. `released` runs once the old Explorer is gone.
pub fn restart_explorer(released:impl Fn())->Result<(),String>{
    use std::os::windows::process::CommandExt;
    const NO_WINDOW:u32=0x0800_0000;
    let tray=||unsafe{FindWindowW(wide("Shell_TrayWnd").as_ptr(),std::ptr::null()) as usize};
    let old=tray();
    let killed=std::process::Command::new("taskkill").args(["/f","/im","explorer.exe"]).creation_flags(NO_WINDOW).status().map_err(|e|e.to_string())?;
    if !killed.success(){return Err("Windows did not let SnipyNest restart the taskbar".into());}
    let wait=|done:&dyn Fn()->bool|{for _ in 0..50{ if done(){return true;} std::thread::sleep(std::time::Duration::from_millis(100)); } false};
    wait(&||tray()!=old);
    released();
    // Windows starts the shell again by itself; start it only when it doesn't.
    if wait(&||tray()!=0){return Ok(());}
    std::process::Command::new("explorer.exe").spawn().map(|_|()).map_err(|e|e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]fn consumes_once_with_both_win_keys_repeat_and_either_release_order(){
        for win in [0x5b,0x5c] {
            for win_first in [true,false]{
                let mut chord=Chord::default();
                assert_eq!(chord.event(win,true,false,false,true,0),(false,false));
                assert_eq!(chord.event(0x56,true,false,false,true,10),(true,true));
                assert_eq!(chord.event(0x56,true,false,false,true,540),(true,false),"auto-repeat");
                if win_first{chord.event(win,false,false,false,false,560);}
                assert_eq!(chord.event(0x56,false,false,false,!win_first,570),(true,false));
                if !win_first{chord.event(win,false,false,false,false,580);}
                assert_eq!(chord.event(0x56,true,false,false,false,600),(false,false));
            }
        }
    }
    #[test]fn leaves_other_shortcuts_injected_input_and_ordinary_typing_alone(){
        let mut chord=Chord::default();
        assert_eq!(chord.event(0x56,true,false,false,false,0),(false,false));
        chord.event(0x56,false,false,false,false,5);
        assert_eq!(chord.event(0x56,true,false,true,true,10),(false,false),"Ctrl+Win+V");
        chord.event(0x56,false,false,true,true,15);
        assert_eq!(chord.event(0x56,true,true,false,true,20),(false,false),"injected");
        assert_eq!(chord.event(0x45,true,false,false,true,30),(false,false));
    }
    #[test]fn a_missed_release_never_swallows_the_next_press(){
        // 2.0.0: a V release the hook never saw left the chord "held"; the next Win+V was
        // swallowed with no popup, and releasing Win opened Start.
        let mut chord=Chord::default();
        assert_eq!(chord.event(0x56,true,false,false,true,0),(true,true));
        chord.event(0x5b,false,false,false,false,50); // Win released; V's release was lost
        assert_eq!(chord.event(0x56,true,false,false,true,400),(true,true),"a new Win press");
        assert_eq!(chord.event(0x56,true,false,false,true,9000),(true,true),"long after");
        // Typing V after the chord was lost (Win no longer down) is never taken.
        let mut chord=Chord::default();
        chord.event(0x56,true,false,false,true,0);
        assert_eq!(chord.event(0x56,true,false,false,false,5000),(false,false));
    }
    #[test]fn explorer_keeps_its_other_letters(){
        assert_eq!(with_v(""),"V");
        assert_eq!(with_v("QS"),"QSV");
        assert_eq!(with_v("qvs"),"qvs");
        assert_eq!(without_v("QSV"),"QS");
        assert_eq!(without_v("v"),"");
    }
}

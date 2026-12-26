use std::sync::atomic::{AtomicBool, Ordering};
static ACTIVE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn panel_open(open: bool) {
    ACTIVE.store(open, Ordering::Relaxed);
}

// AppKit can handle Escape before WebKit sees keydown. Consume only panel
// dismissals, leaving regular fullscreen exit and other windows untouched.
#[cfg(target_os = "macos")]
pub fn install(window: tauri::WebviewWindow) {
    use objc2::{class, msg_send, runtime::AnyObject};
    let handler = block2::RcBlock::new(move |event: *mut AnyObject| -> *mut AnyObject {
        if ACTIVE.load(Ordering::Relaxed) {
            // SAFETY: the local key-down monitor supplies a live NSEvent.
            let key: u16 = unsafe { msg_send![event, keyCode] };
            let flags: usize = unsafe { msg_send![event, modifierFlags] };
            if key == 53 && flags & 0x1e0000 == 0 && window.is_focused().unwrap_or(false) {
                let repeat: objc2::runtime::Bool = unsafe { msg_send![event, isARepeat] };
                if !repeat.as_bool() {
                    let _ = window.eval("window.dispatchEvent(new Event('lumen-escape'))");
                }
                return std::ptr::null_mut();
            }
        }
        event
    });
    // SAFETY: installed on the main thread for the lifetime of the single
    // app window. AppKit copies the block. NSEventMaskKeyDown = 1 << 10.
    unsafe {
        let _: *mut AnyObject = msg_send![class!(NSEvent),
            addLocalMonitorForEventsMatchingMask: 1usize << 10,
            handler: &*handler];
    }
}

use std::ffi::c_void;

#[link(name = "user32")]
unsafe extern "system" {
    fn GetClipboardSequenceNumber() -> u32;
}

pub(crate) fn clipboard_sequence() -> u32 {
    // SAFETY: this Win32 getter has no input pointers or side effects.
    unsafe { GetClipboardSequenceNumber() }
}

#[link(name = "shell32")]
unsafe extern "system" {
    fn ShellExecuteW(
        hwnd: *mut c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show: i32,
    ) -> *mut c_void;
}

#[link(name = "ole32")]
unsafe extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
    fn CoUninitialize();
}

// Open via the Windows URL association directly, without PowerShell or cmd.exe.
pub(crate) fn open_https(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "잘못된 브라우저 주소입니다.")?;
    if parsed.scheme() != "https" || url.contains('\0') {
        return Err("HTTPS 주소만 열 수 있습니다.".into());
    }
    let operation: Vec<u16> = "open\0".encode_utf16().collect();
    let target: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
    // SAFETY: pointers reference NUL-terminated UTF-16 buffers which remain
    // valid for this call; no shell command line or user-controlled executable.
    let result = std::thread::spawn(move || {
        // Use an STA thread so shell/browser handlers requiring COM also work.
        let initialized = unsafe { CoInitializeEx(std::ptr::null_mut(), 0x2 | 0x4) };
        let result = unsafe {
            ShellExecuteW(std::ptr::null_mut(), operation.as_ptr(), target.as_ptr(),
                std::ptr::null(), std::ptr::null(), 1)
        } as isize;
        if initialized >= 0 { unsafe { CoUninitialize(); } }
        result
    }).join().map_err(|_| "브라우저 실행 작업에 실패했습니다.".to_string())?;
    if result > 32 { Ok(()) } else { Err(format!("Windows 기본 브라우저를 열지 못했습니다 (코드 {result}).")) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_commands_files_and_embedded_nul() {
        for target in ["file:///C:/Windows/System32/cmd.exe", "cmd.exe", "javascript:alert(1)", "https://example.com/\0bad"] {
            assert!(open_https(target).is_err());
        }
    }

    #[test]
    fn windows_clipboard_round_trip() {
        let mut clipboard = arboard::Clipboard::new().expect("clipboard initialization");
        let original = clipboard.get_text().ok();
        let text = "Clipbridge Windows 검사\r\n한글 and emoji 📋";
        let before = clipboard_sequence();
        let written = crate::reliability::retry_transient(|| clipboard.set_text(text),
            |error| matches!(error, arboard::Error::ClipboardOccupied), std::thread::sleep);
        assert!(written.is_ok(), "{written:?}");
        assert_ne!(clipboard_sequence(), before);
        let received = clipboard.get_text();
        if let Some(original) = original { let _ = clipboard.set_text(original); }
        assert_eq!(received.unwrap(), text);
    }
}

#[link(name = "user32")]
unsafe extern "system" {
    fn EnumWindows(callback: unsafe extern "system" fn(*mut c_void, isize) -> i32, parameter: isize) -> i32;
    fn GetWindowThreadProcessId(window: *mut c_void, process: *mut u32) -> u32;
    fn PostMessageW(window: *mut c_void, message: u32, wparam: usize, lparam: isize) -> i32;
}

pub(crate) fn close_browser_window(process_id: u32) {
    unsafe extern "system" fn close_owned_window(window: *mut c_void, expected: isize) -> i32 {
        let mut actual = 0u32;
        // SAFETY: valid HWND supplied by EnumWindows; actual is a writable u32.
        unsafe { GetWindowThreadProcessId(window, &mut actual); }
        if actual == expected as u32 {
            // WM_CLOSE asks only this owned browser process to close gracefully.
            unsafe { PostMessageW(window, 0x0010, 0, 0); }
        }
        1
    }
    // SAFETY: callback does not retain HWNDs or pointers; parameter is a PID.
    unsafe { EnumWindows(close_owned_window, process_id as isize); }
}

use std::path::PathBuf;
use std::sync::Mutex;

pub struct TempTracker {
    files: Mutex<Vec<PathBuf>>,
}

impl Default for TempTracker {
    fn default() -> Self {
        Self {
            files: Mutex::new(Vec::new()),
        }
    }
}

impl TempTracker {
    pub fn track(&self, path: PathBuf) {
        if let Ok(mut guard) = self.files.lock() {
            if !guard.contains(&path) {
                guard.push(path);
            }
        }
    }

    pub fn cleanup_all(&self) {
        if let Ok(mut guard) = self.files.lock() {
            for p in guard.drain(..) {
                let _ = std::fs::remove_file(&p);
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod win_clip {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{copy_nonoverlapping, null_mut};

    #[repr(C)]
    struct DropFiles {
        p_files: u32,
        pt_x: i32,
        pt_y: i32,
        f_nc: i32,
        f_wide: i32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(h_wnd_new_owner: isize) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(u_format: u32, h_mem: isize) -> isize;
        fn CloseClipboard() -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(u_flags: u32, dw_bytes: usize) -> isize;
        fn GlobalLock(h_mem: isize) -> *mut u8;
        fn GlobalUnlock(h_mem: isize) -> i32;
        fn GlobalFree(h_mem: isize) -> isize;
    }

    const CF_HDROP: u32 = 15;
    const GMEM_MOVEABLE: u32 = 0x0002;
    const GMEM_ZEROINIT: u32 = 0x0040;

    pub fn copy_file(path: &str) -> Result<(), String> {
        let mut wide: Vec<u16> = OsStr::new(path).encode_wide().collect();
        wide.push(0); // null terminator for path
        wide.push(0); // double-null terminator for DROPFILES list

        let header_size = std::mem::size_of::<DropFiles>();
        let total_bytes = header_size + wide.len() * 2;

        unsafe {
            let h_mem = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes);
            if h_mem == 0 {
                return Err("GlobalAlloc failed".to_string());
            }

            let ptr = GlobalLock(h_mem);
            if ptr.is_null() {
                GlobalFree(h_mem);
                return Err("GlobalLock failed".to_string());
            }

            let drop_files = DropFiles {
                p_files: header_size as u32,
                pt_x: 0,
                pt_y: 0,
                f_nc: 0,
                f_wide: 1,
            };
            copy_nonoverlapping(
                &drop_files as *const DropFiles as *const u8,
                ptr,
                header_size,
            );
            copy_nonoverlapping(
                wide.as_ptr() as *const u8,
                ptr.add(header_size),
                wide.len() * 2,
            );
            GlobalUnlock(h_mem);

            if OpenClipboard(0) == 0 {
                GlobalFree(h_mem);
                return Err("Could not open clipboard".to_string());
            }
            EmptyClipboard();
            let res = SetClipboardData(CF_HDROP, h_mem);
            CloseClipboard();

            if res == 0 {
                GlobalFree(h_mem);
                return Err("SetClipboardData failed".to_string());
            }
            let _ = null_mut::<u8>();
        }
        Ok(())
    }
}

#[tauri::command]
pub fn copy_file_to_clipboard(path: String) -> Result<(), String> {
    if !std::path::Path::new(&path).exists() {
        return Err("File does not exist".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        return win_clip::copy_file(&path);
    }

    #[cfg(target_os = "macos")]
    {
        let escaped = path.replace('"', "\\\"");
        let script = format!("set the clipboard to (POSIX file \"{escaped}\")");
        let status = std::process::Command::new("osascript")
            .args(["-e", &script])
            .status()
            .map_err(|e| format!("osascript failed: {e}"))?;
        if !status.success() {
            return Err("Failed to copy file to clipboard".to_string());
        }
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        use std::io::Write;
        let uri = format!("file://{path}\n");
        for (cmd, args) in [
            ("wl-copy", vec!["-t", "text/uri-list"]),
            ("xclip", vec!["-selection", "clipboard", "-t", "text/uri-list"]),
        ] {
            if let Ok(mut child) = std::process::Command::new(cmd)
                .args(args)
                .stdin(std::process::Stdio::piped())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(uri.as_bytes());
                }
                if let Ok(st) = child.wait() {
                    if st.success() {
                        return Ok(());
                    }
                }
            }
        }
        return Err("Install wl-copy or xclip to copy files to clipboard".to_string());
    }
}

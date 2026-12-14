#![cfg(target_os = "windows")]

use crate::recorder::CaptureRegion;
use std::ptr::null;
use std::sync::{Arc, Mutex};

#[repr(C)]
struct WndClassW {
    style: u32,
    lpfn_wnd_proc: unsafe extern "system" fn(isize, u32, usize, isize) -> isize,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: isize,
    h_icon: isize,
    h_cursor: isize,
    hbr_background: isize,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
}

#[repr(C)]
struct Msg {
    hwnd: isize,
    message: u32,
    w_param: usize,
    l_param: isize,
    time: u32,
    pt_x: i32,
    pt_y: i32,
}

#[link(name = "user32")]
extern "system" {
    fn RegisterClassW(lp_wnd_class: *const WndClassW) -> u16;
    fn CreateWindowExW(
        dw_ex_style: u32,
        lp_class_name: *const u16,
        lp_window_name: *const u16,
        dw_style: u32,
        x: i32,
        y: i32,
        n_width: i32,
        n_height: i32,
        h_wnd_parent: isize,
        h_menu: isize,
        h_instance: isize,
        lp_param: *const u8,
    ) -> isize;
    fn DefWindowProcW(h_wnd: isize, msg: u32, w_param: usize, l_param: isize) -> isize;
    fn ShowWindow(h_wnd: isize, n_cmd_show: i32) -> i32;
    fn DestroyWindow(h_wnd: isize) -> i32;
    fn SetLayeredWindowAttributes(hwnd: isize, cr_key: u32, b_alpha: u8, dw_flags: u32) -> i32;
    fn SetWindowDisplayAffinity(hwnd: isize, dw_affinity: u32) -> i32;
    fn GetMessageW(lp_msg: *mut Msg, h_wnd: isize, w_msg_filter_min: u32, w_msg_filter_max: u32)
        -> i32;
    fn TranslateMessage(lp_msg: *const Msg) -> i32;
    fn DispatchMessageW(lp_msg: *const Msg) -> isize;
    fn PostThreadMessageW(id_thread: u32, msg: u32, w_param: usize, l_param: isize) -> i32;
}

#[link(name = "gdi32")]
extern "system" {
    fn CreateSolidBrush(color: u32) -> isize;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(lp_module_name: *const u16) -> isize;
    fn GetCurrentThreadId() -> u32;
}

const WS_POPUP: u32 = 0x8000_0000;
const WS_EX_TOPMOST: u32 = 0x0000_0008;
const WS_EX_TRANSPARENT: u32 = 0x0000_0020;
const WS_EX_TOOLWINDOW: u32 = 0x0000_0080;
const WS_EX_LAYERED: u32 = 0x0008_0000;
const WS_EX_NOACTIVATE: u32 = 0x0800_0000;
const SW_SHOWNOACTIVATE: i32 = 4;
const LWA_ALPHA: u32 = 0x0000_0002;
const WDA_EXCLUDEFROMCAPTURE: u32 = 0x0000_0011;
const WM_QUIT: u32 = 0x0012;

pub fn show_border(thread_id_slot: Arc<Mutex<Option<u32>>>, reg: CaptureRegion) {
    hide_border(&thread_id_slot);

    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<u32>();

    std::thread::spawn(move || unsafe {
        let tid = GetCurrentThreadId();
        let _ = ready_tx.send(tid);

        let class_name: Vec<u16> = "KlipzBorderWin\0".encode_utf16().collect();
        let h_instance = GetModuleHandleW(null());
        // COLORREF 0x00BBGGRR -> RGB(239, 68, 68)
        let brush = CreateSolidBrush(0x0044_44EF);

        let wc = WndClassW {
            style: 0,
            lpfn_wnd_proc: DefWindowProcW,
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance,
            h_icon: 0,
            h_cursor: 0,
            hbr_background: brush,
            lpsz_menu_name: null(),
            lpsz_class_name: class_name.as_ptr(),
        };
        RegisterClassW(&wc);

        let t: i32 = 3;
        let x = reg.x.max(0);
        let y = reg.y.max(0);
        let w = reg.width as i32;
        let h = reg.height as i32;

        let bars = [
            (x - t, y - t, w + t * 2, t),
            (x - t, y + h, w + t * 2, t),
            (x - t, y, t, h),
            (x + w, y, t, h),
        ];

        let ex_style = WS_EX_TOPMOST
            | WS_EX_TRANSPARENT
            | WS_EX_TOOLWINDOW
            | WS_EX_LAYERED
            | WS_EX_NOACTIVATE;

        let mut hwnds = Vec::with_capacity(4);
        for (bx, by, bw, bh) in bars {
            let hwnd = CreateWindowExW(
                ex_style,
                class_name.as_ptr(),
                null(),
                WS_POPUP,
                bx,
                by,
                bw.max(1),
                bh.max(1),
                0,
                0,
                h_instance,
                null(),
            );
            if hwnd != 0 {
                SetLayeredWindowAttributes(hwnd, 0, 230, LWA_ALPHA);
                SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
                ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                hwnds.push(hwnd);
            }
        }

        let mut msg = Msg {
            hwnd: 0,
            message: 0,
            w_param: 0,
            l_param: 0,
            time: 0,
            pt_x: 0,
            pt_y: 0,
        };
        while GetMessageW(&mut msg, 0, 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }

        for hwnd in hwnds {
            DestroyWindow(hwnd);
        }
    });

    if let Ok(tid) = ready_rx.recv_timeout(std::time::Duration::from_millis(500)) {
        if let Ok(mut guard) = thread_id_slot.lock() {
            *guard = Some(tid);
        }
    }
}

pub fn hide_border(thread_id_slot: &Arc<Mutex<Option<u32>>>) {
    if let Ok(mut guard) = thread_id_slot.lock() {
        if let Some(tid) = guard.take() {
            unsafe {
                PostThreadMessageW(tid, WM_QUIT, 0, 0);
            }
        }
    }
}

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! The desktop's way in. Everything it does is in `lib.rs`, which is also
//! what Android loads.

fn main() {
    nib_lib::run()
}

//! `nib-slint <vault> [note]`: the prototype on the desktop. `lib.rs` has
//! the editor, so that Android can load it as a library.

fn main() {
    let mut args = std::env::args().skip(1);
    let Some(root) = args.next() else {
        eprintln!("usage: nib-slint <vault> [note]");
        std::process::exit(2);
    };
    nib_slint::open(root, args.next());
}

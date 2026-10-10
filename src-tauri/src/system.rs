//! Handing things to the rest of the desktop: a link to the browser, a note
//! to the file manager.
//!
//! Both go through programs the system already has rather than through
//! `tauri-plugin-opener`. On Linux the plugin talks D-Bus itself, and the
//! async runtime and D-Bus stack it brings for that were 44 of the app's
//! crates; `gdbus` makes the same call and comes with GLib, which WebKitGTK
//! cannot run without. A phone still opens links through the plugin, which
//! is how Android hands a URL to another app.

use std::path::Path;
#[cfg(not(target_os = "android"))]
use std::process::{Command, Stdio};

/// Open `url` in whatever the system opens that kind of link with.
pub fn open_url(url: &str) -> Result<(), String> {
    imp::open_url(&link_to_open(url)?)
}

/// `url` as it is handed to the system, or why it is not.
///
/// Only the schemes a note's links are followed with. A note is text from
/// anywhere, and `file:` or a scheme some program registered would let one
/// run things rather than show them.
///
/// A space or a quote would need quoting on Windows' command line, where
/// every program parses its own. Encoded, a URL is one plain argument
/// everywhere and still the same address.
fn link_to_open(url: &str) -> Result<String, String> {
    let lower = url.to_ascii_lowercase();
    if !["http://", "https://", "mailto:"].iter().any(|scheme| lower.starts_with(scheme)) {
        return Err(format!("not opening {url}: only web and mail links open from a note"));
    }
    Ok(url
        .chars()
        .filter(|c| !c.is_control())
        .map(|c| match c {
            ' ' => "%20".to_string(),
            '"' => "%22".to_string(),
            c => c.to_string(),
        })
        .collect())
}

/// Show `path` in the file manager, selected.
pub fn reveal(path: &Path) -> Result<(), String> {
    let path = std::path::absolute(path).map_err(|err| err.to_string())?;
    imp::reveal(&path)
}

/// Start `command` without waiting for it, and reap it when it exits.
///
/// `xdg-open` can stay until the browser it started closes, and the window
/// should not wait for that; nor should a finished one be left a zombie.
#[cfg(not(target_os = "android"))]
fn launch(command: &mut Command) -> Result<(), String> {
    let name = command.get_program().to_string_lossy().into_owned();
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("could not start {name}: {err}"))?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(windows)]
mod imp {
    use super::launch;
    use std::os::windows::process::CommandExt;
    use std::path::Path;
    use std::process::Command;

    pub fn open_url(url: &str) -> Result<(), String> {
        launch(Command::new("rundll32.exe").arg("url.dll,FileProtocolHandler").arg(url))
    }

    /// Explorer reads `/select,` and the path as one argument with only the
    /// path quoted, which is not how Rust would quote it, so the argument is
    /// written out as is. A Windows path cannot hold a quote to break it.
    pub fn reveal(path: &Path) -> Result<(), String> {
        let select = format!("/select,\"{}\"", path.display());
        launch(Command::new("explorer.exe").raw_arg(select))
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::launch;
    use std::path::Path;
    use std::process::Command;

    pub fn open_url(url: &str) -> Result<(), String> {
        launch(Command::new("open").arg(url))
    }

    pub fn reveal(path: &Path) -> Result<(), String> {
        launch(Command::new("open").arg("-R").arg(path))
    }
}

#[cfg(all(unix, not(target_os = "macos"), not(target_os = "android")))]
mod imp {
    use super::launch;
    use std::os::unix::ffi::OsStrExt;
    use std::path::Path;
    use std::process::{Command, Stdio};

    pub fn open_url(url: &str) -> Result<(), String> {
        launch(Command::new("xdg-open").arg(url))
    }

    /// Ask the file manager over D-Bus to show the note selected, as the
    /// file managers of GNOME, KDE, Xfce and others answer to. Without one
    /// that does, the note's folder opens instead, with nothing selected.
    pub fn reveal(path: &Path) -> Result<(), String> {
        let shown = Command::new("gdbus")
            .args(["call", "--session"])
            .args(["--dest", "org.freedesktop.FileManager1"])
            .args(["--object-path", "/org/freedesktop/FileManager1"])
            .args(["--method", "org.freedesktop.FileManager1.ShowItems"])
            .arg(format!("['{}']", file_uri(path)))
            .arg("")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .is_ok_and(|status| status.success());
        if shown {
            return Ok(());
        }
        let folder = path.parent().unwrap_or(path);
        launch(Command::new("xdg-open").arg(folder))
    }

    /// `path` as a `file://` URI, with every byte that is not plainly safe
    /// percent-encoded. That includes the quote and backslash that would end
    /// the string `gdbus` reads it as.
    fn file_uri(path: &Path) -> String {
        let mut uri = String::from("file://");
        for &byte in path.as_os_str().as_bytes() {
            if byte.is_ascii_alphanumeric() || b"/-._~".contains(&byte) {
                uri.push(byte as char);
            } else {
                uri.push_str(&format!("%{byte:02X}"));
            }
        }
        uri
    }

    #[cfg(test)]
    mod tests {
        use super::file_uri;
        use std::path::Path;

        #[test]
        fn encodes_what_would_end_the_string() {
            assert_eq!(
                file_uri(Path::new("/home/a/it's \\ ö.md")),
                "file:///home/a/it%27s%20%5C%20%C3%B6.md"
            );
        }
    }
}

#[cfg(target_os = "android")]
mod imp {
    use std::path::Path;

    /// The front end opens links through the plugin on a phone, and never
    /// asks this.
    pub fn open_url(_url: &str) -> Result<(), String> {
        Err("links open through the opener plugin on Android".to_string())
    }

    /// A phone has nothing that answers to being pointed at a file.
    pub fn reveal(_path: &Path) -> Result<(), String> {
        Err("there is no file manager to show it in on Android".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::link_to_open;

    #[test]
    fn opens_only_web_and_mail_links() {
        for url in ["http://a.org", "https://a.org/b", "HTTPS://A.ORG", "mailto:a@b.org"] {
            assert_eq!(link_to_open(url).as_deref(), Ok(url));
        }
        for url in ["file:///etc/passwd", "javascript:alert(1)", "ssh://a.org", "", "a.org", " http://a.org"] {
            assert!(link_to_open(url).is_err(), "{url} should be refused");
        }
    }

    #[test]
    fn encodes_what_needs_quoting() {
        assert_eq!(link_to_open("https://a.org/a b\"c").as_deref(), Ok("https://a.org/a%20b%22c"));
        assert_eq!(link_to_open("https://a.org/a\nb\tc").as_deref(), Ok("https://a.org/abc"));
    }
}

//! A separately profiled browser process: never close the user's normal browser.
use std::{path::{Path, PathBuf}, process::{Child, Command}};

pub(crate) struct AuthBrowser { child: Child }

impl AuthBrowser {
    pub(crate) fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub(crate) fn close(&mut self) {
        if !self.running() { return; }
        #[cfg(windows)]
        crate::windows_support::close_browser_window(self.child.id());
        #[cfg(not(windows))]
        {
            // Only the dedicated Chromium process created with our own profile.
            let _ = Command::new("/bin/kill").args(["-TERM", &self.child.id().to_string()]).status();
        }
    }
}

pub(crate) fn open(url: &str, data_dir: &Path) -> Result<Option<AuthBrowser>, String> {
    let candidates = browser_candidates();
    let Some(executable) = candidates.into_iter().find(|path| path.is_file()) else { return Ok(None); };
    let profile = data_dir.join("google-login-profile");
    std::fs::create_dir_all(&profile).map_err(|_| "로그인 창을 준비하지 못했습니다.".to_string())?;
    let mut command = Command::new(executable);
    command.arg(format!("--user-data-dir={}", profile.display()))
        .args(["--no-first-run", "--no-default-browser-check", "--disable-background-mode"])
        .arg(format!("--app={url}"));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let child = command.spawn().map_err(|_| "Google 로그인 창을 열지 못했습니다.".to_string())?;
    Ok(Some(AuthBrowser { child }))
}

fn browser_candidates() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        let mut paths = Vec::new();
        for name in ["ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"] {
            if let Some(root) = std::env::var_os(name) {
                for relative in ["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"] {
                    paths.push(PathBuf::from(&root).join(relative));
                }
            }
        }
        paths
    }
    #[cfg(target_os = "macos")]
    { vec![PathBuf::from("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"), PathBuf::from("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")] }
    #[cfg(not(any(windows, target_os = "macos")))]
    { vec![] }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{thread, time::{Duration, Instant}};

    #[test]
    fn closes_only_the_dedicated_login_process() {
        let temporary = std::env::temp_dir().join(format!("clipbridge-auth-test-{}", uuid::Uuid::new_v4()));
        let mut browser = open("about:blank", &temporary).unwrap()
            .expect("Windows auth test requires Edge or Chrome");
        // Give Chromium time to create its top-level window on the CI desktop.
        thread::sleep(Duration::from_secs(3));
        assert!(browser.running(), "isolated browser must start before testing close");
        let deadline = Instant::now() + Duration::from_secs(15);
        while browser.running() && Instant::now() < deadline {
            browser.close();
            thread::sleep(Duration::from_millis(250));
        }
        let closed = !browser.running();
        if !closed { let _ = browser.child.kill(); let _ = browser.child.wait(); }
        let _ = std::fs::remove_dir_all(temporary);
        assert!(closed, "the authentication window must close without killing normal browsers");
    }
}

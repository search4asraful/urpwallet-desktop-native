use directories::ProjectDirs;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

const HANDSHAKE_OK: &str = "URPWALLET_OK";
const CMD_SHOW: &str = "SHOW";
const CMD_PING: &str = "PING";
const CONNECT_TIMEOUT: Duration = Duration::from_millis(300);
const IO_TIMEOUT: Duration = Duration::from_millis(500);

/// Result of attempting to acquire the single-instance lock.
pub enum AcquireResult {
    /// This process is the primary instance and holds the lock.
    Primary(SingleInstanceGuard),
    /// Another instance is already running and has been notified.
    SecondaryNotified,
}

/// Holds the single-instance port file and listener for the primary process.
pub struct SingleInstanceGuard {
    listener: Option<TcpListener>,
    port: u16,
    port_file: PathBuf,
}

impl SingleInstanceGuard {
    /// Starts a background thread listening for secondary-instance wakeup commands.
    pub fn start_listener<F>(&mut self, on_show: F)
    where
        F: Fn() + Send + 'static,
    {
        let Some(listener) = self.listener.take() else {
            return;
        };

        std::thread::Builder::new()
            .name("urpwallet-single-instance".to_string())
            .spawn(move || {
                for stream in listener.incoming().flatten() {
                    handle_client(stream, &on_show);
                }
            })
            .ok();
    }
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if let Ok(contents) = fs::read_to_string(&self.port_file)
            && contents.trim().parse::<u16>().ok() == Some(self.port)
        {
            let _ = fs::remove_file(&self.port_file);
        }
    }
}

/// Returns the default path for the single-instance port file.
pub fn default_port_file() -> PathBuf {
    if let Some(proj_dirs) = ProjectDirs::from("com", "urpwallet", "urpwallet") {
        proj_dirs.data_local_dir().join("instance.port")
    } else {
        std::env::temp_dir().join("urpwallet-instance.port")
    }
}

/// Acquires the single-instance lock or notifies an already-running instance.
pub fn acquire(port_file: &Path, show_existing: bool) -> std::io::Result<AcquireResult> {
    if let Ok(contents) = fs::read_to_string(port_file)
        && let Ok(port) = contents.trim().parse::<u16>()
        && notify_existing(port, show_existing)
    {
        return Ok(AcquireResult::SecondaryNotified);
    }

    if let Some(parent) = port_file.parent() {
        fs::create_dir_all(parent)?;
    }

    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    fs::write(port_file, port.to_string())?;

    Ok(AcquireResult::Primary(SingleInstanceGuard {
        listener: Some(listener),
        port,
        port_file: port_file.to_path_buf(),
    }))
}

fn notify_existing(port: u16, show_existing: bool) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) else {
        return false;
    };

    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let cmd = if show_existing { CMD_SHOW } else { CMD_PING };
    if writeln!(stream, "{cmd}").is_err() || stream.flush().is_err() {
        return false;
    }

    let mut response = String::new();
    let mut reader = BufReader::new(stream);
    reader.read_line(&mut response).is_ok() && response.trim() == HANDSHAKE_OK
}

fn handle_client<F>(mut stream: TcpStream, on_show: &F)
where
    F: Fn(),
{
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));

    let mut line = String::new();
    let mut reader = BufReader::new(&stream);
    if reader.read_line(&mut line).is_err() {
        return;
    }

    match line.trim() {
        CMD_SHOW => {
            let _ = writeln!(stream, "{HANDSHAKE_OK}");
            let _ = stream.flush();
            on_show();
        }
        CMD_PING => {
            let _ = writeln!(stream, "{HANDSHAKE_OK}");
            let _ = stream.flush();
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn secondary_instance_notifies_primary_and_triggers_show() {
        let dir = tempfile::tempdir().unwrap();
        let port_file = dir.path().join("instance.port");

        let mut guard = match acquire(&port_file, true).unwrap() {
            AcquireResult::Primary(g) => g,
            AcquireResult::SecondaryNotified => panic!("expected primary instance"),
        };

        let show_count = Arc::new(AtomicUsize::new(0));
        let show_count_clone = Arc::clone(&show_count);
        guard.start_listener(move || {
            show_count_clone.fetch_add(1, Ordering::SeqCst);
        });

        // Second launch with show_existing=true should notify primary and increment count
        match acquire(&port_file, true).unwrap() {
            AcquireResult::SecondaryNotified => {}
            AcquireResult::Primary(_) => panic!("expected secondary to notify primary"),
        }
        assert_eq!(show_count.load(Ordering::SeqCst), 1);

        // Second launch with show_existing=false (--minimized) should notify without showing
        match acquire(&port_file, false).unwrap() {
            AcquireResult::SecondaryNotified => {}
            AcquireResult::Primary(_) => panic!("expected secondary to notify primary"),
        }
        assert_eq!(show_count.load(Ordering::SeqCst), 1);

        drop(guard);
        assert!(!port_file.exists());
    }

    #[test]
    fn stale_port_file_is_replaced_by_new_primary() {
        let dir = tempfile::tempdir().unwrap();
        let port_file = dir.path().join("instance.port");

        // Bind and immediately drop a listener to obtain an unused port
        let unused_port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        fs::write(&port_file, unused_port.to_string()).unwrap();

        let guard = match acquire(&port_file, true).unwrap() {
            AcquireResult::Primary(g) => g,
            AcquireResult::SecondaryNotified => panic!("expected stale port file to be replaced"),
        };
        assert_ne!(guard.port, unused_port);
    }
}

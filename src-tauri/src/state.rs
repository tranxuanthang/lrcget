use std::sync::{Mutex, MutexGuard};

use rusqlite::Connection;
use tauri::{AppHandle, Manager, State};

use crate::player::Player;

use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum NotifyType {
    #[serde(rename = "success")]
    Success,
    #[serde(rename = "error")]
    Error,
    #[serde(rename = "info")]
    Info,
    #[serde(rename = "warning")]
    Warning,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notify {
    pub message: String,
    #[serde(rename = "type")]
    pub notify_type: NotifyType,
}

pub struct AppState {
    pub db: std::sync::Mutex<Option<Connection>>,
    pub player: std::sync::Mutex<Option<Player>>,
    pub queued_notifications: std::sync::Mutex<Vec<Notify>>,
}

impl AppState {
    /// Locks the player.
    ///
    /// If anything panics while holding this lock, the mutex is poisoned and
    /// `lock()` fails from then on, so a single bad file used to stop playback
    /// until LRCGET was restarted (#412). Take the lock back instead and stop
    /// whatever was half set up.
    pub fn player(&self) -> MutexGuard<'_, Option<Player>> {
        lock_or_reset(&self.player, |player| {
            eprintln!("A panic happened while the player was locked, resetting the player");
            if let Some(player) = player {
                player.stop();
            }
        })
    }
}

/// Locks `mutex`. If it was poisoned, clears the poison, runs `reset` on the
/// value and returns the guard.
fn lock_or_reset<T>(mutex: &Mutex<T>, reset: impl FnOnce(&mut T)) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| {
        mutex.clear_poison();
        let mut guard = poisoned.into_inner();
        reset(&mut guard);
        guard
    })
}

pub trait ServiceAccess {
    fn db<F, TResult>(&self, operation: F) -> TResult
    where
        F: FnOnce(&Connection) -> TResult;

    fn db_mut<F, TResult>(&self, operation: F) -> TResult
    where
        F: FnOnce(&mut Connection) -> TResult;
}

impl ServiceAccess for AppHandle {
    fn db<F, TResult>(&self, operation: F) -> TResult
    where
        F: FnOnce(&Connection) -> TResult,
    {
        let app_state: State<AppState> = self.state();
        let db_connection_guard = app_state.db.lock().unwrap();
        let db = db_connection_guard.as_ref().unwrap();

        operation(db)
    }

    fn db_mut<F, TResult>(&self, operation: F) -> TResult
    where
        F: FnOnce(&mut Connection) -> TResult,
    {
        let app_state: State<AppState> = self.state();
        let mut db_connection_guard = app_state.db.lock().unwrap();
        let db = db_connection_guard.as_mut().unwrap();

        operation(db)
    }
}

#[cfg(test)]
mod tests {
    use super::lock_or_reset;
    use std::sync::Mutex;

    #[test]
    fn poisoned_lock_is_reset_and_usable_again() {
        let mutex = Mutex::new(Some(1));
        let _ = std::panic::catch_unwind(|| {
            let mut guard = mutex.lock().unwrap();
            *guard = Some(2);
            panic!("simulated panic while holding the lock");
        });
        assert!(mutex.is_poisoned());

        let mut resets = 0;
        let guard = lock_or_reset(&mutex, |value| {
            resets += 1;
            *value = None;
        });
        assert_eq!(*guard, None);
        drop(guard);

        assert_eq!(resets, 1);
        assert!(!mutex.is_poisoned());
        assert!(mutex.lock().is_ok());
    }

    #[test]
    fn healthy_lock_is_not_reset() {
        let mutex = Mutex::new(Some(1));
        let guard = lock_or_reset(&mutex, |_| panic!("reset should not run"));
        assert_eq!(*guard, Some(1));
    }
}

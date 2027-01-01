//! The agent runner, copied from Surface's `crates/cli/src/connect/` and adapted: the app
//! starts the person's own Claude Code in the project's folder and streams what it does to its
//! own window. Nothing here depends on Surface, and the two copies may drift.

pub mod claude;
pub mod rules;
pub mod session;
pub mod shell;
pub mod stream;
pub mod turn;

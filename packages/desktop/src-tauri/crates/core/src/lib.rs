//! Everything the Design Hub desktop app does that needs no window: the agent runner
//! ([`agent`]), the chat and its file ([`chat`]), checkpoints ([`checkpoint`]), the MCP server
//! the agent reads the window through ([`mcp`]), the files its commands wrote ([`made`]), the
//! prototypes' pictures ([`faces`]), the
//! project's dev server ([`project`]), the chats of no project ([`studio`]), a studio page's requests
//! done without Claude ([`steps`]) and the optional API key ([`keychain`]). The Tauri app in
//! `src-tauri/src` is the window around it.

pub mod agent;
pub mod allowed;
pub mod appearance;
pub mod chat;
pub mod chats;
pub mod checkpoint;
pub mod env;
pub mod faces;
pub mod items;
pub mod keychain;
pub mod made;
pub mod mcp;
pub mod project;
pub mod steps;
pub mod studio;

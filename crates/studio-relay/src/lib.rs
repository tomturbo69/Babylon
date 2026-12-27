//! The meeting point of a network game: rooms, and passing messages between those in a room. It knows nothing about the game.
//! Speaks the protocol of `packages/runtime/src/net/relay.ts` over WebSockets.
mod origins;
mod rooms;
mod server;

pub use origins::Origins;
pub use rooms::Limits;
pub use server::{Options, Relay};

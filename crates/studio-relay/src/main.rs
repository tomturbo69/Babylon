//! A server that players of a game can meet on. See `--help`.
use std::error::Error;
use studio_relay::{Options, Origins, Relay};

const HELP: &str = "Lets players of network games find each other and passes on their messages.

Usage: studio-relay [--port <number>] [--bind <address>] [--origin <address>]...

  --port <number>     Port to listen on, 0 for any free one. Default: 7777
  --bind <address>    Address to listen on: 127.0.0.1 for this computer only (default), 0.0.0.0 for everyone who can reach it
  --origin <address>  Only web pages from here may connect, for example https://play.example.com. Can be given several times.
                      Desktop games connect from http://game.localhost (Windows) or game://localhost.
  --help              Shows this text";

fn main() {
    if let Err(e) = run() { eprintln!("{e}"); std::process::exit(1) }
}
fn run() -> Result<(), Box<dyn Error>> {
    let (mut options, mut origins, mut args) = (Options { port: 7777, ..Options::default() }, Vec::new(), std::env::args().skip(1));
    while let Some(arg) = args.next() {
        if arg == "--help" || arg == "-h" { println!("{HELP}"); return Ok(()) }
        let (name, value) = match arg.split_once('=') { Some((n, v)) => (n.to_owned(), Some(v.to_owned())), None => (arg, None) };
        if !matches!(name.as_str(), "--port" | "--bind" | "--origin") { return Err(format!("Unknown option {name}. Try --help.").into()) }
        let value = value.or_else(|| args.next()).ok_or_else(|| format!("{name} needs a value."))?;
        match name.as_str() {
            "--port" => options.port = value.parse().map_err(|_| format!("\"{value}\" is not a port. It should be a number up to 65535."))?,
            "--bind" => options.bind = value.parse().map_err(|_| format!("\"{value}\" is not an address of this computer, such as 0.0.0.0 or 127.0.0.1."))?,
            _ => origins.push(value),
        }
    }
    if !origins.is_empty() { options.origins = Origins::Only(origins) }
    let port = options.port;
    let relay = Relay::start(options).map_err(|e| format!("Port {port} cannot be opened: {e}"))?;
    println!("Listening on ws://{}", relay.address());
    loop { std::thread::park() }
}

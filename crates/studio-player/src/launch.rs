//! The command line. Playing together is handed to the page in its address, where `parseLaunch` in the runtime's net/launch.ts reads it.
use std::net::IpAddr;

use percent_encoding::{utf8_percent_encode, NON_ALPHANUMERIC};

pub const HELP: &str = "Options for playing together:

  --host                    Start a game that others can join
  --server                  The same without a player of one's own
  --join [<address>]        Join a game, for example --join 192.168.0.5
                            Without an address: at the server the game was made for
  --room <code>             Which room to open or to join
  --name <name>             Name of the player
  --password <password>     Only those who know it can join
  --topology server|peer    Whether the host decides about everything, or every player about what is theirs
  --port <number>           Port of the server this computer opens, or of the address to join
  --bind <address>          Address of this computer to open the server on. Default: 0.0.0.0, everyone who can reach it

  --help                    Shows this text";

#[derive(Debug, Default, PartialEq)]
pub struct Launch {
    pub help: bool,
    /// With the question mark, or nothing.
    pub query: String,
    /// Takes the place of the port the game asks for.
    pub port: Option<u16>,
    pub bind: Option<IpAddr>,
}

pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Launch, String> {
    let (mut launch, mut net, mut address, mut query) = (Launch::default(), None, None, Vec::new());
    let mut args = args.into_iter().peekable();
    while let Some(arg) = args.next() {
        let (name, given) = match arg.split_once('=') { Some((n, v)) => (n, Some(v.to_owned())), None => (arg.as_str(), None) };
        let Some(name) = name.strip_prefix("--") else { continue };
        // What follows is the value unless it is the next option.
        let mut value = || given.clone().or_else(|| args.next_if(|a| !a.starts_with("--")));
        match name {
            "help" => launch.help = true,
            "host" | "server" | "join" => {
                if net.is_some_and(|n| n != name) { return Err("Only one of --host, --server and --join is possible.".into()) }
                net = Some(match name { "host" => "host", "server" => "server", _ => { address = value(); "join" } });
            }
            "room" | "name" | "password" | "topology" | "port" | "bind" => {
                let value = value().ok_or_else(|| format!("--{name} needs a value."))?;
                match name {
                    "port" => launch.port = Some(value.parse().ok().filter(|p| *p > 0).ok_or_else(|| format!("\"{value}\" is not a port. It should be a number from 1 to 65535."))?),
                    "bind" => launch.bind = Some(value.parse().map_err(|_| format!("\"{value}\" is not an address of this computer, such as 0.0.0.0 or 192.168.0.5."))?),
                    "topology" if value != "server" && value != "peer" => return Err("--topology is either server or peer.".into()),
                    _ => query.push((name.to_owned(), value)),
                }
            }
            // Shops and launchers add options of their own.
            _ => {}
        }
    }
    if let Some(net) = net {
        if let Some(a) = address.map(|a| a.trim().to_owned()).filter(|a| !a.is_empty()) { query.push(("url".into(), match launch.port { Some(p) if lacks_port(&a) => format!("{a}:{p}"), _ => a })) }
        query.insert(0, ("net".into(), net.into()));
        // Whoever names a port or an address of this computer means this computer, not the server the game was made for.
        if net != "join" && (launch.port.is_some() || launch.bind.is_some()) { query.push(("own".into(), "1".into())) }
        launch.query = format!("?{}", query.iter().map(|(k, v)| format!("{k}={}", utf8_percent_encode(v, NON_ALPHANUMERIC))).collect::<Vec<_>>().join("&"));
    }
    Ok(launch)
}
/// Full addresses stay as they are; they have a usual port of their own.
fn lacks_port(address: &str) -> bool {
    !address.contains('/') && !address.starts_with("local:") && !address.rsplit_once(':').is_some_and(|(_, p)| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn query(line: &str) -> Result<String, String> { parse(line.split(' ').map(String::from)).map(|l| l.query) }

    #[test]
    fn command_lines() {
        for (line, is) in [
            ("", ""), ("-psn_0_1 file --fancy x --name Bo", ""),
            ("--host", "?net=host"), ("--server --room Lobby --topology=peer", "?net=server&room=Lobby&topology=peer"),
            ("--join 192.168.0.5 --name Bo", "?net=join&name=Bo&url=192%2E168%2E0%2E5"),
            ("--join --room A&b=c", "?net=join&room=A%26b%3Dc"),
            ("--port 80 --join a.b", "?net=join&url=a%2Eb%3A80"), ("--port 80 --join a.b:90", "?net=join&url=a%2Eb%3A90"), ("--port 80 --join wss://a.b", "?net=join&url=wss%3A%2F%2Fa%2Eb"),
            ("--host --port 7000", "?net=host&own=1"), ("--server --bind 127.0.0.1", "?net=server&own=1"),
            ("--host --password=--x=1", "?net=host&password=%2D%2Dx%3D1"),
        ] { assert_eq!(query(line).as_deref(), Ok(is), "{line}") }
        assert_eq!(parse(["--name", "Jörg & Söhne", "--host"].map(String::from)).unwrap().query, "?net=host&name=J%C3%B6rg%20%26%20S%C3%B6hne");
        for bad in ["--host --join a", "--host --port", "--host --port 0", "--port 70000", "--topology ring", "--name --host", "--bind home"] { assert!(query(bad).is_err(), "{bad}") }
        let l = parse(["--host", "--port", "7000", "--bind", "127.0.0.1", "--help"].map(String::from)).unwrap();
        assert_eq!((l.port, l.bind, l.help), (Some(7000), "127.0.0.1".parse().ok(), true));
    }
}

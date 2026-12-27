//! Lets the game open a server that others in the local network can join. Nothing listens before the game asks for it.
use std::net::{IpAddr, Ipv4Addr, UdpSocket};
use std::sync::mpsc;
use std::time::Duration;

use serde::Serialize;
use studio_relay::{Options, Origins, Relay};

/// What `studioHost.openServer` resolves to.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Opened { pub url: String, pub addresses: Vec<String> }

enum Job { Open { port: u16, answer: Box<dyn FnOnce(Result<Opened, String>) + Send> }, Close, End(mpsc::Sender<()>) }

/// Opens and closes one after the other on a thread of its own, because both can take a moment.
pub struct Hosting { jobs: mpsc::Sender<Job> }
impl Hosting {
    /// `port` takes the place of the one the game asks for.
    pub fn new(bind: Option<IpAddr>, port: Option<u16>) -> Self {
        let (jobs, queue) = mpsc::channel();
        std::thread::spawn(move || {
            let bind = bind.unwrap_or(Ipv4Addr::UNSPECIFIED.into());
            let mut relay: Option<Relay> = None;
            for job in queue {
                match job {
                    Job::Open { port: wanted, answer } => answer(open(&mut relay, bind, port.unwrap_or(wanted))),
                    Job::Close => relay = None,
                    Job::End(done) => { drop(relay); let _ = done.send(()); return }
                }
            }
        });
        Self { jobs }
    }
    pub fn open(&self, port: u16, answer: impl FnOnce(Result<Opened, String>) + Send + 'static) { let _ = self.jobs.send(Job::Open { port, answer: Box::new(answer) }); }
    pub fn close(&self) { let _ = self.jobs.send(Job::Close); }
    /// Closes the server and waits a moment until everyone has been told.
    pub fn end(&self) {
        let (done, ended) = mpsc::channel();
        if self.jobs.send(Job::End(done)).is_ok() { let _ = ended.recv_timeout(Duration::from_secs(1)); }
    }
}

fn open(relay: &mut Option<Relay>, bind: IpAddr, port: u16) -> Result<Opened, String> {
    let relay = match relay {
        Some(r) => r,
        None => relay.insert(Relay::start(Options { bind, port, any_port: true, origins: Origins::Local, ..Options::default() }).map_err(|e| format!("The server for other players could not be opened: {e}"))?),
    };
    let port = relay.port();
    let own = if bind.is_unspecified() { Ipv4Addr::LOCALHOST.into() } else { bind };
    let with_port = |ip: IpAddr| std::net::SocketAddr::new(ip, port).to_string();
    let mut addresses: Vec<String> = if bind.is_unspecified() { lan().into_iter().map(|ip| with_port(ip.into())).collect() } else { vec![with_port(own)] };
    // Without a network, others on this computer can still join.
    if addresses.is_empty() { addresses.push(with_port(own)) }
    Ok(Opened { url: format!("ws://{}", with_port(own)), addresses })
}

struct Adapter { name: String, ip: Ipv4Addr, hardware: bool }

/// Addresses of this computer in local networks, the one that others most likely reach first.
fn lan() -> Vec<Ipv4Addr> {
    let adapters = if_addrs::get_if_addrs().unwrap_or_default().into_iter().filter(|i| i.is_oper_up()).filter_map(|i| match i.ip() {
        IpAddr::V4(ip) => Some(Adapter { hardware: i.mac_addr.is_some_and(|m| !m.is_zero()) && !i.is_p2p(), ip, name: i.name }),
        IpAddr::V6(_) => None,
    }).collect();
    rank(adapters, default_route())
}
/// Connecting a UDP socket sends nothing, it only makes the system choose the way it would take. The address is one that nobody has.
fn default_route() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match socket.local_addr().ok()?.ip() { IpAddr::V4(ip) => Some(ip), IpAddr::V6(_) => None }
}
/// Networks between virtual machines and tunnels to elsewhere come last, even if a VPN takes all the traffic: the other players are at home.
fn rank(adapters: Vec<Adapter>, default: Option<Ipv4Addr>) -> Vec<Ipv4Addr> {
    const VIRTUAL: [&str; 17] = ["vethernet", "virtual", "vmware", "vbox", "docker", "br-", "veth", "virbr", "wsl", "hyper-v", "vpn", "nordlynx", "wireguard", "tailscale", "zerotier", "tun", "tap"];
    let mut all: Vec<(bool, bool, u8, Ipv4Addr)> = adapters.into_iter().filter(|a| !a.ip.is_loopback() && !a.ip.is_link_local() && !a.ip.is_unspecified()).map(|a| {
        let name = a.name.to_lowercase();
        let usual = match a.ip.octets() { [192, 168, ..] => 0, [10, ..] => 1, _ if a.ip.is_private() => 2, _ => 3 };
        (!a.hardware || VIRTUAL.iter().any(|v| name.contains(v)), Some(a.ip) != default, usual, a.ip)
    }).collect();
    all.sort();
    all.dedup();
    all.into_iter().map(|a| a.3).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_at_home_comes_first() {
        let a = |name: &str, ip: &str, hardware| Adapter { name: name.into(), ip: ip.parse().unwrap(), hardware };
        let all = || vec![a("Loopback", "127.0.0.1", false), a("vEthernet (WSL)", "172.20.0.1", true), a("NordLynx", "10.5.0.2", false), a("WLAN", "10.0.0.7", true), a("Ethernet", "192.168.1.34", true), a("Ethernet 2", "169.254.3.4", true)];
        let ranked = |default: &str| rank(all(), default.parse().ok()).iter().map(|ip| ip.to_string()).collect::<Vec<_>>();
        assert_eq!(ranked("10.0.0.7"), ["10.0.0.7", "192.168.1.34", "10.5.0.2", "172.20.0.1"]);
        assert_eq!(ranked("10.5.0.2"), ["192.168.1.34", "10.0.0.7", "10.5.0.2", "172.20.0.1"]);
        assert!(rank(vec![a("lo", "127.0.0.1", false)], None).is_empty());
    }

    #[test]
    fn opens_once_and_closes() {
        let hosting = Hosting::new(Some(Ipv4Addr::LOCALHOST.into()), None);
        let open = |port| { let (tx, rx) = mpsc::channel(); hosting.open(port, move |r| { let _ = tx.send(r); }); rx.recv_timeout(Duration::from_secs(5)).unwrap().unwrap() };
        let first = open(0);
        assert_eq!(first.url, format!("ws://{}", first.addresses[0]));
        assert_eq!(open(1), first);
        let reachable = || std::net::TcpStream::connect(&first.addresses[0]).is_ok();
        assert!(reachable());
        hosting.close();
        // Taken by somebody else in the meantime: another port.
        let port = first.addresses[0].rsplit(':').next().unwrap().parse().unwrap();
        assert_eq!(open(port), first);
        hosting.close();
        let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        assert_ne!(open(taken.local_addr().unwrap().port()).addresses[0], taken.local_addr().unwrap().to_string());
        hosting.end();
        assert!(!reachable());
    }

    #[test]
    fn this_computer() {
        let all = lan();
        assert!(all.iter().all(|ip| !ip.is_loopback()));
        println!("{all:?}, default route {:?}", default_route());
    }
}

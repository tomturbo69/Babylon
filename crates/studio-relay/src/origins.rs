use std::net::IpAddr;

/// Which web pages may connect. Browsers let any page open a WebSocket to any address, the user's own computer included, and tell only
/// where the page came from. Programs that are not browsers send no origin and are always let in.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Origins {
    /// For servers that are public anyway.
    #[default]
    Any,
    /// Desktop games, and pages from this computer or the local network. Keeps websites out of a server on a player's own computer.
    Local,
    /// Exactly these, such as `https://play.example.com`.
    Only(Vec<String>),
}
impl Origins {
    pub fn allow(&self, origin: Option<&str>) -> bool {
        let Some(origin) = origin else { return true };
        match self {
            Origins::Any => true,
            Origins::Only(list) => list.iter().any(|o| o.trim_end_matches('/').eq_ignore_ascii_case(origin)),
            Origins::Local => {
                // Desktop builds come from http://game.localhost or game://localhost. A sandboxed frame of any website is "null".
                let Some((_, rest)) = origin.split_once("://") else { return false };
                let host = match rest.strip_prefix('[') {
                    Some(v6) => v6.split(']').next().unwrap_or(""),
                    None => rest.split([':', '/']).next().unwrap_or(""),
                }.to_ascii_lowercase();
                host == "localhost" || host.ends_with(".localhost") || host.parse::<IpAddr>().is_ok_and(|ip| match ip {
                    IpAddr::V4(ip) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
                    IpAddr::V6(ip) => ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local(),
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn websites_do_not_reach_local_servers() {
        for o in ["http://game.localhost", "game://localhost", "http://localhost:5183", "http://127.0.0.1:80", "http://192.168.1.20:8080", "https://10.0.0.5", "http://[::1]:3000", "http://[fd00::1]"] { assert!(Origins::Local.allow(Some(o)), "{o}") }
        for o in ["https://example.com", "null", "", "http://localhost.example.com", "http://evillocalhost", "http://8.8.8.8", "http://127.0.0.1.example.com", "http://192.168.1.20@example.com", "http://[2001:db8::1]"] { assert!(!Origins::Local.allow(Some(o)), "{o}") }
        assert!(Origins::Local.allow(None) && Origins::Any.allow(Some("https://example.com")));
        let only = Origins::Only(vec!["https://Play.example.com/".into()]);
        assert_eq!([Some("https://play.example.com"), Some("https://play.example.com.evil.com"), None].map(|o| only.allow(o)), [true, false, true]);
    }
}

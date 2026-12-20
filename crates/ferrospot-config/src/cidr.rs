//! Source address ranges (`10.10.0.0/16`, `fd00::/8`, or one address) for
//! `[metrics] allow` (#299). Small enough to write here rather than add a
//! crate: parse, check the prefix, test membership.

use std::net::IpAddr;

/// One address range: a network address and its prefix length. A bare
/// address is the range of just that address (`/32` or `/128`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cidr {
    addr: IpAddr,
    prefix: u8,
}

impl Cidr {
    /// Parse `addr` or `addr/prefix`. Host bits set below the prefix
    /// (`10.0.0.1/8`) are refused, so what is written is what is matched.
    pub fn parse(text: &str) -> Result<Self, String> {
        let (addr, prefix) = match text.split_once('/') {
            Some((a, p)) => (a, Some(p)),
            None => (text, None),
        };
        let addr: IpAddr = addr
            .parse()
            .map_err(|_| "must be an IP address or a range such as 192.168.1.0/24".to_owned())?;
        let max = if addr.is_ipv4() { 32 } else { 128 };
        let prefix = match prefix {
            None => max,
            Some(p) => match p.parse::<u8>() {
                Ok(n) if n <= max && p.bytes().all(|b| b.is_ascii_digit()) => n,
                _ => return Err(format!("the prefix length must be 0 to {max}")),
            },
        };
        let cidr = Self { addr, prefix };
        if cidr.network() != bits(addr) {
            return Err(format!(
                "has host bits set below /{prefix}; write its network address"
            ));
        }
        Ok(cidr)
    }

    /// Whether `ip` is in the range. An IPv4-mapped IPv6 address
    /// (`::ffff:10.0.0.1`) counts as its IPv4 address.
    #[must_use]
    pub fn contains(&self, ip: IpAddr) -> bool {
        let ip = match ip {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
            v4 @ IpAddr::V4(_) => v4,
        };
        if ip.is_ipv4() != self.addr.is_ipv4() {
            return false;
        }
        mask(bits(ip), self.width(), self.prefix) == self.network()
    }

    /// The prefix length (`32` or `128` for one address).
    #[must_use]
    pub const fn prefix(&self) -> u8 {
        self.prefix
    }

    const fn width(&self) -> u8 {
        if self.addr.is_ipv4() { 32 } else { 128 }
    }

    fn network(&self) -> u128 {
        mask(bits(self.addr), self.width(), self.prefix)
    }
}

impl std::fmt::Display for Cidr {
    /// `addr/prefix`, IPv6 compressed: `10.0.0.0/8`, `fd00::/8`, `::1/128`.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", self.addr, self.prefix)
    }
}

fn bits(ip: IpAddr) -> u128 {
    match ip {
        IpAddr::V4(a) => u128::from(u32::from(a)),
        IpAddr::V6(a) => u128::from(a),
    }
}

/// `value` (an address of `width` bits) with all but its top `prefix` bits
/// cleared.
fn mask(value: u128, width: u8, prefix: u8) -> u128 {
    let host = u32::from(width - prefix);
    if host >= 128 {
        return 0;
    }
    (value >> host) << host
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    #[test]
    fn ranges_match_their_addresses() {
        let lan = Cidr::parse("192.168.1.0/24").unwrap();
        assert!(lan.contains(ip("192.168.1.7")));
        assert!(!lan.contains(ip("192.168.2.7")));
        assert!(!lan.contains(ip("fd00::1")), "another family");
        assert!(
            lan.contains(ip("::ffff:192.168.1.9")),
            "IPv4-mapped counts as IPv4"
        );
        let one = Cidr::parse("127.0.0.1").unwrap();
        assert!(one.contains(ip("127.0.0.1")));
        assert!(!one.contains(ip("127.0.0.2")));
        let all = Cidr::parse("0.0.0.0/0").unwrap();
        assert!(all.contains(ip("8.8.8.8")));
        let v6 = Cidr::parse("fd00::/8").unwrap();
        assert!(v6.contains(ip("fd12::1")));
        assert!(!v6.contains(ip("fe80::1")));
        assert!(!v6.contains(ip("10.0.0.1")));
        assert!(Cidr::parse("::1").unwrap().contains(ip("::1")));
        assert!(Cidr::parse("::/0").unwrap().contains(ip("2001:db8::1")));
    }

    #[test]
    fn ranges_show_as_written_with_their_prefix() {
        for (text, shown, prefix) in [
            ("10.0.0.0/8", "10.0.0.0/8", 8),
            ("127.0.0.1", "127.0.0.1/32", 32),
            ("FD00::/8", "fd00::/8", 8),
            ("::1", "::1/128", 128),
        ] {
            let c = Cidr::parse(text).unwrap();
            assert_eq!(c.to_string(), shown);
            assert_eq!(c.prefix(), prefix);
        }
    }

    #[test]
    fn bad_ranges_say_why() {
        for (text, why) in [
            ("hotspot.lan", "IP address"),
            ("10.0.0.0/33", "0 to 32"),
            ("fd00::/129", "0 to 128"),
            ("10.0.0.0/+8", "0 to 32"),
            ("10.0.0.0/", "0 to 32"),
            ("10.0.0.1/8", "host bits"),
            ("fd00::1/64", "host bits"),
        ] {
            let err = Cidr::parse(text).unwrap_err();
            assert!(err.contains(why), "{text}: {err}");
        }
    }
}

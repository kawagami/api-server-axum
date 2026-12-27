use axum::http::HeaderMap;
use std::net::{IpAddr, Ipv6Addr};

/// 取請求來源 IP —— 全站唯一的判斷。
///
/// **只有確定流量都經 Cloudflare（`TRUST_CF_HEADER=true`）才信任 `CF-Connecting-IP`**，
/// 否則那個 header 可偽造：偽造值會進到 rate limit 的 key（等於繞過限流）、每日不重複
/// 到訪統計、後台連線列表與 `user_joined` 廣播。生產靠 nginx 在 server 層無條件覆寫成
/// `$remote_addr` 擋著，但不能只有一層 —— 直連 origin 或本地開發時就沒有那層。
///
/// 全站只准這一份：寫兩份的風險是**漂移**，只改一邊會出現「限流認得出真 IP、log 認不出」
/// 這種最難查的不一致。
pub fn client_ip(trust_cf_header: bool, headers: &HeaderMap, socket_ip: Option<IpAddr>) -> String {
    let socket_ip = socket_ip.map(|ip| ip.to_string());
    if trust_cf_header {
        headers
            .get("CF-Connecting-IP")
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
            .or(socket_ip)
            .unwrap_or_else(|| "unknown".to_string())
    } else {
        socket_ip.unwrap_or_else(|| "unknown".to_string())
    }
}

/// 「每個 IP 幾次／幾條」的計數單位，只給限流用；log、連線列表、到訪統計要完整位址，用 `client_ip`。
///
/// IPv6 取前 64 bit：一般用戶至少拿到一整個 /64，用完整位址計的話換個來源位址就重新起算。
pub fn limit_key(ip: &str) -> String {
    match ip.parse::<IpAddr>().map(|ip| ip.to_canonical()) {
        Ok(IpAddr::V6(v6)) => {
            let prefix = Ipv6Addr::from_bits(v6.to_bits() & (u128::MAX << 64));
            format!("{prefix}/64")
        }
        Ok(v4) => v4.to_string(),
        Err(_) => ip.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers_with_cf(ip: &str) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("CF-Connecting-IP", ip.parse().unwrap());
        h
    }

    #[test]
    fn limit_key_groups_ipv6_by_64_and_keeps_ipv4() {
        let a = limit_key("2001:db8:1:2:aaaa::1");
        assert_eq!(a, "2001:db8:1:2::/64");
        assert_eq!(a, limit_key("2001:db8:1:2:bbbb:cccc:dddd:eeee"));
        assert_ne!(a, limit_key("2001:db8:1:3::1"));
        assert_eq!(limit_key("1.2.3.4"), "1.2.3.4");
        assert_eq!(limit_key("::ffff:1.2.3.4"), "1.2.3.4");
        assert_eq!(limit_key("unknown"), "unknown");
    }

    fn socket() -> Option<IpAddr> {
        Some("10.0.0.1".parse().unwrap())
    }

    /// 不信任 CF header 時，偽造的 header 必須完全無效 —— 這是防繞過限流的那道
    #[test]
    fn forged_cf_header_is_ignored_when_untrusted() {
        assert_eq!(
            client_ip(false, &headers_with_cf("1.2.3.4"), socket()),
            "10.0.0.1"
        );
    }

    #[test]
    fn cf_header_wins_when_trusted() {
        assert_eq!(
            client_ip(true, &headers_with_cf("1.2.3.4"), socket()),
            "1.2.3.4"
        );
    }

    /// 信任 CF 但這個請求沒帶 header（直連 origin）→ 退回 socket，不是 unknown
    #[test]
    fn falls_back_to_socket_then_unknown() {
        assert_eq!(client_ip(true, &HeaderMap::new(), socket()), "10.0.0.1");
        assert_eq!(client_ip(true, &HeaderMap::new(), None), "unknown");
        assert_eq!(client_ip(false, &HeaderMap::new(), None), "unknown");
    }
}

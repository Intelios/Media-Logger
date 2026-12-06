//! Hardened public-only `web_fetch` tool adapted from WackCode `wack-web`.
//!
//! Security invariants:
//! - Custom `PublicOnly` DNS resolver validates every resolved IP at connect
//!   time so DNS rebinding cannot reach loopback, RFC1918, link-local, or
//!   Media Logger's own localhost MCP server.
//! - Manual redirect loop validates every hop (`MAX_REDIRECTS = 5`).
//! - No cookies, no env proxy, 30s timeout, 5 MiB post-decompression cap.
//! - HTML is cleaned and converted via Readability (`dom_smoothie`) + `htmd`
//!   into compact Markdown capped for the model's context window.

use std::{
    collections::VecDeque,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use dom_query::Document;
use dom_smoothie::Readability;
use reqwest::{
    StatusCode,
    dns::{Addrs, Name, Resolve, Resolving},
    header,
};
use url::{Host, Url};

const FETCH_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_BODY_BYTES: usize = 5 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const MAX_OUTPUT_CHARS: usize = 16_000;
const CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const CACHE_ENTRIES: usize = 8;
const USER_AGENT: &str = concat!(
    "MediaLogger-web_fetch/",
    env!("CARGO_PKG_VERSION"),
    " (personal media library)"
);
const ACCEPT: &str =
    "text/html,application/xhtml+xml,text/markdown,text/plain;q=0.9,application/json;q=0.9,*/*;q=0.5";

const NOISE_TAGS: &str =
    "script, style, noscript, template, iframe, object, embed, svg, canvas, form, button, select, dialog";
const FALLBACK_NOISE: &str = "nav, header, footer, aside";
const MIN_ARTICLE_CHARS: usize = 200;

#[derive(Clone)]
pub struct Policy {
    allowed: Arc<dyn Fn(IpAddr) -> bool + Send + Sync>,
}

impl Policy {
    pub fn public() -> Self {
        Self {
            allowed: Arc::new(|address| !is_blocked_address(address)),
        }
    }

    pub fn allows(&self, address: IpAddr) -> bool {
        (self.allowed)(address)
    }
}

pub fn private_message(host: &str) -> String {
    format!("{host} is a local or private network address. web_fetch only reads public web pages.")
}

pub fn check_url(raw: &str, policy: &Policy) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|_| format!("Not a valid URL: {}", raw.trim()))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(format!(
            "Only http and https URLs can be fetched, not {}.",
            url.scheme()
        ));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URLs with embedded credentials are not fetched.".into());
    }
    match url.host() {
        None => return Err(format!("Not a valid URL: {}", raw.trim())),
        Some(Host::Domain(name)) if is_blocked_hostname(name) => {
            return Err(private_message(name));
        }
        Some(Host::Ipv4(address)) if !policy.allows(address.into()) => {
            return Err(private_message(&address.to_string()));
        }
        Some(Host::Ipv6(address)) if !policy.allows(address.into()) => {
            return Err(private_message(&address.to_string()));
        }
        Some(_) => {}
    }
    Ok(url)
}

struct PublicOnly(Policy);

impl Resolve for PublicOnly {
    fn resolve(&self, name: Name) -> Resolving {
        let policy = self.0.clone();
        Box::pin(async move {
            let found = resolve_checked(name.as_str(), &policy).await?;
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

#[derive(Debug)]
struct Refused(String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Refused {}

async fn resolve_checked(name: &str, policy: &Policy) -> Result<Vec<SocketAddr>, Refused> {
    if is_blocked_hostname(name) {
        return Err(Refused(private_message(name)));
    }
    let found: Vec<SocketAddr> = tokio::net::lookup_host((name, 0))
        .await
        .map_err(|_| Refused(format!("Could not find {name}.")))?
        .collect();
    if found.is_empty() || found.iter().any(|address| !policy.allows(address.ip())) {
        return Err(Refused(private_message(name)));
    }
    Ok(found)
}

pub fn is_blocked_hostname(hostname: &str) -> bool {
    let name = hostname.trim_end_matches('.').to_ascii_lowercase();
    name == "localhost"
        || name.ends_with(".localhost")
        || name.ends_with(".local")
        || name.ends_with(".internal")
        || name.ends_with(".home.arpa")
}

pub fn is_blocked_address(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(v4) => is_blocked_v4(v4),
        IpAddr::V6(v6) => is_blocked_v6(v6),
    }
}

const BLOCKED_V4: [([u8; 4], u32); 15] = [
    ([0, 0, 0, 0], 8),
    ([10, 0, 0, 0], 8),
    ([100, 64, 0, 0], 10),
    ([127, 0, 0, 0], 8),
    ([169, 254, 0, 0], 16),
    ([172, 16, 0, 0], 12),
    ([192, 0, 0, 0], 24),
    ([192, 0, 2, 0], 24),
    ([192, 88, 99, 0], 24),
    ([192, 168, 0, 0], 16),
    ([198, 18, 0, 0], 15),
    ([198, 51, 100, 0], 24),
    ([203, 0, 113, 0], 24),
    ([224, 0, 0, 0], 4),
    ([240, 0, 0, 0], 4),
];

fn is_blocked_v4(address: Ipv4Addr) -> bool {
    let value = u32::from(address);
    BLOCKED_V4.iter().any(|(base, bits)| {
        let mask = u32::MAX << (32 - bits);
        value & mask == u32::from_be_bytes(*base)
    })
}

fn embedded_v4(high: u16, low: u16) -> Ipv4Addr {
    Ipv4Addr::from((u32::from(high) << 16) | u32::from(low))
}

fn is_blocked_v6(address: Ipv6Addr) -> bool {
    let [w0, w1, w2, w3, w4, w5, w6, w7] = address.segments();
    let zero_prefix = w0 == 0 && w1 == 0 && w2 == 0 && w3 == 0 && w4 == 0;
    if zero_prefix && w5 == 0xffff {
        return is_blocked_v4(embedded_v4(w6, w7));
    }
    if zero_prefix && w5 == 0 {
        return true;
    }
    if w0 == 0x64 && w1 == 0xff9b && w2 == 0 && w3 == 0 && w4 == 0 && w5 == 0 {
        return is_blocked_v4(embedded_v4(w6, w7));
    }
    if w0 == 0x2002 {
        return is_blocked_v4(embedded_v4(w1, w2));
    }
    if w0 & 0xe000 != 0x2000 {
        return true;
    }
    if w0 == 0x2001 && (w1 == 0 || w1 == 0xdb8) {
        return true;
    }
    w0 == 0x3fff && w1 < 0x1000
}

#[derive(Debug, Clone)]
pub struct CachedPage {
    pub final_url: String,
    pub title: Option<String>,
    pub content_type: String,
    pub text: String,
    pub body_truncated: bool,
}

pub struct WebFetcher {
    client: reqwest::Client,
    policy: Policy,
    cache: Mutex<VecDeque<(String, Instant, Arc<CachedPage>)>>,
}

impl WebFetcher {
    pub fn new() -> Result<Self, String> {
        let policy = Policy::public();
        let client = reqwest::Client::builder()
            .dns_resolver(Arc::new(PublicOnly(policy.clone())))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|error| format!("Could not set up web_fetch HTTP client: {error}"))?;
        Ok(Self {
            client,
            policy,
            cache: Mutex::new(VecDeque::new()),
        })
    }

    pub async fn fetch_markdown(&self, raw_url: &str, offset: usize) -> Result<String, String> {
        let trimmed = raw_url.trim();
        if trimmed.is_empty() {
            return Err("url must be a non-empty string.".to_string());
        }
        let page = self.load_cached(trimmed).await?;
        Ok(format_slice(&page, offset))
    }

    async fn load_cached(&self, url: &str) -> Result<Arc<CachedPage>, String> {
        {
            let mut cache = self
                .cache
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            cache.retain(|(_, at, _)| at.elapsed() < CACHE_TTL);
            if let Some((_, _, page)) = cache.iter().find(|(key, _, _)| key == url) {
                return Ok(Arc::clone(page));
            }
        }
        let fetched = self.fetch_once(url).await?;
        let page = Arc::new(fetched);
        let mut cache = self
            .cache
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        cache.push_back((url.to_string(), Instant::now(), Arc::clone(&page)));
        while cache.len() > CACHE_ENTRIES {
            cache.pop_front();
        }
        Ok(page)
    }

    async fn fetch_once(&self, raw: &str) -> Result<CachedPage, String> {
        match tokio::time::timeout(FETCH_TIMEOUT, self.follow(raw)).await {
            Ok(result) => result,
            Err(_) => Err(format!(
                "Timed out after {}s fetching {}.",
                FETCH_TIMEOUT.as_secs(),
                raw.trim()
            )),
        }
    }

    async fn follow(&self, raw: &str) -> Result<CachedPage, String> {
        let mut url = check_url(raw, &self.policy)?;
        for hop in 0.. {
            let mut response = self
                .client
                .get(url.clone())
                .header(header::ACCEPT, ACCEPT)
                .send()
                .await
                .map_err(|error| describe_error(&error, &url))?;
            let status = response.status();
            if is_redirect(status)
                && let Some(location) = response
                    .headers()
                    .get(header::LOCATION)
                    .and_then(|v| v.to_str().ok())
            {
                if hop >= MAX_REDIRECTS {
                    return Err(format!("Stopped after {MAX_REDIRECTS} redirects."));
                }
                let next = url
                    .join(location)
                    .map_err(|_| format!("{url} redirected to an invalid URL."))?;
                url = check_url(next.as_str(), &self.policy)?;
                continue;
            }
            if !status.is_success() {
                let reason = status
                    .canonical_reason()
                    .map(|r| format!(" {r}"))
                    .unwrap_or_default();
                return Err(format!("{url} returned HTTP {}{reason}.", status.as_u16()));
            }
            let content_type = response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_string();
            let mut body = Vec::new();
            let mut truncated = false;
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|error| describe_error(&error, &url))?
            {
                if body.len() + chunk.len() > MAX_BODY_BYTES {
                    body.extend_from_slice(&chunk[..MAX_BODY_BYTES - body.len()]);
                    truncated = true;
                    break;
                }
                body.extend_from_slice(&chunk);
            }
            let (title, text) = convert_body(&body, &content_type, &url)?;
            return Ok(CachedPage {
                final_url: url.to_string(),
                title,
                content_type,
                text,
                body_truncated: truncated,
            });
        }
        unreachable!("redirect loop returns")
    }
}

fn is_redirect(status: StatusCode) -> bool {
    matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308)
}

fn describe_error(error: &reqwest::Error, url: &Url) -> String {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(error);
    while let Some(cause) = source {
        if let Some(refused) = cause.downcast_ref::<Refused>() {
            return refused.0.clone();
        }
        source = cause.source();
    }
    let reason = if error.is_timeout() {
        "it took too long to answer."
    } else if error.is_connect() {
        "the connection failed."
    } else if error.is_decode() || error.is_body() {
        "the page could not be read to the end."
    } else {
        "the request failed."
    };
    format!("Could not fetch {url}: {reason}")
}

fn format_slice(page: &CachedPage, offset: usize) -> String {
    let mut header = vec![format!("URL: {}", page.final_url)];
    if let Some(title) = &page.title {
        header.push(format!("Title: {title}"));
    }
    let mime = page
        .content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim();
    if !mime.is_empty() {
        header.push(format!("Content-Type: {mime}"));
    }
    let header = header.join("\n");

    let total = page.text.chars().count();
    if offset > 0 && offset >= total {
        return format!(
            "{header}\n\n[offset {offset} is past the end of this page ({total} characters).]"
        );
    }
    let slice: String = page
        .text
        .chars()
        .skip(offset)
        .take(MAX_OUTPUT_CHARS)
        .collect();
    let end = offset + slice.chars().count();
    let mut out = format!("{header}\n\n{slice}");
    if end < total {
        out.push_str(&format!(
            "\n\n[Showing characters {offset}-{end} of {total}. Pass offset={end} to continue.]"
        ));
    }
    if page.body_truncated && end >= total {
        out.push_str("\n\n[The page exceeded 5 MB; only its beginning was read.]");
    }
    if page.text.is_empty() {
        out.push_str("[The page has no readable text.]");
    }
    out
}

pub fn convert_body(
    body: &[u8],
    content_type: &str,
    url: &Url,
) -> Result<(Option<String>, String), String> {
    let mime = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let charset = charset_of(content_type);
    if mime == "text/html"
        || mime == "application/xhtml+xml"
        || (mime.is_empty() && sniff_html(body))
    {
        let html = decode(body, charset.or_else(|| meta_charset(body)).as_deref());
        return Ok(html_to_markdown(&html, url));
    }
    if is_text_mime(&mime)
        || (mime.is_empty() && !body.iter().take(8_192).any(|byte| *byte == 0))
    {
        return Ok((None, decode(body, charset.as_deref()).trim().to_string()));
    }
    let kind = if mime.is_empty() {
        "binary content"
    } else {
        mime.as_str()
    };
    Err(format!(
        "{url} is {kind}, which web_fetch can't read. It only reads web pages and text."
    ))
}

fn is_text_mime(mime: &str) -> bool {
    mime.starts_with("text/")
        || mime.ends_with("+json")
        || mime.ends_with("+xml")
        || matches!(
            mime,
            "application/json" | "application/xml" | "application/yaml" | "application/toml"
        )
}

fn sniff_html(body: &[u8]) -> bool {
    let head: String = body.iter().take(512).map(|b| *b as char).collect();
    let lower = head.trim_start().to_ascii_lowercase();
    lower.starts_with("<!doctype html") || lower.starts_with("<html")
}

fn charset_of(content_type: &str) -> Option<String> {
    let lower = content_type.to_ascii_lowercase();
    let start = lower.find("charset")? + "charset".len();
    let rest = lower[start..]
        .trim_start()
        .strip_prefix('=')?
        .trim_start()
        .trim_start_matches('"');
    let name: String = rest
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    (!name.is_empty()).then_some(name)
}

fn meta_charset(body: &[u8]) -> Option<String> {
    let head: String = body.iter().take(4_096).map(|b| *b as char).collect();
    let lower = head.to_ascii_lowercase();
    let mut from = 0;
    while let Some(found) = lower[from..].find("<meta") {
        let start = from + found;
        let end = lower[start..]
            .find('>')
            .map_or(lower.len(), |end| start + end);
        if let Some(charset) = charset_of(
            &lower[start..end]
                .replace(['\'', '"'], " ")
                .replace("charset =", "charset="),
        ) {
            return Some(charset);
        }
        from = end;
    }
    None
}

fn decode(body: &[u8], charset: Option<&str>) -> String {
    let encoding = charset
        .and_then(|label| encoding_rs::Encoding::for_label(label.as_bytes()))
        .unwrap_or(encoding_rs::UTF_8);
    encoding.decode(body).0.into_owned()
}

fn html_to_markdown(html: &str, url: &Url) -> (Option<String>, String) {
    let document = Document::from(html);
    clean_dom(&document, url);
    let page_title = Some(document.select("title").text().trim().to_string())
        .filter(|t| !t.is_empty());
    let cleaned = document.html().to_string();

    let article = Readability::new(cleaned.as_str(), Some(url.as_str()), None)
        .ok()
        .and_then(|mut reader| reader.parse().ok());
    if let Some(article) = article
        && article.text_content.trim().chars().count() >= MIN_ARTICLE_CHARS
    {
        let title = Some(article.title.trim().to_string())
            .filter(|t| !t.is_empty())
            .or(page_title);
        return (title, to_markdown(&article.content));
    }

    let fresh = Document::from(cleaned.as_str());
    fresh.select(FALLBACK_NOISE).remove();
    let body = fresh.select("body");
    let inner = if body.exists() {
        body.inner_html().to_string()
    } else {
        fresh.html().to_string()
    };
    (page_title, to_markdown(&inner))
}

fn clean_dom(document: &Document, base: &Url) {
    document.select(NOISE_TAGS).remove();
    for (selector, attr) in [("a[href]", "href"), ("img[src]", "src")] {
        for element in document.select(selector).iter() {
            let value = element
                .attr(attr)
                .map(|v| v.to_string())
                .unwrap_or_default();
            if value
                .trim_start()
                .to_ascii_lowercase()
                .starts_with("javascript:")
            {
                element.remove_attr(attr);
                continue;
            }
            if let Ok(absolute) = base.join(value.trim()) {
                element.set_attr(attr, absolute.as_str());
            }
        }
    }
    for image in document.select("img").iter() {
        let src = image
            .attr("src")
            .map(|v| v.to_string())
            .unwrap_or_default();
        let alt = image
            .attr("alt")
            .map(|v| v.trim().to_string())
            .unwrap_or_default();
        if src.is_empty() || alt.is_empty() || src.starts_with("data:") {
            image.remove();
        }
    }
}

fn to_markdown(html: &str) -> String {
    let converter = htmd::HtmlToMarkdown::builder()
        .options(htmd::options::Options {
            heading_style: htmd::options::HeadingStyle::Atx,
            code_block_style: htmd::options::CodeBlockStyle::Fenced,
            bullet_list_marker: htmd::options::BulletListMarker::Dash,
            ..Default::default()
        })
        .build();
    tidy(&converter.convert(html).unwrap_or_default())
}

fn tidy(markdown: &str) -> String {
    let mut out = String::with_capacity(markdown.len());
    let mut blank_run = 0;
    for line in markdown.lines() {
        let line = line.trim_end();
        if line.is_empty() {
            blank_run += 1;
            if blank_run <= 1 && !out.is_empty() {
                out.push('\n');
            }
        } else {
            blank_run = 0;
            out.push_str(line);
            out.push('\n');
        }
    }
    out.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blocked(text: &str) -> bool {
        let bare = text.trim_start_matches('[').trim_end_matches(']');
        let bare = bare.split('%').next().unwrap_or(bare);
        bare.parse::<IpAddr>()
            .map(is_blocked_address)
            .unwrap_or(true)
    }

    #[test]
    fn blocks_non_public_addresses_and_local_hosts() {
        for addr in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "fe80::1",
            "fc00::1",
            "::ffff:127.0.0.1",
            "64:ff9b::a00:1",
            "2002:c0a8:101::1",
        ] {
            assert!(blocked(addr), "{addr} should be blocked");
        }
        for addr in ["1.1.1.1", "8.8.8.8", "93.184.215.14", "2606:4700::1111"] {
            assert!(!blocked(addr), "{addr} should be allowed");
        }
        let policy = Policy::public();
        assert!(check_url("http://127.0.0.1:41234/mcp", &policy).is_err());
        assert!(check_url("http://localhost:11434/v1", &policy).is_err());
        assert!(check_url("file:///etc/passwd", &policy).is_err());
        assert!(check_url("https://en.wikipedia.org/wiki/Cure_(film)", &policy).is_ok());
    }

    #[test]
    fn converts_html_to_clean_markdown_and_rejects_binary() {
        let url = Url::parse("https://example.com/review").unwrap();
        let html = b"<html><head><title>Cure Review</title></head><body><script>evil()</script><h1>Cure (1997)</h1><p>Atmospheric thriller.</p></body></html>";
        let (title, md) = convert_body(html, "text/html; charset=utf-8", &url).unwrap();
        assert_eq!(title.as_deref(), Some("Cure Review"));
        assert!(md.contains("Cure (1997)"));
        assert!(!md.contains("evil()"));

        assert!(convert_body(&[0, 1, 2, 3], "image/png", &url).is_err());
    }
}

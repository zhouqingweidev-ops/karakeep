# Route selected crawler traffic through a VPN

If your VPN exposes a private SOCKS5 endpoint, you can use a sing-box sidecar to select the exit for each crawler connection. This lets the same rules cover the initial URL, redirects, browser requests, and video manifests and chunks.

The example routes X and its short links and media hosts through SOCKS5. Xiaohongshu, Bilibili, WeChat and unlisted domains use the Docker host's regular internet connection. Keep both paths available on the host.

## Configure the sidecar

1. In the directory containing your Docker Compose file, save a copy of `docker/docker-compose.crawler-vpn.yml` and copy `docker/crawler-egress.example.json` to `crawler-egress.local.json`.
2. Set `server` and `server_port` on the `vpn` outbound to the SOCKS5 endpoint reachable from the sidecar container. Keep the local configuration readable by the container user `65534`. Use the same private Compose network for `web`, `chrome` and `crawler-egress`.
3. Review any existing `CRAWLER_NO_PROXY` entries because a matching entry can prevent the crawler from using the sidecar. Enable `CRAWLER_VIDEO_DOWNLOAD=true` in the app's environment for automatic video preservation, or enable `CRAWLER_VIDEO_DOWNLOAD_ON_DEMAND=true` for the **Preserve Video** action.
4. Validate and apply the override from the Compose project directory.

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.crawler-vpn.yml run --rm --no-deps crawler-egress check -c /etc/sing-box/config.json
   docker compose -f docker-compose.yml -f docker-compose.crawler-vpn.yml up -d
   ```

If work runs on a separate worker or sandbox, give that service network access to the sidecar. Use both crawler proxy variables in the worker configuration. Crawler proxy settings also apply to feed requests and webhook deliveries, so check that the destination policy allows the public endpoints your deployment uses.

Add each additional site's domain and its required short-link, API and media domains to the **first** `domain_suffix` list. Entries cover the domain and its subdomains. The second list excludes domestic platform domains from VPN routing, including when an added VPN rule covers a parent domain. After changing rules, restart `crawler-egress` and clip a fresh link to verify the new route.

Keep the sidecar and SOCKS5 endpoint on private networks. For the direct route, the sidecar uses the container's local resolver. For the VPN route, the example resolves through Cloudflare DNS over HTTPS via the SOCKS5 endpoint. You can configure a different trusted resolver by editing the `vpn-dns` server and its TLS name. The sidecar checks both sets of DNS results and dials the validated IP, rejecting private and link-local targets before opening the connection. Keep the VPN domain list limited to trusted public domains. [Security considerations](./01-security-considerations.md)

## Verify clipping and routes

1. Clip an authorized public X post containing video, then clip authorized examples for the domestic platforms you use. Wait for the video job to complete.
2. Open the saved bookmark's **Video** view and verify playback from Karakeep's asset URL. The same bookmark should still show its saved metadata.
3. Compare the target domains and outbound tags in the sidecar's connection log. Expect `outbound/socks[vpn]` for X and its media domains and `outbound/direct[direct]` for the domestic sites and their media domains. Follow logs during a fresh clip so that a prior success in the cache cannot satisfy the check.

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.crawler-vpn.yml logs --since 5m crawler-egress
   ```

If the SOCKS5 connection is unavailable, matching VPN requests fail and the direct path continues while the sidecar is running. To roll back, remove the sidecar and recreate the affected services using the original Compose configuration.

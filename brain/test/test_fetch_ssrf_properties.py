"""P-FETCH-01, P-FETCH-02 (2026-12-01): the Brain's web fetcher never reaches a non-public address, directly or
through a redirect. Hypothesis, generated inputs (IP literals: no DNS)."""
import asyncio
import ipaddress

from hypothesis import given, settings, strategies as st

from noesis_brain.aau.config import AAUConfig
from noesis_brain.aau.fetcher import MAX_REDIRECTS, AAUFetcher, is_public_address

PRIVATE = [ipaddress.ip_network(n) for n in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.168.0.0/16", "224.0.0.0/4", "240.0.0.0/4", "::/128", "::1/128", "fc00::/7", "fe80::/10", "ff00::/8")]

v4 = st.integers(min_value=0, max_value=2**32 - 1).map(ipaddress.IPv4Address)
v6 = st.integers(min_value=0, max_value=2**128 - 1).map(ipaddress.IPv6Address)
in_private = st.sampled_from(PRIVATE).flatmap(
    lambda n: st.integers(min_value=0, max_value=n.num_addresses - 1).map(lambda i: n[i]))


def lit(a) -> str:
    return f"[{a}]" if isinstance(a, ipaddress.IPv6Address) else str(a)


@settings(max_examples=10_000)
@given(st.one_of(v4, v6, in_private))
def test_p_fetch_01_only_public_addresses(addr) -> None:
    pub = is_public_address(addr)
    base = addr.ipv4_mapped if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped else addr
    if any(base in n for n in PRIVATE if n.version == base.version):
        assert not pub
    if pub:
        assert base.is_global and not base.is_multicast and not base.is_private
    # an IPv4-mapped IPv6 address is judged as the IPv4 it carries
    if isinstance(addr, ipaddress.IPv4Address):
        assert is_public_address(ipaddress.IPv6Address(f"::ffff:{addr}")) == pub


class _Resp:
    def __init__(self, status: int, location: str | None = None) -> None:
        self.status_code = status
        self.headers = {"location": location} if location else {}


class _Client:
    """Answers each GET from a scripted chain of redirects; records every URL requested."""

    def __init__(self, hops: list[str]) -> None:
        self.hops, self.asked = hops, []

    async def get(self, url, headers=None):
        self.asked.append(url)
        i = len(self.asked)
        return _Resp(302, self.hops[i - 1]) if i <= len(self.hops) else _Resp(200)


@settings(max_examples=10_000)
@given(st.lists(st.one_of(v4, in_private).map(lambda a: f"http://{lit(a)}/p"), max_size=8),
       st.sampled_from(["http", "https", "ftp", "file"]))
def test_p_fetch_02_no_redirect_reaches_a_private_address(hops: list[str], scheme: str) -> None:
    f = AAUFetcher(AAUConfig())
    if hops and scheme != "http":
        hops = hops[:-1] + [hops[-1].replace("http://", f"{scheme}://", 1)]
    client = _Client(hops)
    resp = asyncio.run(f._get_following(client, "http://93.184.216.34/start", {}))
    # every URL actually requested is an allowed (public, http(s)) target
    for u in client.asked:
        assert f.allowed_target(u)
    ok = all(f.allowed_target(h) for h in hops) and len(hops) <= MAX_REDIRECTS
    assert (resp is not None) == ok
    if ok:
        assert client.asked == ["http://93.184.216.34/start", *hops]

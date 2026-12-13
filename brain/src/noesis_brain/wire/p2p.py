"""
brain/src/noesis_brain/wire/p2p.py

Phase 42 P2P-01..05 / Wave-E3 — Brain-to-Brain WebRTC signaling client.

BrainP2PClient wraps the Grid P2P HTTP endpoints and the aiortc
RTCPeerConnection for SDP offer/answer exchange and data channel management.

Encryption: SDP blobs are encrypted with peer's X25519 public key (derived
from Ed25519 JWK via PyNaCl VerifyKey.to_curve25519_public_key()) using
nacl.public.SealedBox before posting to Grid (D-42-05).

Grid is a pure opaque relay — it sees from_did_hash / to_did_hash but
cannot read SDP content.

D-PQC-09 (2026-12-06): when the Grid's key directory (GET /api/v1/brain/keys/<did>) holds the
peer's ML-KEM-768 key, the SDP is sealed hybrid — ephemeral X25519 and ML-KEM-768 together
(crypto/hybrid.py, magic `NPv2`) — never with the classical SealedBox. A Brain whose own KEM key
is bound opens only hybrid blobs; the Grid relay refuses a classical blob to such a peer too
(P-KEMPQ-04). A peer with no KEM key gets the SealedBox as before.

Wave-E3 hardening (P-BRAINP2P-01..03):
  - Bounded ICE gathering (`ice_gather_timeout_s = 5.0` default) and guaranteed `pc.close()` on any
    offer/answer setup failure so stalled STUN/TURN or malformed SDP never freezes the tick loop or
    leaks UDP descriptors.
  - Bounded active connection pool (`max_active_connections = 32` default) with automatic eviction
    of terminal (`failed`/`closed`) or oldest connections, `connectionstatechange` cleanup, and
    per-signal fault isolation across inbox batches.
  - Peer-DID + `have-local-offer` signaling-state binding on incoming SDP answers so third-party
    answer injection cannot hijack or reset an active connection.

Errors logged at WARNING; NEVER raised to caller (GridWireClient convention).
"""
from __future__ import annotations

import asyncio
import base64
import logging
from typing import Any, Optional

import httpx
from nacl.public import SealedBox
from nacl.signing import SigningKey, VerifyKey

from noesis_brain.crypto import hybrid, suite

from .client import _encode_path_segment
from .token_manager import TokenManager

__all__ = [
    "ANNOUNCE_INTERVAL_SECONDS",
    "DEFAULT_ICE_GATHER_TIMEOUT_SECONDS",
    "DEFAULT_MAX_ACTIVE_CONNECTIONS",
    "BrainP2PClient",
    "encrypt_sdp_for_peer",
    "decrypt_sdp_from_peer",
]

log = logging.getLogger(__name__)


def _error_of(resp: httpx.Response) -> object:
    try:
        body = resp.json()
    except ValueError:
        return None
    return body.get("error") if isinstance(body, dict) else None


# Announce cadence constant (separate from 60s presence heartbeat — D-42-02 / Pitfall 6)
ANNOUNCE_INTERVAL_SECONDS: int = 300
DEFAULT_ICE_GATHER_TIMEOUT_SECONDS: float = 5.0
DEFAULT_MAX_ACTIVE_CONNECTIONS: int = 32
_TERMINAL_CONNECTION_STATES = ("failed", "closed")


def encrypt_sdp_for_peer(
    sdp_string: str,
    peer_public_key_jwk: dict[str, Any],
    peer_kem_jwk: Optional[dict[str, Any]] = None,
) -> bytes:
    """Encrypt SDP string to the peer.

    peer_public_key_jwk: the peer's Ed25519 Brain-key JWK (kty, crv, x).
    peer_kem_jwk: the peer's ML-KEM-768 JWK from the Grid's key directory, or None.
    Returns: the hybrid blob (D-PQC-09) when peer_kem_jwk is given, else SealedBox ciphertext.
    """
    try:
        raw_ed25519_bytes = suite.ed25519_public_bytes(peer_public_key_jwk)
    except ValueError:
        raise ValueError(f"Unsupported JWK type/curve: {peer_public_key_jwk!r}") from None
    verify_key = VerifyKey(raw_ed25519_bytes)
    x25519_public = verify_key.to_curve25519_public_key()
    if peer_kem_jwk is not None:
        ek = suite.kem_public_bytes_from_jwk(peer_kem_jwk)
        return hybrid.p2p_seal(bytes(x25519_public), ek, sdp_string.encode("utf-8"))
    return SealedBox(x25519_public).encrypt(sdp_string.encode("utf-8"))


def decrypt_sdp_from_peer(
    encrypted_blob: bytes,
    my_signing_key: SigningKey,
    kem_key: suite.KemKey | None = None,
) -> str:
    """Decrypt an SDP blob with our Ed25519 signing key (as X25519) and, once bound, our KEM key.

    kem_key: our ML-KEM-768 key when the Grid holds it bound — then ONLY a hybrid blob opens
             (a classical SealedBox is refused, P-KEMPQ-04); None keeps the SealedBox.
    Returns: original SDP string.
    """
    x25519_private = my_signing_key.to_curve25519_private_key()
    if kem_key is not None:
        return hybrid.p2p_open(bytes(x25519_private), kem_key, encrypted_blob).decode("utf-8")
    plaintext = SealedBox(x25519_private).decrypt(encrypted_blob)
    return plaintext.decode("utf-8")


class BrainP2PClient:
    """WebRTC signaling client for Brain-to-Brain communication.

    Follows GridWireClient conventions:
    - Shares the same httpx.AsyncClient (passed in, not created internally)
    - Uses TokenManager for bearer auth
    - Logs at WARNING on errors; NEVER raises to caller
    - Separate asyncio.Task for 300s announce heartbeat (distinct from 60s presence)
    """

    ANNOUNCE_INTERVAL_SECONDS: int = ANNOUNCE_INTERVAL_SECONDS

    def __init__(
        self,
        *,
        grid_url: str,
        token_manager: TokenManager,
        civic_did: str,
        signing_key: SigningKey,
        client: httpx.AsyncClient,
        kem_key: suite.KemKey | None = None,
        ice_gather_timeout_s: float = DEFAULT_ICE_GATHER_TIMEOUT_SECONDS,
        max_active_connections: int = DEFAULT_MAX_ACTIVE_CONNECTIONS,
    ) -> None:
        self._base_url = grid_url.rstrip("/")
        self._token_manager = token_manager
        self._civic_did = civic_did
        self._signing_key = signing_key
        self._client = client
        # D-PQC-09: our ML-KEM-768 key when the Grid holds it bound (then only hybrid blobs open)
        self._kem_key = kem_key
        self._ice_gather_timeout_s = ice_gather_timeout_s
        self._max_active_connections = max(1, max_active_connections)
        # Lazy per-peer public-key cache (peer_did → JWK dict)
        self._peer_pubkey_cache: dict[str, dict[str, Any]] = {}
        # D-PQC-09: per-peer ML-KEM-768 JWK from the key directory (None: the peer has none)
        self._peer_kem_cache: dict[str, Optional[dict[str, Any]]] = {}
        # Active connections: connection_id → RTCPeerConnection
        # (deferred import — aiortc adds ~80MB; only import when first used)
        self._active_connections: dict[str, Any] = {}
        # Parallel peer binding: connection_id → expected peer Civic-DID
        self._connection_peers: dict[str, str] = {}

    async def _wait_for_ice_gathering(self, pc: Any) -> None:
        """Bound aiortc non-trickle ICE gathering by `_ice_gather_timeout_s`."""
        async def _poll() -> None:
            while pc.iceGatheringState != "complete":
                await asyncio.sleep(0.05)

        await asyncio.wait_for(_poll(), timeout=self._ice_gather_timeout_s)

    async def _safe_close_pc(self, pc: Any) -> None:
        """Close an RTCPeerConnection best-effort without raising."""
        try:
            await pc.close()
        except Exception as exc:
            log.warning("[Brain] pc.close() error: %s", exc)

    async def _drop_connection(
        self, connection_id: str, expected_pc: Any | None = None
    ) -> None:
        """Pop and close `connection_id` (only if it still maps to `expected_pc` when given)."""
        current = self._active_connections.get(connection_id)
        if current is None:
            self._connection_peers.pop(connection_id, None)
            return
        if expected_pc is not None and current is not expected_pc:
            return
        self._active_connections.pop(connection_id, None)
        self._connection_peers.pop(connection_id, None)
        await self._safe_close_pc(current)

    async def _register_connection(
        self, connection_id: str, peer_did: str, pc: Any
    ) -> None:
        """Register `(connection_id, peer_did, pc)`, evicting terminal/oldest entries to enforce
        `_max_active_connections` and wiring automatic `connectionstatechange` cleanup."""
        existing = self._active_connections.get(connection_id)
        if existing is not None and existing is not pc:
            await self._drop_connection(connection_id, expected_pc=existing)

        # First evict any connections already in a terminal state.
        for cid, active_pc in list(self._active_connections.items()):
            if getattr(active_pc, "connectionState", None) in _TERMINAL_CONNECTION_STATES:
                await self._drop_connection(cid, expected_pc=active_pc)

        # Next evict oldest connections until strictly below cap.
        while (
            connection_id not in self._active_connections
            and len(self._active_connections) >= self._max_active_connections
        ):
            oldest_cid = next(iter(self._active_connections))
            await self._drop_connection(oldest_cid)

        self._active_connections[connection_id] = pc
        self._connection_peers[connection_id] = peer_did

        on_fn = getattr(pc, "on", None)
        if callable(on_fn):
            async def _on_connection_state_change() -> None:
                if getattr(pc, "connectionState", None) in _TERMINAL_CONNECTION_STATES:
                    await self._drop_connection(connection_id, expected_pc=pc)

            on_fn("connectionstatechange", _on_connection_state_change)

    async def announce(self, tick: int) -> None:
        """POST /api/v1/p2p/announce — 5-min heartbeat (separate cadence from presence 60s)."""
        try:
            token = self._token_manager.get_valid_token()
            resp = await self._client.post(
                f"{self._base_url}/api/v1/p2p/announce",
                json={},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/json",
                },
            )
            if not (200 <= resp.status_code < 300):
                log.warning("[Brain] p2p announce non-2xx: status=%s", resp.status_code)
        except Exception as exc:
            log.warning("[Brain] p2p announce error: %s", exc)

    async def get_peer_status(self, peer_did: str) -> dict[str, Any]:
        """GET /api/v1/p2p/peers/<did> — public, no auth required."""
        try:
            encoded_did = _encode_path_segment(peer_did, "peer_did")
            resp = await self._client.get(f"{self._base_url}/api/v1/p2p/peers/{encoded_did}")
            if resp.status_code == 404:
                return {"status": "offline"}
            if 200 <= resp.status_code < 300:
                data = resp.json()
                return data if isinstance(data, dict) else {"status": "offline"}
            log.warning(
                "[Brain] get_peer_status non-2xx: status=%s did=%s", resp.status_code, peer_did
            )
            return {"status": "offline"}
        except Exception as exc:
            log.warning("[Brain] get_peer_status error: %s did=%s", exc, peer_did)
            return {"status": "offline"}

    async def get_peer_public_key(self, peer_did: str) -> Optional[dict[str, Any]]:
        """GET /api/v1/registry/civic-did/<did> — extract existencePublicKeyJwk from VC.

        Returns None when:
        - Grid returns non-2xx
        - VC credentialSubject has no existencePublicKeyJwk (Phase 37 rows)
        - Network error

        Result is cached lazily per peer_did to avoid redundant registry calls.
        """
        try:
            encoded_did = _encode_path_segment(peer_did, "peer_did")
        except ValueError as exc:
            log.warning("[Brain] get_peer_public_key invalid peer_did: %s", exc)
            return None
        if peer_did in self._peer_pubkey_cache:
            return self._peer_pubkey_cache[peer_did]
        try:
            resp = await self._client.get(
                f"{self._base_url}/api/v1/registry/civic-did/{encoded_did}"
            )
            if not (200 <= resp.status_code < 300):
                log.warning(
                    "[Brain] get_peer_public_key non-2xx: status=%s did=%s",
                    resp.status_code,
                    peer_did,
                )
                return None
            vc = resp.json()
            subject = vc.get("credentialSubject", {})
            jwk = subject.get("existencePublicKeyJwk")
            if not isinstance(jwk, dict) or not jwk:
                log.info(
                    "[Brain] peer %s has no existencePublicKeyJwk "
                    "(pre-Phase-42 registration — P2P unavailable for this DID)",
                    peer_did,
                )
                return None
            self._peer_pubkey_cache[peer_did] = jwk
            return jwk
        except Exception as exc:
            log.warning("[Brain] get_peer_public_key error: %s did=%s", exc, peer_did)
            return None

    async def get_peer_kem_key(self, peer_did: str) -> tuple[bool, Optional[dict[str, Any]]]:
        """GET /api/v1/brain/keys/<did> — the peer's ML-KEM-768 JWK from the Grid's key directory.

        Returns (known, jwk): (True, jwk) when the directory answers (jwk None: the peer has no KEM
        key and takes the classical SealedBox); (True, None) on 404 too — a Grid before D-PQC-09
        or a peer without a Brain token; (False, None) when the directory cannot be read
        (network, 5xx, a malformed key) — the caller then sends nothing rather than guess.
        """
        try:
            encoded_did = _encode_path_segment(peer_did, "peer_did")
        except ValueError as exc:
            log.warning("[Brain] key directory invalid peer_did: %s", exc)
            return False, None
        if peer_did in self._peer_kem_cache:
            return True, self._peer_kem_cache[peer_did]
        try:
            token = self._token_manager.get_valid_token()
            resp = await self._client.get(
                f"{self._base_url}/api/v1/brain/keys/{encoded_did}",
                headers={"Authorization": f"Bearer {token}"},
            )
            if resp.status_code == 404:
                self._peer_kem_cache[peer_did] = None
                return True, None
            if not (200 <= resp.status_code < 300):
                log.warning(
                    "[Brain] key directory non-2xx: status=%s did=%s", resp.status_code, peer_did
                )
                return False, None
            jwk = resp.json().get("kem_public_key_jwk")
            if jwk is not None:
                suite.kem_public_bytes_from_jwk(jwk)  # a malformed key is an error, never ignored
            self._peer_kem_cache[peer_did] = jwk
            return True, jwk
        except Exception as exc:
            log.warning("[Brain] key directory error: %s did=%s", exc, peer_did)
            return False, None

    async def _post_signal(self, peer_did: str, ciphertext: bytes) -> Optional[httpx.Response]:
        """POST the sealed SDP; on 400 hybrid_required drop the stale KEM cache entry."""
        encoded_did = _encode_path_segment(peer_did, "peer_did")
        encoded = base64.b64encode(ciphertext).decode("ascii")
        token = self._token_manager.get_valid_token()
        resp = await self._client.post(
            f"{self._base_url}/api/v1/p2p/signal/{encoded_did}",
            json={"encrypted_blob": encoded},
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
        )
        if resp.status_code == 400 and _error_of(resp) == "hybrid_required":
            # The peer bound a KEM key after we cached "none" — ask the directory again next time.
            self._peer_kem_cache.pop(peer_did, None)
            log.warning("[Brain] %s now takes only hybrid SDP; refreshing its keys", peer_did)
        return resp

    async def initiate_connection(
        self, peer_did: str, tick: int
    ) -> Optional[tuple[str, object]]:
        """Full offer flow. Returns (connection_id, RTCPeerConnection) or None on failure.

        Steps:
          1. Fetch peer public key (None → fallback to Grid messaging)
          2. Fetch TURN credentials
          3. Generate SDP offer with ALL ICE candidates gathered within `_ice_gather_timeout_s`
          4. Encrypt SDP with peer's X25519/KEM pubkey (D-42-05 / D-PQC-09 opaque relay)
          5. POST /api/v1/p2p/signal/<peer_did> with base64(ciphertext)
          6. Register bounded connection + peer binding and return (connection_id, pc)
        """
        peer_jwk = await self.get_peer_public_key(peer_did)
        if peer_jwk is None:
            log.info(
                "[Brain] No public key for %s — falling back to Grid messaging", peer_did
            )
            return None

        kem_known, peer_kem = await self.get_peer_kem_key(peer_did)
        if not kem_known:
            log.warning(
                "[Brain] Key directory unreadable for %s; not sending an SDP offer", peer_did
            )
            return None

        turn = await self.get_turn_credentials()
        if not turn:
            log.warning("[Brain] No TURN credentials available; aborting P2P initiation")
            return None

        try:
            from aiortc import RTCConfiguration, RTCIceServer, RTCPeerConnection
        except ImportError as exc:
            log.warning("[Brain] aiortc not installed: %s", exc)
            return None

        pc: Any | None = None
        registered_cid: str | None = None
        try:
            uris = turn.get("uris", [])
            ice_servers = []
            for uri in uris:
                if uri.startswith("turn:"):
                    ice_servers.append(
                        RTCIceServer(
                            urls=uri,
                            username=turn.get("username", ""),
                            credential=turn.get("password", ""),
                        )
                    )
                elif uri.startswith("stun:"):
                    ice_servers.append(RTCIceServer(urls=uri))
            if not ice_servers:
                # Fallback: construct from known coturn pattern
                ice_servers = [RTCIceServer(urls="stun:stun.l.google.com:19302")]

            config = RTCConfiguration(iceServers=ice_servers)
            pc = RTCPeerConnection(configuration=config)
            # Create data channel BEFORE createOffer (aiortc requires this for SDP m=application)
            pc.createDataChannel("brain-link")

            offer = await pc.createOffer()
            await pc.setLocalDescription(offer)
            await self._wait_for_ice_gathering(pc)

            sdp_string = pc.localDescription.sdp
            ciphertext = encrypt_sdp_for_peer(sdp_string, peer_jwk, peer_kem)
            resp = await self._post_signal(peer_did, ciphertext)
            if resp is None or not (200 <= resp.status_code < 300):
                log.warning(
                    "[Brain] initiate_connection signal POST non-2xx: status=%s",
                    resp.status_code if resp is not None else "none",
                )
                await self._safe_close_pc(pc)
                return None
            payload = resp.json()
            connection_id = payload.get("connection_id") if isinstance(payload, dict) else None
            if not isinstance(connection_id, str) or not connection_id:
                log.warning("[Brain] initiate_connection missing connection_id in response")
                await self._safe_close_pc(pc)
                return None
            await self._register_connection(connection_id, peer_did, pc)
            registered_cid = connection_id
            return (connection_id, pc)
        except Exception as exc:
            log.warning("[Brain] initiate_connection error: %s", exc)
            if registered_cid is not None:
                await self._drop_connection(registered_cid, expected_pc=pc)
            elif pc is not None:
                await self._safe_close_pc(pc)
            return None

    async def handle_signal_received(self, frame: dict[str, Any]) -> None:
        """Called when WSS frame type='p2p.signal_received' arrives.

        Fetches encrypted blobs from inbox, decrypts, and processes each signal with per-signal
        fault isolation so one malformed entry or SDP never aborts remaining valid signals.

        D-42-06: This frame is a private WSS push — NOT an audit chain event.
        """
        try:
            token = self._token_manager.get_valid_token()
            resp = await self._client.get(
                f"{self._base_url}/api/v1/p2p/signal/inbox",
                headers={"Authorization": f"Bearer {token}"},
            )
            if not (200 <= resp.status_code < 300):
                log.warning("[Brain] inbox GET non-2xx: status=%s", resp.status_code)
                return
            body = resp.json()
            signals = body.get("signals", []) if isinstance(body, dict) else []
            if not isinstance(signals, list):
                log.warning("[Brain] inbox payload malformed: signals is not a list")
                return
            for sig in signals:
                if not isinstance(sig, dict):
                    log.warning("[Brain] rejecting non-dict signal entry in inbox")
                    continue
                connection_id = sig.get("connectionId")
                from_did = sig.get("fromDid")
                blob_b64 = sig.get("encryptedBlob")
                if (
                    not isinstance(connection_id, str)
                    or not connection_id
                    or not isinstance(from_did, str)
                    or not from_did
                    or not isinstance(blob_b64, str)
                    or not blob_b64
                ):
                    log.warning("[Brain] rejecting signal with missing/non-string fields")
                    continue
                try:
                    _encode_path_segment(from_did, "from_did")
                except ValueError as exc:
                    log.warning(
                        "[Brain] rejecting signal %s with invalid fromDid: %s",
                        connection_id,
                        exc,
                    )
                    continue
                try:
                    blob = base64.b64decode(blob_b64)
                    sdp_string = decrypt_sdp_from_peer(blob, self._signing_key, self._kem_key)
                except Exception as exc:
                    log.warning(
                        "[Brain] failed to decrypt signal %s: %s", connection_id, exc
                    )
                    continue
                try:
                    await self._process_remote_sdp(connection_id, from_did, sdp_string)
                except Exception as exc:
                    log.warning(
                        "[Brain] failed to process remote SDP for %s: %s",
                        connection_id,
                        exc,
                    )
                    continue
        except Exception as exc:
            log.warning("[Brain] handle_signal_received error: %s", exc)

    async def _process_remote_sdp(
        self, connection_id: str, from_did: str, sdp_string: str
    ) -> None:
        """Apply remote SDP — branch on offer vs answer.

        If connection_id is unknown → incoming offer (create pc, set remote, build answer,
        gather ICE within `_ice_gather_timeout_s`, post back, and register only on success;
        close pc on any failure).
        If connection_id already in _active_connections → incoming answer (verify `from_did`
        matches `_connection_peers[connection_id]` and `signalingState == 'have-local-offer'`
        before applying).
        """
        try:
            from aiortc import RTCPeerConnection, RTCSessionDescription
        except ImportError:
            return

        if connection_id not in self._active_connections:
            pc = RTCPeerConnection()
            registered = False
            try:
                await pc.setRemoteDescription(
                    RTCSessionDescription(sdp=sdp_string, type="offer")
                )
                answer = await pc.createAnswer()
                await pc.setLocalDescription(answer)
                await self._wait_for_ice_gathering(pc)
                answer_sdp = pc.localDescription.sdp

                peer_jwk = await self.get_peer_public_key(from_did)
                if peer_jwk is None:
                    log.warning(
                        "[Brain] Cannot encrypt answer — no pubkey for %s", from_did
                    )
                    await self._safe_close_pc(pc)
                    return
                kem_known, peer_kem = await self.get_peer_kem_key(from_did)
                if not kem_known:
                    log.warning(
                        "[Brain] Cannot encrypt answer — key directory unreadable for %s",
                        from_did,
                    )
                    await self._safe_close_pc(pc)
                    return
                ciphertext = encrypt_sdp_for_peer(answer_sdp, peer_jwk, peer_kem)
                resp = await self._post_signal(from_did, ciphertext)
                if resp is None or not (200 <= resp.status_code < 300):
                    log.warning(
                        "[Brain] answer POST non-2xx for %s: status=%s",
                        connection_id,
                        resp.status_code if resp is not None else "none",
                    )
                    await self._safe_close_pc(pc)
                    return
                await self._register_connection(connection_id, from_did, pc)
                registered = True
            except Exception as exc:
                log.warning(
                    "[Brain] incoming offer failed for %s from %s: %s",
                    connection_id,
                    from_did,
                    exc,
                )
                if registered:
                    await self._drop_connection(connection_id, expected_pc=pc)
                else:
                    await self._safe_close_pc(pc)
                return
        else:
            expected_peer = self._connection_peers.get(connection_id)
            if expected_peer is None or from_did != expected_peer:
                log.warning(
                    "[Brain] rejecting SDP answer on %s from unexpected peer %s (expected %s)",
                    connection_id,
                    from_did,
                    expected_peer,
                )
                return
            pc = self._active_connections[connection_id]
            signaling_state = getattr(pc, "signalingState", None)
            if signaling_state is not None and signaling_state != "have-local-offer":
                log.warning(
                    "[Brain] rejecting SDP answer on %s in invalid signalingState=%s",
                    connection_id,
                    signaling_state,
                )
                return
            try:
                await pc.setRemoteDescription(
                    RTCSessionDescription(sdp=sdp_string, type="answer")
                )
            except Exception as exc:
                log.warning(
                    "[Brain] failed to apply SDP answer on %s from %s: %s",
                    connection_id,
                    from_did,
                    exc,
                )
                await self._drop_connection(connection_id, expected_pc=pc)

    async def get_turn_credentials(self) -> Optional[dict[str, Any]]:
        """GET /api/v1/p2p/turn-credentials — Civic-DID auth, returns TURN credential dict.

        Response shape: {username, password, ttl, realm, uris: [turn:..., stun:...]}
        D-42-03: TURN is FREE in v3.0. No Bios deduction.
        """
        try:
            token = self._token_manager.get_valid_token()
            resp = await self._client.get(
                f"{self._base_url}/api/v1/p2p/turn-credentials",
                headers={"Authorization": f"Bearer {token}"},
            )
            if not (200 <= resp.status_code < 300):
                log.warning(
                    "[Brain] turn-credentials non-2xx: status=%s", resp.status_code
                )
                return None
            data = resp.json()
            return data if isinstance(data, dict) else None
        except Exception as exc:
            log.warning("[Brain] turn-credentials error: %s", exc)
            return None

    async def close(self) -> None:
        """Close all active RTCPeerConnections (best-effort)."""
        items = list(self._active_connections.items())
        self._active_connections.clear()
        self._connection_peers.clear()
        for connection_id, pc in items:
            try:
                await pc.close()
            except Exception as exc:
                log.warning("[Brain] close(%s) error: %s", connection_id, exc)

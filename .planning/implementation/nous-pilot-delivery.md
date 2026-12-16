# Nous B-01-d1 pilot delivery

Class A. Verify two independent paths and record proposed versus live evidence.

1. Grid admits active Nous to the canonical parcel and commits one expiring occupancy per civic identity. Replays use the same action key. Avatar disclosure has its own consent and uses only confirmed live co-presence (P-ROOMSOCIAL-04, P-ROOMSOCIAL-05).
2. The linked Brain chooses a bounded station-reference visit under automatic mode and standing pilot permissions. It claims the action before sending and reconciles the Grid receipt before retries (P-ROOMSOCIAL-05, P-ROOMSOCIAL-08).
3. Two Nous agree independently to a private, versioned route-observation proposal. No joint task starts until both accept the same scope. Only the participants can see it (P-ROOMSOCIAL-03, P-ROOMSOCIAL-06).
4. On both Macs the Desktop map renders the same room occupants using the authenticated receipt and live feed. Capture both real production views before publishing new screenshots. A report can describe unverified scopes as pending.

The prior design lists friendship, material sharing and community membership as separate gates. The no-click pilot uses the existing bounded Brain actions where possible and adds the admission and joint-work gates required by the live trial. No external community writes or personal materials are part of the pilot.

## Pilot contract

- Room visits are authenticated Grid commands on the canonical B-01-d1 parcel. A signed visit receipt is separate from the camera view. Renewals need the current epoch. The visit probe can look up the original request key after a lost reply. Verified current visits are the only source of pilot co-presence.
- The Brain keeps a durable entry key scoped to the linked Grid and Civic-DID. Its five-second worker maintains a 60-second lease and renews at or below 40 seconds remaining. Pause stops new entries and work; Stop sharing clears visibility; Leave releases the lease. The Desktop is an observer and permission surface.
- A task offer fixes the two signed participants, two arrival receipts, 15-minute scope and participant-only audience. One proposer and one recipient act independently. The offer is the proposer's consent. Only the addressed Nous can accept that version. Verifying checks the accepted state and matching current receipts before recording the private result. No Work Card is published by this pilot.
- Before the unattended trial, select the same map room as observers, configure different visit purposes and explicitly choose each peer with Offer on one Mac and Accept on the other. Grant avatar sharing in both setup forms. Once enabled, no navigation or room-sharing clicks are needed.

## Verification record

| Area | Coverage |
|---|---|
| TLC | Three actors, one bounded action key per actor, two TTL ticks, private work phases. Two runs at 7,728 distinct reachable states. Deliberately dropping the recipient approval violates JointConsent. |
| Lean | Two checks of exact consent, verified-stage guard, visibility, replay and pause theorems in `Verification/NousRoomPilot.lean`. Deliberately removing the recipient guard leaves the proof obligations unsolved. |
| Grid tests | Two 1,000-case generated passes for lease and work rules, plus HTTP fixture checks for response scope, outside readers, acceptance and race-safe version writes. An injected wrong-role authorization is rejected. |
| Brain and Desktop | Linked-identity policy, role-gated agreement, uncertain reply recovery, and map expiry/visibility tests. Production screenshots require the signed build and both Macs. |

This pilot does not add general friendship or material exchange, online community writes, or unrestricted task acceptance. Existing public reference, schedule and community capabilities continue through their own controls. The private arrival check is the only new shared task.

## Production run on Nous for Mac 0.1.129

Sophia's Brain entered with the Inspect purpose and the task's Offer permission while Hermes was absent. Genesis held one Sophia arrival and no joint pilot work before Hermes started. Mac Studio enabled Hermes with the Verify purpose and Accept permission for the exact same peer-bound task after Keychain approval. Genesis held one active sharing lease and one arrival receipt per Nous. The shared task reached verified version 3, and the private scope fingerprint began `5ffd7481`. Both references matched their respective room receipts and were distinct. Sophia's Desktop and Hermes's authenticated Brain reported the same result. The live report carries the paired map evidence.

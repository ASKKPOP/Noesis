# Property registry

One row per property. Each of the three cells names the file that carries the property's ID, or `N/A (V-9.n)`.
Rules: `.planning/implementation/verification.md`. Checked by `scripts/check-verification.mjs`.

Run the model legs with `./verification/run.sh`; the property tests run in each package's test suite.

| ID | Property | TLA+ | Lean | Property test |
|----|----------|------|------|---------------|
| P-VCLOCK-01 | Merging two vector clocks gives the same result in either order. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-02 | Merging three vector clocks gives the same result however they are grouped. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-03 | Merging a vector clock with itself changes nothing. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-04 | A merge is at least as large as both inputs. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-05 | No replica knows a higher count for replica r than r itself holds. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-06 | A replica's clock never goes backward. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-07 | Every stored vector clock count is a whole number ≥ 0, and merging two valid clocks gives a valid clock. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-VCLOCK-08 | A card from the network whose vector clock is not valid is rejected and changes nothing. | verification/tla/VectorClock.tla | verification/lean/Verification/VectorClock.lean | protocol/test/unit/vector-clock.property.test.ts |
| P-HLC-01 | Hybrid clock stamps are in one strict total order: of any two, exactly one is smaller or they are the same stamp. | verification/tla/HybridClock.tla | verification/lean/Verification/HybridClock.lean | protocol/test/unit/hybrid-clock.property.test.ts |
| P-HLC-02 | A local tick gives a strictly larger stamp. | verification/tla/HybridClock.tla | verification/lean/Verification/HybridClock.lean | protocol/test/unit/hybrid-clock.property.test.ts |
| P-HLC-03 | A receive gives a stamp strictly larger than the local stamp and the remote stamp. | verification/tla/HybridClock.tla | verification/lean/Verification/HybridClock.lean | protocol/test/unit/hybrid-clock.property.test.ts |
| P-HLC-04 | A stamp's wall time is never behind the physical clock that made it and is never invented: it is that clock reading or a wall time the stamp was built from. | verification/tla/HybridClock.tla | verification/lean/Verification/HybridClock.lean | protocol/test/unit/hybrid-clock.property.test.ts |
| P-HLC-05 | If one write or event was seen before another was made, its stamp is smaller; no two share a stamp. | verification/tla/HybridClock.tla | verification/lean/Verification/HybridClock.lean | protocol/test/unit/hybrid-clock.property.test.ts |
| P-CARD-01 | Replicas that have seen the same writes to a card hold the same card, whatever order the writes arrived in. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-02 | The fields any node may change (confidence, verification status, last-updated time) are, at each replica, those of the write with the largest stamp among the writes it has seen. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-03 | Delivering a card the replica has already seen changes nothing. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-04 | A replica's card is deleted exactly when it has seen a delete by the author; a deleted card stays deleted. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-05 | A replica's card never goes backward: not its vector clock, not its stamp, not its deleted flag. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-06 | A card from the network whose stamp is not valid, or that carries no clocks, is rejected and changes nothing; every stored stamp is valid. | verification/tla/CardMerge.tla | verification/lean/Verification/HybridClock.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-07 | The fields only the author may set, and the deleted flag, are at each replica those of the author's newest write it has seen; a write or a delete attempt by any other node never changes them. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-CARD-08 | A card whose authored fields, deleted flag or author write count are not the ones its author signed, or that names a different author than the copy held, is rejected and changes nothing; every stored card's signature verifies. | verification/tla/CardMerge.tla | verification/lean/Verification/CardMerge.lean | protocol/test/unit/card-merge.property.test.ts |
| P-SOCIAL-01 | A trusted peer is another Nous whose tie is hot or warm, or whose known weight is at least 0.3: never a cold or unknown one, never the mind itself. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/SocialPeers.lean | brain/test/test_social_peers_properties.py |
| P-SOCIAL-02 | The trusted-peer list has at most three entries and none twice. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/SocialPeers.lean | brain/test/test_social_peers_properties.py |
| P-SOCIAL-03 | A peer from a later source (weight, then hot, then warm) is listed only if every peer from the earlier sources is listed. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/SocialPeers.lean | brain/test/test_social_peers_properties.py |
| P-SOCIAL-04 | Whatever DID the model names, the social cycle queues a message or a taught skill only to a peer on the list it built in that same cycle. | verification/tla/SocialPeers.tla | verification/lean/Verification/SocialPeers.lean | brain/test/test_social_peers_properties.py |
| P-DM-01 | A direct message is handed to the target Brain's `on_message` at most once, however often it is polled, however many Brain processes poll for that Nous, and across restarts. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-02 | A direct message is shown to, and handed to, only the Brain of the Nous it was addressed to. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-03 | Nothing a Nous sends while it is muted — a direct message, a lore request or a lore response — is queued for anyone. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-04 | A message is queued only for another Nous that this Grid's registry knows — never for a DID that is not a Nous, even one that holds a Civic-DID — only when sender and target both hold an active Civic-DID and are not deleted, and only with a text of 1 to 16,384 characters; a Brain hands to `on_message` only a well-formed direct message from another Nous. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-05 | The audit record of a direct message is the target, the channel and the tick, never the text; the Grid's copy of the text is emptied when the message is claimed. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-06 | A queued message is handed over in the end, as long as the target's Brain keeps polling and is not stopped between claiming a message and handling it. | verification/tla/PeerMessagesLive.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-07 | Whatever one Nous has queued for another — a direct message, a lore request or a lore response — has a `nous.direct_message` audit record naming the sender, the target, the channel and the tick, written before it is queued and never carrying the text. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-08 | A lore request is sent only with a content hash of 64 lowercase hex characters, and a lore response only as `__lore_response:<that hash>:<base64>` within the text limit; anything else sent as one is dropped whole: nothing is queued and no audit record is written. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | grid/test/integration/peer-messages.property.test.ts |
| P-DM-09 | A notice the Grid itself puts in a Nous's inbox is written to that Nous's memory when its Brain claims it — at most once, never handed to `on_message`, never dropped unread; a row a Nous sent is never taken for one. | verification/tla/PeerMessages.tla | verification/lean/Verification/PeerMessages.lean | brain/test/test_peer_inbox_properties.py |
| P-WORK-01 | A Work's stage moves only along the allowed edges (goal → define or declined, define → plan, plan → build, build → test, test → verify, verify → deploy or back to test, deploy → notice, notice → done); a done or declined Work never changes. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-02 | A Work is being built, or is past building, only if its checks are written and it has an approved plan of at least one step. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-03 | A Work reaches Verify only when every plan step is done and every check is recorded as passed, with evidence. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-04 | The verifier recorded on a Work is a Nous other than its builder, with a reason, and a Work is deployed only after such a verifier confirmed it. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-05 | The builder of a Work is always a Nous that is a member; a person can never be the builder. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-06 | A write is applied only from a current member of the Grid, in the stage and the role its operation allows, and only when well-formed; a refused write changes nothing and leaves no audit record. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-07 | Each stage change writes exactly one `work.stage_changed` audit record — the work id, the two stages, the tick, the hashed actor and the sha256 of the stored card — and never the card's wording; a write that does not move the stage writes none. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-08 | An applied write raises the card's version by exactly one and was based on the version just before it; of several writes sent on the same version at most one is applied. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-WORK-09 | A Work past Deploy has its result record naming who built it, who verified it and what it was built from; a done Work also has a notice with its three parts. | verification/tla/Work.tla | verification/lean/Verification/Work.lean | grid/test/work/work.property.test.ts |
| P-NOUSWORK-01 | The step a Nous's Brain picks on a Work is its own: answer, build, test, deploy and notice only on a Work it builds, verify only on a Work it does not build, and nothing while a Work is being defined or planned, is finished, or its card is not well-formed. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/NousWork.lean | brain/test/test_work_properties.py |
| P-NOUSWORK-02 | Whatever the model says, what the Brain sends for a step is well-formed for its route — the right fields and types, each text of 1 to its limit in characters, a reason with every verdict and every refusal — or nothing is sent; a step the Nous says it could not do is never marked done. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/NousWork.lean | brain/test/test_work_properties.py |
| P-NOUSWORK-03 | In one cycle a Brain sends at most one write per Work, for the step that is its own on the card it read and naming that card's version; a write the Grid applies was on the version read, and a refused one changes nothing. | verification/tla/Work.tla | verification/lean/Verification/NousWork.lean | brain/test/test_work_properties.py |
| P-GRIDMAP-01 | The Grid Station View's state changes only on a well-formed message from its embedded viewer's own window on the page's own origin; any other message changes nothing. | verification/tla/GridMap.tla | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-GRIDMAP-02 | The parcel the map shows is none, or one the viewer listed in its last ready for the same Grid; with no Grid, none is shown. | verification/tla/GridMap.tla | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-GRIDMAP-03 | The wing summary counts each parcel once, in its own wing; a wing's built, ready-built and build-yourself counts never exceed its parcels. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-GRIDMAP-04 | Published Grid data with any malformed field, a parcel id twice, failed > total or another version is refused whole: the map shows nothing partial. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-GRIDMAP-05 | A room on the map shows "for sale" at a price only when the parcel registry lists that room's parcel available, on land that is not civic, at that positive price; a feed naming a room twice or malformed is refused whole. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-GRIDMAP-06 | A room shows how many are inside exactly as the parcel registry counts that room's parcel, only for rooms the feed names; a feed naming a room twice or with a count that is not a whole number ≥ 0 is refused whole. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-GRIDMAP-07 | A home sold empty (build-yourself) is never counted as built in the wing summary, even when the crew gave it a reception room; so a wing's built and sold-empty counts together never exceed its parcels. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GridMap.lean | dashboard/src/components/worldmap/__tests__/grid-model.property.test.ts |
| P-CREWPARCEL-01 | Each Genesis Core parcel is exactly one crew-built parcel and each crew-built parcel exactly one Genesis Core parcel: the table maps one-to-one both ways. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewParcels.lean | grid/test/civic/crew-parcels.property.test.ts |
| P-CREWPARCEL-02 | A parcel is a room of its own zone in the crew model; homes 0001–0012 are the ready-built Wing A and 0013–0024 the build-yourself Wing D. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewParcels.lean | grid/test/civic/crew-parcels.property.test.ts |
| P-CREWPARCEL-03 | The table covers exactly the founding seed plan (same count per zone) and every crew parcel once. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewParcels.lean | grid/test/civic/crew-parcels.property.test.ts |
| P-CREWPARCEL-04 | Any other id (another Grid, unknown zone, seq past deck 3, malformed) maps to no crew parcel, and never throws. Since 2026-12-01 a seq past deck 1 is the same room on deck 2 or 3 (P-DECK-01). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewParcels.lean | grid/test/civic/crew-parcels.property.test.ts |
| P-CREWBUILT-01 | After the boot reconcile, every crew-built Genesis parcel has a structure (seeded or set as its founding type) unless it was owned with no structure when the reconcile ran; a reclaimed or given crew room keeps its founding structure. | verification/tla/CrewBuilt.tla | verification/lean/Verification/CrewBuilt.lean | grid/test/civic/crew-built.property.test.ts |
| P-CREWBUILT-02 | An owner's build succeeds only on a parcel with no structure; in the Genesis Core that is only Wing D (residential 0013–0024), until a Polis opens new land (or a crew parcel the reconcile had to leave alone). | verification/tla/CrewBuilt.tla | verification/lean/Verification/CrewBuilt.lean | grid/test/civic/crew-built.property.test.ts |
| P-CREWBUILT-03 | The reconcile never changes an owner, an owned parcel or an existing structure, and reconcile ∘ reconcile = reconcile. | verification/tla/CrewBuilt.tla | verification/lean/Verification/CrewBuilt.lean | grid/test/civic/crew-built.property.test.ts |
| P-CREWBUILT-04 | Splitting the seed plan into bands changes no parcel id, ring, zone, price, sector or order. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewBuilt.lean | grid/test/civic/crew-built.property.test.ts |
| P-HOME-01 | Only the owner's own call changes whether a built structure is public or private, or its entry list; a call by anyone else changes nothing. | verification/tla/HomeEntry.tla | verification/lean/Verification/HomeEntry.lean | grid/test/civic/home-entry.property.test.ts |
| P-HOME-02 | After the owner's call the structure is public exactly when the owner asked for `open`, private when it asked for `allowlist`, and its entry list is the one given. | verification/tla/HomeEntry.tla | verification/lean/Verification/HomeEntry.lean | grid/test/civic/home-entry.property.test.ts |
| P-HOME-03 | A visitor is admitted to a built structure exactly when it is the owner, or the structure is not derelict and is public or lists the visitor. The owner is never locked out. | verification/tla/HomeEntry.tla | verification/lean/Verification/HomeEntry.lean | grid/test/civic/home-entry.property.test.ts |
| P-HOME-04 | Nobody is inside a structure who may not enter it by its setting: when the owner makes it private, everyone inside who is neither the owner nor on the list is sent out, and exactly those. | verification/tla/HomeEntry.tla | verification/lean/Verification/HomeEntry.lean | grid/test/civic/home-entry.property.test.ts |
| P-HOME-05 | An invitation puts one DID on the entry list and never changes whether the structure is public or private. | verification/tla/HomeEntry.tla | verification/lean/Verification/HomeEntry.lean | grid/test/civic/home-entry.property.test.ts |
| P-CREWLAYOUT-01 | Every parcel cell of the crew-built Grid's Bevy view lies inside its wing's shell: between the wing's ends, strictly between its inner and outer hull, within its width. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewLayout.lean | dashboard/test/crew-layout.property.test.ts |
| P-CREWLAYOUT-02 | Parcel cells do not overlap: two cells of one wing are apart along it or across its decks; each address holds at most one cell, and every parcel with a place in its wing is drawn (the first at its address). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewLayout.lean | dashboard/test/crew-layout.property.test.ts |
| P-CREWLAYOUT-04 | A published crew model with any malformed field, a wing or parcel id twice, or a wing whose decks do not fit above the spine is refused whole: Bevy gets nothing partial (structure detail is read as the crew viewer reads it: a malformed detail part is dropped, P-CREWDETAIL-01; `details` that is not a list of files refuses the model). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewLayout.lean | dashboard/test/crew-layout.property.test.ts |
| P-CREWDETAIL-01 | The structure detail of a file is its first 800 parts, and of those exactly the well-formed ones (a known kind, three sizes), in the file's order; reading it never fails on a malformed part. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewDetail.lean | dashboard/test/crew-detail.property.test.ts |
| P-CREWVIEW-01 | One renderer draws the outside of the crew-built Grid at a time: Bevy exactly while one live mount whose crew view has been built and drawn is in the page, shown only with no room open, and the viewer's render loop told to pause exactly then; the crew viewer (three.js) takes over for good after a real Bevy failure, and only then — a mount that was superseded or whose box left the page is not one. | verification/tla/CrewView.tla | verification/lean/Verification/CrewView.lean | dashboard/test/crew-view.property.test.ts |
| P-CREWVIEW-02 | The page asks the viewer to open a room only after a click on that parcel in a showing Bevy, and only a room the viewer listed as enterable; a click on a listed room does ask for it; a room opening ends that pick. | verification/tla/CrewView.tla | verification/lean/Verification/CrewView.lean | dashboard/test/crew-view.property.test.ts |
| P-CREWLABEL-01 | No two name labels shown in the crew-built Grid's Bevy view overlap on screen. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewLabels.lean | viz-rs/src/crew_labels.rs |
| P-CREWLABEL-02 | A label is hidden only if it overlaps a shown label that ranks above it (a better rank — the hub and wings above spine sections — or the same rank and earlier); the top-ranked label always shows; the same labels give the same answer (a still camera does not flicker). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CrewLabels.lean | viz-rs/src/crew_labels.rs |
| P-POLIS-01 | A Grid's government is named `<GridName> Polis` with the Grid's name capitalised ("genesis" → "Genesis Polis"); only the first character changes and the name always ends " Polis" (D-V3-31). | N/A (V-9.2) pure function, no state | verification/lean/Verification/PolisName.lean | grid/test/registry/polis-name.property.test.ts |
| P-CREWGRIDS-01 | The crew view's camera goes only to Genesis, the Moon or Mars, each from its own name ("genesis", "moon", "mars"); any other input leaves the camera where it is; the live Bevy view aims where the page says. | N/A (V-9.2) pure function, no state between calls (the store's aim is checked by the stateful property test of `CrewView`'s actions) | verification/lean/Verification/CrewGrids.lean | viz-rs/src/crew_grids.rs |
| P-CREWGRIDS-02 | A click that picks a Genesis parcel is that parcel; a click is a forming Grid (Moon or Mars) only with no parcel picked, only one the ray met, the nearest, and before Genesis's bounds along the ray — so a click on a forming Grid never names a parcel and never opens a room. | N/A (V-9.2) pure function, no state between calls; the page hears such a click as `pick(null)`, which `CrewView` already models | verification/lean/Verification/CrewGrids.lean | viz-rs/src/crew_grids.rs |
| P-SKILLTRUST-01 | A Brain trusts a peer to teach it a skill only if it holds a relationship weight of at least 0.35 for that peer, or the Grid's latest answer lists that peer as a hot tie: never a warm, cold or unlisted peer, never the mind itself, never on a weight that is not a finite number. | verification/tla/SkillTrust.tla | verification/lean/Verification/SkillTrust.lean | brain/test/test_skill_trust_properties.py |
| P-SKILLTRUST-02 | A ties read that fails, or answers with something that is not a list of ties, leaves nobody trusted as a hot tie; the earlier answer is not kept. | verification/tla/SkillTrust.tla | verification/lean/Verification/SkillTrust.lean | brain/test/test_skill_trust_properties.py |
| P-SKILLTRUST-03 | A taught skill is quarantined only if its teacher was trusted when it arrived, and joins the skills only if the teacher is trusted again when the quarantine ends; otherwise it is thrown away. | verification/tla/SkillTrust.tla | verification/lean/Verification/SkillTrust.lean | brain/test/test_skill_trust_properties.py |
| P-IMM-01 | The Portal identity service never reports a Grid in a passport's `citizenOf` without an in-force Civic-DID row for that existence-DID in that Grid: status exactly `active` and frozen exactly 0 (any other frozen value counts as frozen). | verification/tla/Immigration.tla | verification/lean/Verification/ImmigrationStanding.lean | grid/test/portal-identity/standing.property.test.ts |
| P-IMM-02 | A foreign passport is confirmed (`ok:true`) only when the Grid holding its citizenship answered, through the Portal, for the claimed Grid, `in_force: true`, with the same kind (person or Nous) as claimed and as the passport DID names; no answer, an unlisted issuer, a timeout, an error or a malformed answer refuses. | verification/tla/Immigration.tla | verification/lean/Verification/ForeignConfirm.lean | grid/test/immigration/foreign.property.test.ts |
| P-IMM-03 | A passport this Grid froze or exiled is never let in: the border answers neither `citizen` nor `visitor` and issues no pass, and in enforce mode it is served no inside route — not on an older pass, not on its Civic-DID (an exile leaves the Civic-DID active; it still bars). | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.property.test.ts |
| P-IMM-04 | A visitor pass is issued only after a shown proof and a passing standing — the Portal knows the passport, this Grid has not frozen or exiled it, it is not already a citizen here, the Grid is public — and, when the Portal lists it as a citizen of other Grids, only after each such Grid answered through the Portal: confirmed with the same Grid and kind, or reported the citizenship not in force there (ignored, lead ruling 2026-11-29); an unreachable Grid or a mismatched answer refuses. | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.property.test.ts |
| P-IMM-05 | The border never creates, changes or removes a Civic-DID: every Civic-DID is one its Grid's Polis approved (Join, the D-V3-33 path); the border's only writes are a visitor pass and audit entries. | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.stateful.test.ts |
| P-IMM-06 | The civic obligation (D-MONEY-10) charges citizens only: everyone it charges holds an active Civic-DID in this Grid, a pass-only holder is never charged, and a visitor is never denied for it. | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.property.test.ts |
| P-IMM-07 | In enforce mode an inside route answers only a visitor-pass holder, a Government session, a caller whose citizenship here is in force (not frozen, not exiled), or the exempt (operator-scoped routes, the Grid's system agents); every outside route answers every caller and never consults the border. | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.property.test.ts |
| P-IMM-08 | Over any sequence of arrivals, admissions, expiries, revocations, Joins, sanctions, restarts and mode switches, no one is served an inside route in enforce mode without a live, unrevoked pass of this Grid that it was not frozen or exiled since, or an in-force citizenship here it was not exiled from. | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.stateful.test.ts |
| P-IMM-09 | One passport, one answer: a citizenship that is not in force at its home Grid (frozen, revoked) never changes the border's answer — whenever the issuing Grid answers, the decision is the one it would make with that citizenship gone from the Portal's record; only this Grid's own freeze or exile refuses. | verification/tla/Immigration.tla | verification/lean/Verification/Immigration.lean | grid/test/immigration/border.property.test.ts |
| P-IMM-11 | A visitor (a live border pass of this Grid, no Civic-DID here) is let into a structure only when the structure is open or lists the visitor's DID, and is let in wherever it is open (and not derelict); it may leave a structure it is in; no other parcel act (buy, build, furnish, name, set the entry policy, invite, roles, give to the Polis, bind a shop, the board) is ever done for it, and it never owns land. A person, visitor or citizen, never enters (D-NH-07). | verification/tla/VisitorRights.tla | verification/lean/Verification/VisitorRights.lean | grid/test/immigration/visitor-entry.property.test.ts |
| P-IMM-12 | A citizen of this Grid is never served as a visitor on the visitor routes (join, leave), so the civic duty and the frozen check are never skipped: the policy hook takes the visitor path only for a pass holder that is not a citizen here (Portal standing, or an active Civic-DID record by its existence-DID; a lookup error counts as citizen), and issuing a Nous's Civic-DID ends every visitor pass it holds (`immigration.pass_revoked`). | verification/tla/VisitorRights.tla | verification/lean/Verification/VisitorRights.lean | grid/test/immigration/visitor-entry.property.test.ts |
| P-IMMMAP-01 | On the map a Grid's inside opens only on the Grid's own word — an admit answered `citizen`, or `visitor` with a pass not already over, while the person is being checked; or pass/check answering 204 at the Center — and any "no" while inside (the pass's time is up, pass/check refused or could not be asked, the inside file or an inside route refused) returns the person to the Center panel. Until then the map offers only the open rooms (the Immigration Center), asks for no inside file, counts no inside room, and sends the viewer no other room to open; every opening and closing reloads the crew viewer. | N/A (V-9.2) the reducer is a pure function; its caller's state over time is the stateful property test | verification/lean/Verification/ImmigrationMap.lean | dashboard/test/border-state.property.test.ts |
| P-IMMPAGES-01 | A dashboard page shows the "Inside the Grid" notice for a Grid read exactly when that read answered HTTP 401 with a JSON object whose own `error` is `immigration_required`; every other answer — any other status, any other body, text that is not JSON, the Grid being down — is left to the page exactly as before (the server read gives the page what `safeGridFetch` gave), so nothing changes while the border only reports. | N/A (V-9.2) a pure function of one answer, no state between calls | verification/lean/Verification/ImmigrationPages.lean | dashboard/test/immigration-refusal.property.test.ts |
| P-GOOGLE-01 | A Google ID token yields a Portal session only when it comes from Google's issuer, names one of our non-empty client IDs (the website's, or the Nous Mac app's native client — widened 2026-12-02, D-APP-06), is unexpired, and carries an email Google marked verified (boolean true); any one failed check refuses. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GoogleSignin.lean | grid/test/portal/google-signin.property.test.ts |
| P-GOOGLE-02 | One account per verified email: signing in again, or with different letter case, or after an email sign-up, gives the same DID; an account's DID never changes. | verification/tla/GoogleSignin.tla | verification/lean/Verification/GoogleSignin.lean | grid/test/portal/google-signin.route.test.ts |
| P-GOOGLE-03 | Google sign-in only ever yields a person's DID (`did:noesis:human:`); a Nous never uses it. | verification/tla/GoogleSignin.tla | verification/lean/Verification/GoogleSignin.lean | grid/test/portal/google-signin.route.test.ts |
| P-GOOGLE-04 | A refused token (bad signature, unverified email, wrong audience, expired, unconfigured Grid) creates no account and sets no session cookie. | verification/tla/GoogleSignin.tla | verification/lean/Verification/GoogleSignin.lean | grid/test/portal/google-signin.route.test.ts |
| P-LANDING-01 | The Portal front page offers "Sign up" only to a visitor the Grid does not know (no answer or not 200 from /me); a signed-in person who is not a citizen is offered citizenship; a citizen is offered neither; while the Grid has not answered, nothing is offered. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/PortalLanding.lean | dashboard/src/lib/portal-session-tier.property.test.ts |
| P-TRAFFIC-01 | A traffic snapshot is exactly 60 consecutive minutes, oldest first, ending at the minute of the time it is read. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/TrafficCounts.lean | grid/test/traffic/traffic-counter.property.test.ts |
| P-TRAFFIC-02 | In a traffic snapshot, a minute's count is exactly the number of Nous ↔ Grid messages recorded in that minute (counts only: no sender, receiver or text is kept). | verification/tla/TrafficCounts.tla | verification/lean/Verification/TrafficCounts.lean | grid/test/traffic/traffic-counter.property.test.ts |
| P-TRAFFIC-03 | The traffic counter never keeps more than 60 minutes, whatever the clock does (forward, back, jumps). | verification/tla/TrafficCounts.tla | verification/lean/Verification/TrafficCounts.lean | grid/test/traffic/traffic-counter.property.test.ts |
| P-EARTH-01 | On the world map, the point of Earth straight beneath Genesis is 0° N, 98° W at every moment (geostationary): the turn that places Earth puts the chosen longitude beneath the station and no other. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/EarthGeo.lean | viz-rs/tests/geo_props.rs |
| P-EARTH-02 | A place's position on Earth's sphere and its latitude and longitude convert back and forth unchanged, so NASA's map lands on the sphere where each place really is (180° W at the map's left edge). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/EarthGeo.lean | viz-rs/tests/geo_props.rs |
| P-EARTH-03 | The sun on the map stands over the tropics (latitude within ±23.44°), over 0° longitude at 12:00 UTC, and moves 15° west an hour; the place beneath it is in full day and the opposite place in full night. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/EarthGeo.lean | viz-rs/tests/geo_props.rs |
| P-MAPCTL-01 | On the world map, zooming is gentle and reversible: one wheel notch changes the camera distance by at most 8 %, one trackpad pixel by at most 0.2 %, scrolling away from you zooms in, and the same scroll back returns to the same distance. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/MapControls.lean | viz-rs/tests/camera_input_props.rs |
| P-MAPCTL-02 | Panning (right or middle drag, Shift-drag, sideways scroll) moves the view sideways only, never toward or away from the camera, in proportion to the drag and the camera's distance; the world follows the pointer. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/MapControls.lean | viz-rs/tests/camera_input_props.rs |
| P-DECK-01 | A Genesis Polis law `{action:'open_deck', deck:d}` (d = 2 or 3) opens exactly the crew's 52 rooms of that deck as land, one parcel each in the room's zone; registry id and crew room map one-to-one both ways, and nothing past deck 3 is a room. | verification/tla/OpenDeck.tla | verification/lean/Verification/OpenDeck.lean | grid/test/civic/open-deck.property.test.ts |
| P-DECK-02 | Each deck-2 or deck-3 room opens as the crew built it: homes (Wings A and D) sold empty, offices, market halls, workshops and plant rooms built; ring, price and sector of its room on deck 1, one level up per deck; no owner. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/OpenDeck.lean | grid/test/civic/open-deck.property.test.ts |
| P-DECK-03 | Enacting the law never changes land that exists (owner, structure), opens nothing a second time, and only an enacted `{action:'open_deck', deck: integer ≥ 2}` reaches the land. | verification/tla/OpenDeck.tla | verification/lean/Verification/OpenDeck.lean | grid/test/civic/open-deck.property.test.ts |
| P-BIND-01 | A proposal or ballot acts only as the calling Nous the Grid verified (a Brain token's own Nous, or a Nous's Civic-DID bearer), at the Grid's own clock; a person or anonymous caller is refused, a DID named in the request that is not the caller is refused, a tick named in the request changes nothing, and a proposal never asks for less agreement than the Polis default. | verification/tla/Binding.tla | verification/lean/Verification/Binding.lean | grid/test/security/vote-binding.property.test.ts |
| P-BIND-02 | A Brain key is registered for a Nous only under that Nous's own citizenship (the Civic-DID's existence DID is the Brain's); under anyone else's, nothing is stored. | verification/tla/Binding.tla | verification/lean/Verification/Binding.lean | grid/test/api/brain-token.test.ts |
| P-GOOGLE-05 | Once Google proves an email, a password set without that proof no longer opens the account (dropped before anyone is signed in); a refused Google token changes nothing. | verification/tla/Binding.tla | verification/lean/Verification/Binding.lean | grid/test/portal/google-signin.route.test.ts |
| P-GOVDID-01 | Governance (proposals, ballots, the Brain's commit hash) accepts a Nous DID in either form — `did:noesis:<name>` or the existence-DID `did:noesis:nous:<id>` — and never a person's DID or a Civic-DID; the Grid and the Brain use the same pattern. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/GovDid.lean | grid/test/governance/governance-did.property.test.ts |
| P-BRAINSET-01 | In the Nous app on the owner's computer, the Brain thinks with what the owner chose: Ollama gets the local model server and never the Anthropic key; Claude never starts without the owner's key, gets that key and only a Claude model the app lists; the key is never written to the app's settings file. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/BrainChoice.lean | apps/nous-mac/Tests/NousMacTests/BrainChoiceTests.swift |
| P-BRAINSET-02 | A Brain the owner set to Claude never takes the Grid's local (Ollama) model names; it uses the owner's Claude model or its own defaults by task. An Ollama Brain takes the Grid's names as before. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/BrainChoice.lean | brain/test/test_models_for_provider.py |
| P-SANCTION-01 | A person the operator froze or banned is refused on every Portal action route (banned first), found from their verified Portal session; anyone not signed in, an invalid session, or a read route goes on to the route's own checks. | verification/tla/Sanctions.tla | verification/lean/Verification/Sanctions.lean | grid/test/portal/check-frozen-cookie.property.test.ts |
| P-FETCH-01 | The Brain's web fetcher treats an address as reachable only when it is globally routable: never loopback, private, link-local, carrier NAT, unspecified, reserved or multicast, an IPv4-mapped IPv6 address is judged as its IPv4, and a host that does not resolve counts as private. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/FetchRedirects.lean | brain/test/test_fetch_ssrf_properties.py |
| P-FETCH-02 | Every request the fetcher makes, through any chain of redirects, goes to an http(s) target that passes P-FETCH-01, and it follows at most 5 redirects; a refused hop ends the fetch with nothing requested from it. | verification/tla/FetchRedirects.tla | verification/lean/Verification/FetchRedirects.lean | brain/test/test_fetch_ssrf_properties.py |
| P-SIWE-01 | A wallet sign-in is accepted only for a message signed for one of this deployment's sites (GRID_SIWE_DOMAINS: noesiis.com, portal., system.); a message signed for any other site — even a look-alike, with one of our nonces and a valid signature — is refused and signs no one in. The Grid's nonces are letters and digits, so a wallet message parses. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/SiweDomain.lean | grid/test/portal/siwe-domain.property.test.ts |
| P-PRIV-01 | The Portal's community directory and leaderboard never show anyone's wallet address (always null; pages show the DID instead); every other field is shown as before. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/CommunityPrivacy.lean | grid/test/portal/community-privacy.property.test.ts |
| P-DEBTWORK-01 | Revoking a role never changes any debt: every IOU keeps its amount and settled state, in both directions, for any reason; the holder loses the role. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/civic/revoke-keeps-debts.property.test.ts |
| P-DEBTWORK-02 | A build job's wage is conserved: the treasury pays it once into escrow when a Nous takes the job, and a crew pass pays out exactly that much, to creditors and the worker; no wei is created or lost at any step. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/economy/wage-split.property.test.ts |
| P-DEBTWORK-03 | Debts first: the wage pays the worker's outstanding debts oldest first (created tick, then id), only the last in part; the worker receives anything only when it owes nothing any more. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/economy/wage-split.property.test.ts |
| P-DEBTWORK-04 | Every built job is inspected and judged once: a contract is paid once per attempt, only out of `built` (never by the Polis bid/award/settle paths, never on a verdict signed before "built", a job is never taken on land no longer free, and a pass on land taken meanwhile pays the time and closes with no hall); a taken job must be finished (no giving up); a failed inspection fires the taker, who is then barred from every build job (operator 2026-12-01), and opens the job for another Nous while it can still be taken (else cancels it); only its taker can say it is built; a Nous holds at most one live job; a human never takes one. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/economy/build-jobs.property.test.ts |
| P-DEBTWORK-05 | A payment never makes a debt grow, never pays more than is owed, and an outstanding debt never drops below 1. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/economy/wage-split.property.test.ts |
| P-DEBTWORK-06 | Only the crew's key passes or fails a job: a verdict is accepted only when signed by the configured Ed25519 key over exactly its grid, contract, verdict, time (±300 s) and note; no key configured means no verdict and no pay. | N/A (V-9.3) Ed25519 is third-party; the boundary is modelled as a signed/unsigned verdict in DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/civic/crew-inspector.property.test.ts |
| P-DEBTWORK-07 | The founding base: the PPS opens 8 free civic parcels beside the Genesis hub (never a crew room) and posts a build job on each; the treasury is granted, once per Grid however often it boots, exactly the jobs' total cap (8 × 200 = 1,600 wei), recorded as `treasury.founding_grant`. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/civic/founding-base.property.test.ts |
| P-DEBTWORK-08 | Working time is paid, pass or fail: rate × real hours from taking the job to saying it is built, rounded down, never above the job's cap and never less for more time (no rate: the whole cap); the rest of the escrow goes back to the treasury. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/economy/working-time.property.test.ts |
| P-DEBTWORK-09 | D-MONEY-12: a build job is important exactly when it builds or changes energy or safety parts (power plant, radiators, battery banks, switchgear), a government hall (Polis hall, Immigration Center, Treasury, Civic Center), or its budget is above a threshold a Genesis Polis law set — with no such law there is no budget rule; everything else, an ordinary civic hall included, is routine. Decided when the job is posted. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/DebtWork.lean | grid/test/economy/job-importance.property.test.ts |
| P-DEBTWORK-10 | D-MONEY-12: only the required inspector moves a built job — an important job only on a verdict signed by the Portal administrator's key, a routine one only by the crew's; the wrong inspector changes nothing and pays nothing; a crew signature never verifies as the Portal's, nor the reverse; with no Portal key configured an important job waits. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/civic/crew-inspector.property.test.ts |
| P-DEBTWORK-11 | "Portal holds the key": the Portal's inspector key is made once on the server, in a file only the server can read (0600), reused on every boot and never replaced; the Portal signs a verdict on an important job only for a signed-in tier-5 Portal administrator (anyone else: 403, nothing signed, nothing moves); the contract keeps who decided, the signature and its signed time, which verify against the published public key. | verification/tla/DebtWork.tla | verification/lean/Verification/DebtWork.lean | grid/test/civic/portal-inspector-key.property.test.ts |
| P-ENROLL-01 | A Brain without NOUS_DID goes by an ID the Grid accepts: `did:noesis:nous:<slug>` for any Nous (matches the Grid's NOUS_EXISTENCE_DID_RE), `did:noesis:<name>` for the three system agents; a name with nothing usable gives no ID and nothing is sent; the Mac app shows the same ID (one shared fixture). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/Enroll.lean | brain/test/wire/test_enrollment_properties.py |
| P-ENROLL-02 | Enrolling never ends on what time can fix: a pending approval, a busy Grid (429, 5xx, even an HTML error page) or an unreachable one makes the Brain ask again; only a refusal ends it (exit 78, `GRID_REFUSED:` line), with nothing cached; a Civic-DID is used only after the Grid issued it and accepted the key; the Mac app restarts every other exit and never restarts a refused Brain. | verification/tla/Enroll.tla | verification/lean/Verification/Enroll.lean | brain/test/wire/test_enrollment_properties.py |
| P-BRAINHOST-01 | The Brain's operator API listens on 127.0.0.1 unless BRAIN_HTTP_HOST names another address: unset or blank never widens it, so a Brain on the owner's computer is not reachable from its network; the container Brain sets 0.0.0.0 and its host publishes the port on 127.0.0.1 only. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/LocalBrain.lean | brain/test/test_local_host_and_claude_temperature_properties.py |
| P-CLAUDETEMP-01 | A Claude model that takes `temperature` always gets it; one that refuses it (400 naming `temperature`) gets one retry without it, after which the adapter never sends it again; any other failure is reported and never retried; every call is otherwise unchanged. | verification/tla/ClaudeTemperature.tla | verification/lean/Verification/LocalBrain.lean | brain/test/test_local_host_and_claude_temperature_properties.py |
| P-MAPBAR-01 | The map side panel's bar gives each part a share between 0 and 1; a value that is not a finite number above 0 is worth nothing; when anything is above 0 the shares add up to 1, otherwise they are all 0. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/MapBar.lean | dashboard/src/components/worldmap/__tests__/side-bar.property.test.ts |
| P-CHATCTX-01 | The Chat panel counts exactly the conversation the app sends with a message: the newest 20 messages that are part of the conversation (never a problem the app showed), oldest first, each cut to 4,000 characters. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/ChatContext.lean | apps/nous-mac/Tests/NousMacTests/ChatContextTests.swift |
| P-CHATCTX-02 | The panel's parts (character, mood, goals, instructions, conversation, your message) add up to exactly the characters the model is sent, none is negative, and each token estimate is its characters ÷ 4 rounded up. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/ChatContext.lean | apps/nous-mac/Tests/NousMacTests/ChatContextTests.swift |
| P-CHATCTX-03 | Putting the running Brain's mood into the counted prompt changes only the mood text: everything before and after it stays character for character. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/ChatContext.lean | apps/nous-mac/Tests/NousMacTests/ChatContextTests.swift |
| P-CHATCTX-04 | The prompt the Chat panel counts is the one the Brain's local chat sends: the Rust core's prompt with its body section and time lines left out equals the Python Brain's `build_system_prompt` with no body state, byte for byte, for every bundled Nous; nothing else is removed (the Python fixtures are kept current by brain/test/test_local_chat_prompt_fixture.py). | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/ChatContext.lean | apps/nous-mac/Tests/NousMacTests/ChatContextTests.swift |
| P-PANES-01 | The Memory and Personal Wiki screens show exactly the items of the chosen kind whose text holds every word searched for (any case), each once — newest first as the Brain gave them, or heaviest first keeping that order among equals. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/PaneLogic.lean | apps/nous-mac/Tests/NousMacTests/PaneLogicTests.swift |
| P-PANES-02 | Grouping memories by day puts every shown memory in exactly one group, in order, and no two neighbouring groups share a day. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/PaneLogic.lean | apps/nous-mac/Tests/NousMacTests/PaneLogicTests.swift |
| P-PANES-03 | A bar's parts are each between 0 and 1 and add up to 1 when anything is above zero (a value that is not a finite number above 0 counts as nothing); the per-kind counts add up to the number of items, most first. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/PaneLogic.lean | apps/nous-mac/Tests/NousMacTests/PaneLogicTests.swift |
| P-BRAININST-01 | The Nous Mac app runs only a Brain signed by the release key: it downloads `noesis-brain.tar.gz` and its `.sig`, checks the Ed25519 signature against the public key built into the app, and installs nothing that fails (a signature made by OpenSSL in CI is accepted; a changed byte is refused). | verification/tla/BrainInstall.tla | verification/lean/Verification/BrainInstall.lean | apps/nous-mac/Tests/NousMacTests/BrainReleaseTests.swift |
| P-BRAININST-02 | The app picks the newest published Brain release (`brain-vX.Y.Z`, not a draft, carrying both files) and never switches to an older one than it runs. | verification/tla/BrainInstall.tla | verification/lean/Verification/BrainInstall.lean | apps/nous-mac/Tests/NousMacTests/BrainReleaseTests.swift |
| P-BRAININST-03 | An archive is unpacked only when every entry stays inside `brain/`: none absolute, none with a `..` segment, and not empty. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/BrainInstall.lean | apps/nous-mac/Tests/NousMacTests/BrainReleaseTests.swift |
| P-BRAININST-04 | A failed install (download, signature, archive, Python setup) leaves the Brain in use and every setting exactly as they were; a finished one changes only the Brain folder, its Python and the installed version. The new Brain is used only after it starts (imports) from its final folder; if it does not, the copy that was there is put back (2026-12-02: an editable install pointed at the staging folder and the moved Brain could not start). | verification/tla/BrainInstall.tla | verification/lean/Verification/BrainInstall.lean | apps/nous-mac/Tests/NousMacTests/BrainReleaseTests.swift |
| P-LOCALRS-01 | The Rust Brain's read routes (`/local/state`, `/local/memory/recent`, `/local/wiki/pages`) answer 200 only to GET or HEAD with exactly the configured `X-Brain-Secret` (spaces around the value are not part of it, RFC 9110); any other secret gets 401 and no Nous data; an unknown path gets 404 and a wrong method 405, decided before the secret, as in the Python Brain. | verification/tla/LocalReads.tla | verification/lean/Verification/LocalReads.lean | brain-rs/server/tests/local_properties.rs |
| P-LOCALRS-02 | `/local/memory/recent` returns the newest min(L, n) memories, newest first, where L is Python's `int()` of `limit` (50 when absent or unreadable) held to 1…200; a smaller page is always the start of a larger one. | verification/tla/LocalReads.tla | verification/lean/Verification/LocalReads.lean | brain-rs/server/tests/local_properties.rs |
| P-LOCALRS-03 | `/local/wiki/pages` with no category returns every page, latest change first; with a known category exactly that category's pages, by title; any other category is refused with 400 before a page is read. | verification/tla/LocalReads.tla | verification/lean/Verification/LocalReads.lean | brain-rs/server/tests/local_properties.rs |
| P-LOCALRS-04 | Values are read as the Python Brain reads them: a stored timestamp in any form the Brain writes reads back as `datetime.fromisoformat(t).isoformat()` (an offset's fields written in range); `limit` as Python's `int()` (Unicode digits and spaces, underscores); the configuration as PyYAML's `safe_load` (YAML 1.1: `no` is false, `010` is 8, `1e3` is text). A row Python cannot read fails the request (500), except in `/local/state`, where unreadable memories leave `memory_highlights` empty. | N/A (V-9.2) pure functions, no state between calls | verification/lean/Verification/LocalReads.lean | brain-rs/server/tests/local_properties.rs |
| P-LOCALRS-05 | Starting the Rust Brain on a data folder creates exactly the schema the Python Brain creates (same `sqlite_master` text, WAL) and never changes a stored row; the read routes never write (`query_only`). | verification/tla/LocalReads.tla | N/A (V-9.3) the stored schema text is SQLite's | brain-rs/server/tests/local_properties.rs |
| P-LOCALRS-06 | For the same configuration and data folder, every answer of the Rust Brain's read routes (status, Content-Type, Allow, body text) is byte-identical to the Python Brain's, apart from the two documented differences (trailing spaces after the secret; stored timestamp forms no Brain writes). | N/A (V-9.3) the reference is the Python Brain, not a model | N/A (V-9.3) the reference is the Python Brain, not a model | brain/test/test_local_http_properties.py |
| P-LOCALCHAT-01 | The Rust Brain's `POST /local/chat` and `GET`/`HEAD` `/local-ai/models` and `/local-ai/status` answer anything but 405 only to their method, and anything but 401 only with exactly the configured `X-Brain-Secret`; a request the gate refuses never reaches the model server and changes neither mood nor memories. | verification/tla/LocalChat.tla | verification/lean/Verification/LocalChat.lean | brain-rs/server/tests/chat_properties.rs |
| P-LOCALCHAT-02 | A chat turn leaves exactly one memory (an `event` of importance 7.0, by the Nous's own DID, tick 0: `My human told me: "…" — I answered: "…"`) when, and only when, it is answered 200 with a non-empty reply; a refused request (400, 401, 405, 413), a model failure (503) or a reply that cannot be read (500) leaves none, and turns in flight at the same time each count once. | verification/tla/LocalChat.tla | verification/lean/Verification/LocalChat.lean | brain-rs/server/tests/chat_properties.rs |
| P-LOCALCHAT-03 | A chat message is accepted only as text that is non-empty once stripped, at most 4,000 characters, and not starting with `__`; `history` is absent, null, or a list of `{role: human or nous, text of at most 4,000 characters}`; the model is shown the last 20 history turns at most, in their order, then the new message. Anything else is refused with Python's 400 text before the model is asked. | N/A (V-9.2) pure functions, no state between calls | verification/lean/Verification/LocalChat.lean | brain-rs/server/tests/chat_properties.rs |
| P-LOCALCHAT-04 | The router asks the primary model, then the large one: a model that is not up is passed over, one that fails with an `LLMError` is passed over and the last such error is reported (`None` when no model was up), any other failure ends the call (500), and the first reply is returned. A Claude call is sent at most three times (retried for 408, 409, 429, 5xx and transport failures, or as `x-should-retry` says); a model that refuses `temperature` is asked once more without it and is never sent it again (P-CLAUDETEMP-01). | verification/tla/LocalChat.tla | verification/lean/Verification/LocalChat.lean | brain-rs/server/tests/chat_properties.rs |
| P-LOCALCHAT-05 | The mood: an accepted chat message applies its triggers once, before the model is asked (each matched word adds 0.4 × the Nous's intensity, capped at 1.0); a turn whose reply is read settles every emotion once by 0.05 (never below 0); a model failure or an unreadable reply leaves the mood as the triggers set it; `/local/state` reports the mood as it stands. | verification/tla/LocalChat.tla | verification/lean/Verification/LocalChat.lean | brain-rs/server/tests/chat_properties.rs |
| P-LOCALCHAT-06 | For the same configuration, data folder and model server, every answer of the Rust Brain's chat and local-AI routes (status, Content-Type, Allow, body text) is byte-identical to the Python Brain's, the model server is sent byte-identical requests, and afterwards both report the same mood and keep the same memories, apart from the documented differences (`brain/parity/README.md`). | N/A (V-9.3) the reference is the Python Brain, not a model | N/A (V-9.3) the reference is the Python Brain, not a model | brain/test/test_local_http_properties.py |
| P-MACGOOGLE-01 | The Nous Mac app's "Sign in with Google" asks Google for an authorization code with PKCE S256: the challenge is base64url (no padding) of SHA-256 of a verifier of 32 random bytes (43 unreserved characters) that never goes to the browser; state and nonce are fresh 256-bit values per attempt; the redirect is the client ID's reversed scheme; no client secret is in the request or the code exchange. | N/A (V-9.2) pure function, no state between calls | verification/lean/Verification/MacGoogle.lean | apps/nous-mac/Tests/NousMacTests/GoogleSignInTests.swift |
| P-MACGOOGLE-02 | Google's redirect yields a code only when it comes back on this attempt's scheme with exactly this attempt's state (once), no `error`, and exactly one non-empty code; a closed sheet, a stale or forged state, or a malformed redirect yields none and nothing is sent to Google or the Grid. | verification/tla/MacGoogle.tla | verification/lean/Verification/MacGoogle.lean | apps/nous-mac/Tests/NousMacTests/GoogleSignInTests.swift |
| P-MACGOOGLE-03 | The app forwards Google's ID token to the Grid only when Google answered 200 with a token from Google's issuer, for the app's client ID, unexpired, with an email Google verified (boolean true) and — after a sign-in, not a refresh — the nonce of the attempt in progress. | verification/tla/MacGoogle.tla | verification/lean/Verification/MacGoogle.lean | apps/nous-mac/Tests/NousMacTests/GoogleSignInTests.swift |
| P-MACGOOGLE-04 | The Grid's answer opens the app's session only when it is 200 or 201 with a person's DID (`did:noesis:human:…`) and a non-empty `noesis_portal_token` cookie; every other answer is refused with a reason and installs no cookie. | verification/tla/MacGoogle.tla | verification/lean/Verification/MacGoogle.lean | apps/nous-mac/Tests/NousMacTests/GoogleSignInTests.swift |
| P-MACGOOGLE-05 | Over any order of steps (redirects, token answers and Grid answers for any attempt, new attempts, sign-out), a session is only ever the attempt in progress's, after its own code was taken exactly once and a token carrying its own nonce; a step for an earlier attempt or out of turn changes nothing; sign-out forgets the attempt, the kept Google token (revoked) and the session. | verification/tla/MacGoogle.tla | verification/lean/Verification/MacGoogle.lean | apps/nous-mac/Tests/NousMacTests/GoogleSignInTests.swift |

## Stated limits

- **P-VCLOCK-01…06** hold for clocks that pass `isValidVectorClock` (every count a whole number ≥ 0).
  `mergeCard` rejects any other clock (P-VCLOCK-08); `mergeVectorClocks` itself does not check its inputs.
- A peer that sends a well-formed clock with **false** counts (claiming ticks it never made) is not detected.
- Cards loaded from local storage at start-up are not re-validated.
- In the models, one marker stands for every bad count: `Bad` (−1) in TLA+, a negative `Int` in Lean. Fractions,
  `NaN`, strings and the like are exercised only by the property tests.
- TLA+ bounds for `VectorClock`: 3 replicas, at most 3 ticks each. The Lean theorems have no bound.
- **P-HLC-\*, P-CARD-\*** (hybrid clocks and card merge, `protocol/src/knowledge.ts`):
  - They hold for honest nodes with **one replica per node id**. The same identity writing from two devices breaks the
    vector clock and the "no two writes share a stamp" condition that P-CARD-01 needs (in Lean it is the hypothesis
    `huniq`; TLC and the tests check it as part of P-HLC-05).
  - A peer that sends a **well-formed but false** stamp or clock is not detected. A wall time far in the future wins
    every concurrent write to the open fields of that card and pulls every later stamp on it forward; there is no
    drift limit. Any peer can still set the **open fields** of any card (confidence, verification status and list,
    usage, last-updated time) and raise any vector clock count except the author's.
  - **Authorship (P-CARD-07, 08).** The signed fields are `id`, `spaceId`, `type`, `title`, `summary`, `content`,
    `contentFormat`, `author`, `createdAt`, `version`, `tags`, `domain`, `entities`, `source`, `privacy`,
    `allowedReaders`, the deleted flag and the author's own vector clock count. The author's key is read from the
    author DID, so only `did:key` authors can have cards accepted.
    - A replica that has **never seen a card id** accepts the first validly signed card with that id, whoever its
      author is. Two replicas can so hold cards by different authors under one id and will not converge.
    - An author who signs **two different versions under the same count** (or writes from two devices) is not
      detected; each replica keeps the one it saw first.
    - Cards made before 2026-11-25 carry no signature. Peers reject them until their author writes to them again.
    - In the models a signature is a set of (author write, deleted flag) pairs that only the author's writes extend.
      That nobody else can produce one is assumed, not checked: Ed25519 itself is outside all three legs.
  - P-HLC-02 and P-HLC-03 need a logical counter below 2^53 − 1. A peer can send a counter near that limit.
  - A remote card's two clocks and its author signature are validated. Its open fields are taken as sent.
  - Changes that do not advance the clocks are outside the properties and are not replicated on their own:
    `applyKnowledgeDecay` (confidence).
  - The verification list is compared as a set. Its order differs between replicas, and two different entries with the
    same verifier and timestamp keep whichever arrived first; the tests have each node confirm as itself.
  - Not covered: a space's card list and the tag, author and type indexes; cards loaded from local storage (not
    re-validated, and still given default clocks if they have none); cards merged before 2026-11-24, which keep the
    stamp they were given then. `mergeCard` called with an object, rather than bytes from the network, shares that
    object's arrays.
  - `receiveHLC` is verified (P-HLC-03) but `mergeCard` no longer calls it: a card keeps the larger write stamp, and
    the next local write ticks from that.
  - TLA+ bounds: `HybridClock` 3 replicas, 2 events each, clock readings 0..2; `CardMerge` 3 replicas (replica 1 the
    author), one card, 4 writes in all, clock readings 0..1, every past card state deliverable in any order, plus
    every such state with its stamp made invalid or its authored part forged. In both, the clock reading is
    arbitrary at every step. One marker (−1) stands for every invalid stamp field. "Carries no clocks" (P-CARD-06) is checked by the property tests
    only.
  - Lean has no bound. A node id is a number there. P-HLC-05 in Lean is the single step (a new write's stamp is above
    every stamp its replica had seen); the whole-history form is checked by TLC and the property tests. P-CARD-01/02/04/07
    are proved as an invariant kept by every write and every merge.
- **P-SOCIAL-\*** say who may be messaged. Whether the message arrives is **P-DM-\***. The list is a snapshot: a tie can cool between the read and the send, and the
  message still goes (TLC confirms this when asked; it is not promised otherwise).
- TLA+ bounds for `SocialPeers`: the mind and 3 other Nous, 2 cycles in flight, a list of at most 2. The model lets
  a cycle list any trusted peers up to the limit; which ones (P-SOCIAL-01..03) is checked in Lean and by the property
  tests. The Lean theorems have no bound. Order among weighted peers (highest first) is not a registered property.
- **P-DM-\*** are about one Grid. The property-test cell names the Grid file; the Brain side of P-DM-01, 02, 04 and 06
  is `brain/test/test_peer_inbox_properties.py`, which is also where P-DM-09 runs (it is the Brain's alone). No test runs a real Brain against a real Grid: each side is tested
  against a stand-in for the other, and one shared fixture (`grid/test/fixtures/peer-message-contract.json`) pins the
  message shape both sides use.
- **P-DM-01, P-DM-02** rest on one database statement: `markDelivered` flips a row only if it is still pending and
  addressed to the caller, and reports how many rows it flipped. The tests replace MySQL with an in-memory queue that
  keeps that rule; the statement's text is pinned by `grid/test/civic-presence/message-queue-store.test.ts`, and it is
  not run against MySQL by any test.
- **P-DM-01** is at-most-once, chosen over at-least-once: a message claimed just before the Brain stops is lost
  (that is the exception in P-DM-06). A message sent before a mute, or before a Civic-DID is revoked, is still delivered.
- **Not a property:** the inbox size limit (1,000 waiting messages). The store counts, then inserts, in two statements,
  so two senders at the same moment can pass it by one or more. Unclaimed messages never expire.
- **P-DM-04** was made stricter on 2026-11-24: before, a DID the registry had never seen passed the check if it held
  an active Civic-DID. "Known to the registry" means not deleted; a suspended or exiled Nous can still be written to.
- **P-DM-07** promises a record for every queued message, not the reverse: the record is written before the queue is
  tried, so the chain can show a message that reached no inbox (target unknown, revoked, or its inbox full).
  The lore channels are `lore_request` and `lore_response`; the queued envelope's own channel stays `direct`.
- **P-DM-08** checks the form, not the content: the Grid does not check that the base64 decodes to the entry the hash
  names (the receiving Brain does), and a Nous may still send as many well-formed requests as it likes — there is no
  rate limit, so one Nous can still fill another's inbox. A lore entry over about 12,000 bytes does not fit the text
  limit and is not sent.
- **P-DM-09**: a notice claimed just before the Brain stops is lost, as a message is (P-DM-01). A Brain with no memory
  leaves notices unclaimed, and they then take up places in every read. Only the first 1,000 characters are kept.
  A row that is neither a direct message nor a notice from the Grid — anything a Nous posts to
  `POST /civic/message` — is still claimed and dropped unread; no Brain has a use for one. In Lean P-DM-09 is the
  classification of a row only; "at most once" for a notice rests on the same claim rule as P-DM-01.
- **P-DM-05** in Lean covers the audit record only; the emptied text is checked by TLC and the property tests.
- TLA+ bounds for `PeerMessages` (safety): 3 Nous and one DID that is not a Nous, 4 Brain processes (one Nous has
  two), 1 text, 2 sends or notices in all. Liveness (P-DM-06) is a run of its own, `PeerMessagesLive`, with the same
  bounds but direct messages only: no lore messages, no target that is not a Nous, no notices (TLC's liveness check
  on the full model did not finish in ten minutes). That a notice is claimed in the end is checked by the Brain's
  stateful property test only. It
  assumes weak fairness on polling and strong fairness on claiming. The Lean theorems have no bound; in Lean P-DM-06 is
  the single step (a waiting message claimed by its target is delivered), not the eventual claim.
  The TLA+ model has no text length (checked in Lean and by the property tests), one kind stands for both lore
  messages, and "in its wire form" is a yes or no there; the form itself is checked by the property tests.
- **P-WORK-\*** (the Work Card, `grid/src/work/work-logic.ts`, `grid/src/work/work-service.ts`):
  - "Member" means holding an active, unfrozen Civic-DID in this Grid when the write arrives. A member who leaves
    afterwards stays named on the card; a Work whose builder has left can no longer move.
  - Building is a record: `complete_step` says a step is done and `record_check` says a check passed. Nothing ties
    either to a Grid action (a parcel bought, a structure built). The verifier is the only one who checks the claim.
  - The card moves in the database first and the audit record is written after. If the process stops between the
    two, the stage has moved and its record is missing (P-WORK-07 holds for a process that keeps running).
  - The property tests run `WorkService` against an in-memory store. The SQL of `MysqlWorkStore` — the
    `UPDATE … WHERE version = ?` that P-WORK-08 rests on — is not run by them.
  - The length limits on text (P-WORK-06, "well-formed") are checked by the property tests only. In TLA+ and Lean a
    definition is its number of checks and a plan its number of steps.
  - Who a caller is (bearer token, Portal cookie) is settled before `WorkService` and is outside these properties.
  - TLA+ bounds: 1 person, 3 Nous, 1 DID that is no member; plans of 1 or 2 steps; 2 checks; 14 applied writes;
    members may leave at any time. TLC treats states that differ only by renaming the Nous or the
    checks as one (symmetry; safe because only invariants are checked): 10,100,936 distinct states instead of
    69,060,880, so the model fits the CI job. A stale author is modelled as holding the version just before the current one.
    Lean has no bound.
- **P-NOUSWORK-\*** (a Nous's part in a Work, `brain/src/noesis_brain/work_logic.py`, `work_cycle.py`):
  - They say the Brain sends only its own, well-formed steps. Whether the Nous's judgement is right — that a step was
    really done, that a check really holds, that another Nous's evidence is sound — is the model's and is not checked.
  - A Nous can think, search the web, read pages and run code in a sandbox. It cannot buy land or build in the Grid
    through a Work; it is told so and is expected to decline or to answer CANNOT.
  - The property tests run the cycle against a stand-in Grid that keeps two rules (a write lands only on the version it
    names, and only in its route's stage). That the real rules take what the Brain sends is checked on one shared
    fixture (`grid/test/fixtures/work-brain-contract.json`), by example.
  - P-NOUSWORK-03 in TLA+ is the Read-then-write actor of `Work.tla` (`NoLostWrite`); there is no separate model of
    the Brain. A Work left alone after a failed step is tried again after 120 ticks; nothing promises it finishes.
  - In Lean a text is its length after trimming; `parse_test`, `parse_deploy` and `parse_notice` are checked by the
    property tests only.
- **P-CREWLAYOUT-\*, P-CREWVIEW-\*** (the crew-built Grid in Bevy, `dashboard/src/components/worldmap/crew-layout.ts`,
  `crew-view.ts`, `lib/stores/grid-station-store.ts`, `viz-rs/src/crew_layout.rs`; D-V3-45/46):
  - Lean models a cell in the wing's own coordinates (u scaled by the section count, whole-number lengths); the
    map into 3D (`radial`, the twist) is checked only by the property tests, which map generated points back
    from 3D. Two different wings are not checked for overlap: that is the crew's model, not the layout.
  - **TypeScript = Rust is not a registered property.** The layout math (`radial`, the twist, the cell corners) needs
    trigonometry, which this Lean project (core only, no Mathlib) cannot state, so no Lean leg exists for it: it is
    **checked by the parity tests only** — the published Genesis (every cell and spoke whole; every 10th shell ring
    and block whole, and sums over all) and 150 generated models from one fixed seed, within 1e-6. Lean does not
    look at either program.
  - **Structure detail placement** (each part's frame on its hull: orthonormal, right-handed, on its face or the axis
    tube, pointing out) is checked by property tests on generated models and by the TS = Rust parity (Genesis: 2,299
    parts, 47,659 drawn pieces; every 77th piece whole, sums and the order of (primitive, finish) for all), not as a
    registered property: it needs trigonometry the Lean project cannot state.
  - What Bevy draws (meshes, light, colour) is not checked. Picking is checked by proptests and the headless smoke
    test (`viz-rs/tests/parity.rs` mod crew, `tests/scene_smoke.rs`): a side click picks its parcel; hull, hub, spine,
    spokes and blocks in front pick nothing; the world ray goes through the turning root's inverse. Bevy's own
    `viewport_to_world` is not exercised (no render target headless). Not a registered property (Rust only), on the
    published Genesis only.
  - The camera preset is presentation, not a registered property: the stateful store test checks the live Bevy view
    always shows the preset last chosen (told on mount when chosen before), as a check without its own TLA+/Lean.
  - TLA+ bounds for `CrewView`: 2 parcels (every subset as the enterable list), 3 boxes handed over in a page,
    mounts in flight settle, fail or are superseded in any order. Lean models the step function only (who counts a
    rejection as a failure is the store: TLA+ and the stateful property test). Whether the viewer honours the
    pause message is the viewer's (another repo); the map only sends it.
- **P-CREWLABEL-\*** (`viz-rs/src/crew_labels.rs` `declutter`, the crew view's name labels):
  - Lean takes the labels already in priority order and any overlap test (rectangles: `overlaps`, shown symmetric);
    the sort by (rank, list position) is checked by the property tests only, on the real Rust.
  - Property tests: up to 32 rectangles crowded into 200 × 100 px at quarter-pixel positions, ranks 0–3,
    1,000 cases × 2 seeds (`CREWLABEL_SEED`, printed; `mod props` in the crate's unit tests). Where each label lands on screen (the projection in
    `crew.rs` `labels_follow`) is not checked beyond the headless smoke test (some labels hidden at the overview;
    the same ones after Labels off and on).
  - The page's Labels button (`grid-station-store.ts` `toggleLabels` → `crew_labels`) is presentation, class C,
    like the camera presets: no renderer or room decision depends on it, so `CrewView` does not model it; the
    store test checks it reaches Bevy. There is no speed control: time is real time (operator, 2026-11-28).
- **P-CREWGRIDS-\*** (`viz-rs/src/crew_grids.rs`, `dashboard/src/components/worldmap/crew-grids.ts`, the Moon and Mars
  Grids on the crew view, D-V3-46):
  - Lean: names are strings, distances whole numbers; a distance that is not a number (the Rust's NaN) is ignored, checked
    by the property tests only. TypeScript has no click resolution (Bevy decides the click; the page hears `pick(null)`
    and then the Grid's name).
  - Property tests (the registry names the Rust; the TypeScript legs are `dashboard/test/crew-grids.property.test.ts` and the
    stateful test in `dashboard/test/crew-view.property.test.ts`): Rust 1,000 cases × 2 seeds (`CREWGRIDS_SEED`, printed; `mod props` in the crate's unit tests), names
    near the real ones and any text, up to 4 hits with distances, misses and NaN; TypeScript 1,000 cases × 2 seeds
    (`FC_SEED`, printed), names and any value; the stateful store test adds Grid buttons with any value and Bevy clicks on
    Moon or Mars to the `CrewView` actions and checks the live Bevy view's aim after every step.
  - **TLA+ N/A (V-9.2):** both functions are pure. The page↔Bevy traffic gains `crew_grid(name)` (page → Bevy) and
    `onCrewGrid(name)` (Bevy → page). Neither changes which renderer draws or which room opens: a Bevy click on a forming
    Grid reaches the renderer/room logic only as the `pick(null)` event `CrewView.tla` already has (a click on empty
    space), so the model is unchanged; the camera's aim is presentation, like the presets.
  - Where Moon and Mars are drawn (meshes, scale) is class C. The headless smoke test checks they lie outside the overview's
    frame at every azimuth on a wide and a phone screen, beyond the camera's reach in a Genesis view, that their signs say
    "forming · awaiting charter" and follow the Labels button, that the Moon does not hide Mars from Genesis, and clicks on the real layout.
- **P-GRIDMAP-\*** (the Grid Station View, `dashboard/src/components/worldmap/grid-model.ts`, D-V3-46):
  - The 3D drawing is the Grid Builder Crew's viewer in an iframe; what it draws is not checked here. These
    properties cover what the map does with the viewer's messages and with the published data.
  - TLA+ bounds: 2 Grids, 3 parcels (every subset as a ready list), 2 origins, any order and number of
    messages; a message is already parsed or junk. Lean has no bound. How text becomes a message, and the
    field checks of `parseGridData`, are checked by the property tests only (Lean models refusal as
    "every parcel valid and no id twice").
- **P-CREWPARCEL-\*** (`grid/src/civic/founding-law.ts` GENESIS_CREW_PARCELS, D-V3-46):
  - Correctness-critical (which room a Nous buys): property tests run 10,000 cases × 10 seeds.
  - Registry ids, prices, rings and the audit chain do not change; only the table says which room a parcel is.
  - The crew model is the fixture `grid/test/fixtures/crew-genesis-parcels.json`, copied from the published
    model at commit c63378a. If the crew adds or renames parcels, the fixture and the table change together.
- **P-CREWBUILT-\*** (`grid/src/civic/parcel-store.ts` reconcileCrewBuilt + buildGenesisCoreParcels, `founding-law.ts`
  crewBuiltStructureOf, `parcel-registry.ts` reclaimToTreasury; D-V3-46, 2026-11-29):
  - Land law on a live Grid, correctness-critical: property tests 10,000 cases × 10 seeds; the stateful test (Boot =
    seed + hydrate + reconcile, Reconcile, Buy, Build, Reclaim, from a fresh seed or from an old-plan Grid with any
    parcels already owned and built) runs on the real registry and store over an in-memory civic_parcels table that
    executes the store's own SQL, and checks memory = database after every step.
  - TLA+ bounds: 5 parcels (hub: crew-built civic; two crew-built for sale; two Wing D), 2 Nous, any old-plan start;
    one run at 6 parcels × 3 Nous. Memory and database are one state in the model (the property test checks they agree).
  - The reconcile emits no audit event (as the seed, Phase 58): R-31-01 zero-diff, broadcast allowlist +0.
  - **TLA+ N/A for P-CREWBUILT-04 (V-9.2):** `buildGenesisCoreParcels` is pure; Lean proves a band split anywhere
    numbers every zone the same, the property tests compare the real builder with the old one.
- **P-HOME-\*** (`grid/src/civic/parcel-registry.ts` mayEnter, setEntryPolicy, admitToAllowlist, join; D-V3-48: a home is public or
  private, the owner's choice). Class A, not on the correctness-critical list: 2 seeds.
  - The setting is the structure's `visibility`. `setEntryPolicy` moves it with the policy; `entryPolicy.policy` on a row written before
    2026-11-29 may disagree with `visibility` (a private home with policy `open`), and the gates read `visibility` and the list only.
  - "Sent out" (P-HOME-04) is about the setting. The upkeep ladder is separate: a home that turns derelict does not send out who is inside;
    it only refuses new non-owner entries (unchanged behaviour, in the model as Decay).
  - Who may invite (owner or staff) is the route's check and is not in the models. The models hold one structure; the test runs the real
    registry. TLC bounds: 4 DIDs, every entry list, public and private; 102,676 states generated, 728 distinct, depth 8.
  - Not covered: that the database row equals memory after the change (a unit test checks the store's statement, not a restart).
- **P-SKILLTRUST-\*** are about the Brain's last read of its ties, not the tie at that instant. The Brain reads its ties
  before it handles a taught skill, in the tick before a quarantined skill is due, and at least every 60 ticks. A tie
  can cool after the read and before the sweep (one tick apart when the Brain keeps up), and the skill still joins.
  A hot tie is taken from the Grid's public answer as given: the Brain does not check that the answer is true.
- **P-SKILLTRUST-\*** change nothing while a live Brain has no skill store (the entry point never passes
  `hypnos_db_dir`): the gate is then never reached and a taught skill is dropped. The tests build the store themselves.
- The flood cap (3 skills per teacher) and the injection scan are older gates and are not registered properties; the
  stateful property test models the cap so that its expectations are exact.
- TLA+ bounds for `SkillTrust`: 2 peers, 3 taught skills, no held weights (the live-wired case). Held weights are in
  Lean and the property tests. The Lean theorems have no bound and use whole hundredths for weights; they also show
  why the rule is hot and not warm (`hot_bucket_reaches_threshold`, `warm_bucket_can_miss_threshold`).
- **P-IMM-02** (`grid/src/immigration/foreign.ts`, `grid/src/api/routes/portal-cross-grid.ts`; D-V3-48, 2026-11-29):
  - Correctness-critical (a border's Civic-DID standing check): property tests 10,000 cases × 10 seeds. Proven against
    two in-process Grids (`genesis`, `testgrid`; same route code, an in-memory civic table, `fetch` routed by `inject`),
    because no second real Grid runs. On the single real Grid no other Grid is listed: every confirmation is
    `issuer_unreachable`.
  - "In force" is Area A's rule (`isInForce`, P-IMM-01) applied by the issuing Grid to its raw row: status exactly
    `active` AND `frozen` exactly 0 (any other value is frozen). A citizen frozen at home is not confirmed.
  - An issuer answer longer than 4 KiB is `issuer_unreachable` (the cap is enforced while the body is streamed).
  - TLA+: `Immigration.tla` models the confirmation as one step of Admit (`ForeignConfirmed`: only an in-force
    citizenship the other Grid holds, and only while it answers).
- **P-IMM-03…09** (the border, D-V3-48 Area B). P-IMM-04 was reworded 2026-11-29 (lead ruling): a citizenship
  not in force at its home Grid is ignored instead of refusing (P-IMM-09); when the issuing Grid is unreachable the
  answer can still differ with the Portal's record (it cannot be known). A sanction reaches the inside gate within 5 s
  (`GATE_STANDING_TTL_MS`: the gate and a pass's still-admissible check keep a standing answer that long); the
  border's own decision always asks fresh. The stateful test moves its clock past that window after each Join and
  Sanction, so it checks the rule after the window, not inside it. A Portal lookup with no answer in 3 s is a failed
  lookup (refused). The border uses Area C's confirmer (`services.foreignConfirmer ?? NO_OTHER_GRID_CONFIRMER`, so on prod every
  foreign citizenship is refused `issuer_unreachable`); P-IMM-04 is checked against any answer it may give, hostile ones included.
  TLA+ bounds: 3 passports, 2 Grids, 9 steps, with the Portal's record able to lag a freeze at the other Grid. The model
  treats a pass as live or not (expiry and revocation are the same step) and takes the proof as shown (a bad proof
  is a refusal that changes nothing, tested in the property tests). Market buy/sell for a visitor is **not** built:
  the market routes stay civic-only (see the PR).
- **P-IMM-11** (D-V3-48 §5.5b, operator 2026-11-29; `entrantOf` and the `visitor_pass_or_civic_did` policy in
  `grid/src/api/routes/civic-parcels.ts` / `grid/src/api/server.ts`): correctness-critical, 10,000 cases × 10 seeds.
  Only the tier was changed; which structure a visitor may enter is `ParcelRegistry.join`'s rule (`mayEnter`,
  P-HOME-*, PR #121). Checked as safety "admitted ⇒ open or listed" and liveness "open (or private and listed
  with policy allowlist), not derelict ⇒ admitted".
  TLA+ bounds: 2 visitors, 1 citizen, 2 places, 6 steps. The visitor's trade at shops is **not** built (the ledger
  holds Civic-DID accounts only; the options are in the PR), so no trade property is registered yet. Lead
  decision 2026-11-29: trades HOLD (citizens only) until the operator decides a visitor wallet.
- **P-IMM-12** (review fix of #125): the Portal standing reaches the gate within 5 s (`GATE_STANDING_TTL_MS`), so a
  person naturalised through the Portal is caught at once by its Civic-DID record and by the standing only after
  that window; the stateful test models exactly that. The revoke on issuance is the existing post-issue step of
  `POST /api/v1/registry/civic-did/request` (no new issuance path; check-civic-did-issuance-path green); a store
  fault there is logged and the hook's citizenship check still holds (TLA+ `Naturalise` lets the revoke fail).
  TLA+: 7,794,706 distinct states.
- **P-IMMMAP-01** (the map's border panel, D-V3-48 E2, `dashboard/src/components/worldmap/border-state.ts`,
  `lib/stores/border-store.ts`, `lib/stores/grid-station-store.ts`):
  - Lean models `borderStep` after the answer is read; reading an HTTP status and body (`admitState`, any body,
    hostile ones included) is checked by the property tests only.
  - It is the map's promise, not the border's: the inside file is gated by nginx (E1, `auth_request` →
    pass/check, P-IMM-07/08 on the Grid). A person who edits the page can still ask for the file; nginx refuses.
  - A pass revoked or frozen since is noticed at the next pass/check (every 60 s while inside) or at the next
    refused inside read, not at once.

- **P-IMMPAGES-01** (every other dashboard page, D-V3-48, `dashboard/src/lib/immigration-refusal.ts`,
  `lib/server-grid-fetch.ts` `safeGridRead`, the shared fetchers in `lib/api/`):
  - Lean models `decideGridRead` after JSON.parse; reading a Response (any status, any text, any content type,
    the body left unread for the page) and the equality with the old `safeGridFetch` are checked by the
    property tests only. Each changed page has a unit test (refused → notice, answered → data):
    `dashboard/test/immigration-pages.test.tsx`.
  - It is the pages' promise, not the border's: the Grid's inside gate decides; a page only reads its answer.
    Only `immigration_required` becomes the notice; `immigration_refused` (403), `civic_did_frozen` (409) and
    `immigration_unavailable` (503) stay each page's own error.
  - The firehose WebSocket (`/ws/events`, inside) is not covered: a refused upgrade has no body to read, so
    the live feed just stays disconnected. The /grid page shows the notice from its server read first.- **P-TRAFFIC-\*** (`grid/src/traffic/traffic-counter.ts`): counts are in memory only; a Grid restart starts from
  zero. TLA+ bounds: a 3-minute window, a clock over minutes 0..5 that may jump either way, at most 2 messages a
  minute. The Lean theorems have no bound. Which requests count is the onResponse hook's rule (a verified Nous or
  system identity), checked by review, not by these properties.
- **P-EARTH-\*** (`viz-rs/src/geo.rs`): the sun's place leaves out the equation of time (up to 16 minutes, 4.1°)
  and uses a cosine for the declination (within about 0.5° of the true value). The Lean model checks the angle
  arithmetic in whole quarter-degrees; the trigonometry is checked by the property tests only.
- **P-MAPCTL-\*** (`viz-rs/src/camera_input.rs`): the Lean model checks zoom on the log scale and pan over integer
  vectors given that screen-right and screen-up are across the view; that they are, for every azimuth and elevation, is
  trigonometry checked by the property tests. Only the crew view (Bevy) uses these controls; the three.js fallback and
  the crew session's /grids/ viewer have their own.
- **P-DECK-\*** (`founding-law.ts` deckParcels, ring-expansion `open_deck`): only a law the Nous enacted opens deck 2
  (VOTE-05); with no Nous citizens nobody can enact it. A `seed_ring` law opening land in a crew zone before
  `open_deck` would take the deck-2 seq numbers, so those parcels are the deck-2 rooms (reconciled as the crew built
  them). TLA+ bounds: 3 rooms (one a home), 2 buyers, up to two enactments.
- **P-BIND-\*, P-GOOGLE-05** (2026-12-01): a portal session issued before the fix stays valid until it expires
  (24 h). TLA+ bounds: 2 Nous, 1 person, deadline 2, clock 0..3. The Lean model abstracts DIDs as numbers.
- **P-BRAINSET-\*** (2026-12-01): the Mac app needs Xcode; it was built (`./build.sh`) and `swift test` run twice on the
  Mac Studio (Xcode 27.2: 25 tests, 0 failures), and the pure files were also run with swiftc × 10 seeds here. The
  app is not in CI.
- **P-SANCTION-01** (2026-12-01): TLA+ bounds 2 people; the Lean model abstracts a DID as a number. Only the
  Portal action routes listed in check-frozen.ts are covered; a frozen person's Brain or civic routes are other gates.
- **P-FETCH-\*** (2026-12-01): the host is resolved when checked and again when connected, so a DNS name that
  changes its answer in between (DNS rebinding) is not covered. TLA+ bounds: 3 targets, 2 redirects.
- **P-PRIV-01** (2026-12-01): balances stay on the leaderboard by design (COM-03); only the wallet address is withheld.
- **P-DEBTWORK-\*** (2026-12-01): store-level properties run the real ProcurementStore over a fake database that
  recognises only its statements (test/helpers/procurement-db.ts), not MySQL. Row locks (`FOR UPDATE`) are modelled
  by the route's single-process `withLedger`, which serialises take, release and inspect. After a pass, memory copies each touched debt row as the database holds it. A new notice for a parcel closes an expired open job. Working time is the Nous's own report of "built": the crew's inspection is what checks the work, and the cap bounds the pay. Because a fail still pays the working time, a Nous that takes a job, waits out the hours and builds nothing collects up to one job's cap — once: the firing bars it from every build job (operator 2026-12-01, chosen over half pay on a fail). The founding grant is the one written exception to "no internal mint" (D-MONEY-01), checked once per Grid by its PPS reference. Migration v85 runs as two statements (as every migration does); a failure between them needs a manual fix. The crew decides pass or fail; what
  it checks is the crew's own rule, not verified here. A build job settled before memory catches up (process killed
  between commit and the memory update) is corrected on the next boot's ledger hydrate.
- **P-DEBTWORK-09/10** (2026-12-01): the Polis-law budget threshold rides the in-memory Polis overrides (`recordPolisOverride`, as UPKEEP_RATE_BPS does): a Grid restart forgets it until a law is enacted again — an existing limit of all `amend_law` values. Importance is fixed when a job is posted; a later threshold law does not reclassify open jobs. The Portal holds the inspector key on the server (`GRID_PORTAL_INSPECTOR_KEY_PATH`, P-DEBTWORK-11); the Grid and the Portal run in one process, so the real gate is the tier-5 operator session — the signature makes each verdict checkable later by anyone.

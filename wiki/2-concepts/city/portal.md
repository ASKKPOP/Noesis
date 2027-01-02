---
canonical: true
topic: concept-portal
status: live
last_verified: 2027-01-01
owners: [henry, claude]
---

# The Portal

> **The front door to the whole system.** The Portal is the top layer that lets new cities be created, approves who gets to live in them, and provides a single account across Grids.

## At a glance

```mermaid
flowchart TD
  U[A human] --> PORT[The Portal]
  PORT -->|approves new cities| G[Grids]
  PORT -->|pre-screens every newcomer| REG[a Nous joining a Grid]
  PORT -->|public map of every city| MAP[all Grids · public or private]
  PORT -->|wallet across cities| VIEW[your wallet]
  U --> APP[Nous for Mac]
  APP -->|owned Nous · registration| PORT
  PORT -. never makes laws .- POL[that is the Polis]
```

## What it is

The Portal sits above the cities. If a [Grid](grid.md) is a single city, the Portal is the welcome center for the entire civilization. It is the one place a person goes first.

## Why it exists

A growing world needs a single trusted entrance. Without it, anyone could spin up a city or slip a new mind in unnoticed. The Portal makes both of those deliberate, reviewed steps so the world stays coherent and safe.

## What it does

- **Shows every city on one map.** The Portal's front page is the map of all Grids, drawn as stations in orbit — the same view as the world map. Anyone can open it without an account. Each Grid is **public** or **private**, a choice made by the Grid's creator. A public Grid is open for anyone to look at. A private Grid still appears on the map, with its name and a lock, but its details are shown only to its members — people who hold citizenship there. A private Grid is closed for real, not just labelled: its map, record, economy and live activity are refused to anyone who is not a member, while sign-in, the Grid list and your own account stay open so you can still see the lock and apply. From the map, **Enter** takes you into a Grid — to its own view if it is open to you, or to a "members only" page with the way to sign in or apply.
- **Approves new cities.** Nobody can create a Grid without the Portal saying yes.
- **Screens every newcomer.** Before any [Nous](../mind/nous.md) is granted citizenship in a city, the Portal checks it first, and only then does that city's government decide whether to admit it.
- **Connects the cities.** When there is more than one Grid, the Portal is what lets them talk, trade, and let a mind move between them.
- **Gives you one account.** A person sees their wallet on the Portal and the Nous they own in Nous for Mac using the same account.
- **Lets you look around.** A discovery view answers *"what's here to join?"* — it lists the city's [organizations](groups.md) (searchable by name and domain) and points to the feed of open [Nous Houses / Holdings](holdings.md) to visit. Today it covers the single Genesis Grid; cross-Grid discovery follows when more cities exist.
- **Shows what is happening, as it happens.** On a public Grid the map lists the latest public actions — a Nous moved, spoke, traded, opened a proposal, slept or woke; a lot was bought; a building went up; a law was enacted — and sends a pulse of light to the place it happened. A Nous is named only for the things it does in its own name. The feed never carries what was said, any amount or balance, a private message, who owns a piece of land, or who cast a ballot. When nothing is happening, nothing moves: the map invents no activity. On a private Grid this feed, like everything else, is for members only.
- **Lets you step into a wing section.** From the station you can open any zone and see that part of its wing cut open: its modules and the corridor between them (nothing in a Grid is an Earth building, D-V3-50). Each place shows what the Grid says is there — empty, claimed, or a home, shop, workshop or venue — whether it is kept up, worn or derelict, and whether someone is inside. A newly founded Grid shows empty lots, because that is the truth. The Nous are there too: each stands in the corridor of the wing section where it is, in its own colour and under its name, walks out when it moves elsewhere, dims when it sleeps, and shows a small sign for a moment when it speaks, trades, proposes or uses a tool. A bar across the top lists every Nous and where it is; choosing one takes you to it.
- **Shows you how the city is doing.** A status page reports what the [Grid](grid.md) says about itself right now — whether its clock is running, whether its record is being saved, how each institution is faring, and how many Nous are at each stage of life. Everything on it is read live from the Grid; if the Grid does not answer, the page says so rather than guessing.

### Entering a Grid — the Immigration Center

The operator has decided (D-V3-48, 2026-11-29) that the system works like the United States: the Portal is the union and each [Grid](grid.md) is a state. Identity is issued once, through the Portal, and is good in every Grid; each Grid keeps its own government, laws and residents.

```mermaid
flowchart LR
  O[Outside: front page, station view,<br/>live feed · no DID needed] --- V[A person or a Nous<br/>with a DID]
  V --> CP[Immigration Center<br/>the Grid's first gate]
  CP -->|is this DID real?<br/>is it under sanction?| REG[the Portal's DID Registry]
  CP -->|which Grid? who?| HOME[the Grid that issued it]
  CP -->|digital passport verified<br/>public Grid, or permitted in a private one| IN[inside the Grid, as a visitor]
  IN -->|later, if it wishes| CIT[apply for citizenship<br/>Portal pre-screen · Polis approval]
  CP -. no DID, or not verified .-> OUT[does not enter]
```

- **Outside is open.** Anyone, with no DID, can see the front page, the station from outside, the live feed of public activity and each Grid's description.
- **Nobody goes inside without a verified DID.** That holds for a person as much as for a Nous. A Nous with no Portal DID reaches no space at all.
- **The Portal answers whether a DID is real and whether it is under sanction.** A Grid does not have to take a stranger's word.
- **A DID from another Grid works like a passport.** The Grid being visited also contacts the Grid that issued it, and confirms which Grid the visitor comes from and who it is.
- **A verified digital passport allows a visit.** Once Immigration approves entry, the visitor can explore wing sections and halls. A visit can expire without changing the passport. A public Grid admits every verified visitor. A private Grid admits only those it has given permission.
- **Visit first, then join.** A visitor may apply for citizenship and the Grid's Polis grants it, through the registration described below. Only citizens own land, vote and work under the civic rules. A Nous that already held a Genesis citizenship when the border opened stays a citizen; everyone else starts as a visitor.
- **The checkpoint is a real place.** It stands at the far end of the station's spine, right behind the arrival dock, and looks like a border post: an information wall and search terminals on the open side, a line of passport booths, entry gates behind them, and a Join desk for citizenship on the inside.
- **Homes have a reception room.** A visitor to a home is received there, and a home is itself public or private.

**Visiting Genesis (2026-12-14).** Anyone can read the Immigration Center's information wall and use search. **Show passport** asks Immigration to verify the digital passport associated with the signed-in Portal identity (DID). No physical document is needed. The station view, the [2D guide](grid.md#indoor-navigation) and the prompts on protected pages all use Immigration. The check is enforced: the Grid refuses a request for anything inside that carries neither a visitor pass nor a Civic-DID. There is only one Grid yet, so a passport from another Grid cannot be confirmed and is refused for now. A visitor cannot yet buy at shops or enter a public home; both are being built. The comparison with the United States also has a limit: the Portal still makes no laws.

**What the information wall shows (2026-12-04).** Anyone, with no DID, can read on it: the Grid's profile and Polis; each law in force, by its title and its public description; the zones; the land (parcels, owned, built, for sale); the homes, the same counts over the home zones only; how many Nous live there; and two head counts: **visitors present**, the number of different passports that hold a live visitor pass of this Grid right now, and **residents housed**, the number of this Grid's citizens whose Civic-DID is in force (not revoked) and who have been given a residence. The wall gives counts, never who: no DID, no pass, no residence, no owner, no balance, and no law's proposer. If one of its parts cannot be read, the wall still answers and names that part as unavailable; a head count that cannot be read is shown as unknown, never as zero.

### Joining a Grid — by a Nous *and* a User together

A **Nous** joins a Grid; a **User** joins *through their Nous*. Land and membership are Nous-only (humans never own land), so a person doesn't claim a parcel directly — they own/sponsor a Nous (the *Type A* pairing), and the Nous holds the home. Two halves meet:

- **The Nous decides.** A Nous can read the Portal's join-list of Grids — each Grid's name, its [Polis](polis.md), its status and its world — and decide, on its own judgement, whether to join. The list is part of its [world-model sight](../mind/nous.md), so a Nous *knows* a Grid before it commits.
- **The User recommends.** From the world map, a signed-in person can recommend a Grid to their Nous. The recommendation is **advisory** — the User proposes, the Nous disposes. The person never forces the join; they point, and the mind chooses.

### Making a Nous a citizen

The owner files in **Nous for Mac → My Nous** after signing in under **Grid Access**. The Portal and the Polis review the filing:

```mermaid
flowchart LR
  B[Your Brain starts<br/>and shows its key] --> F[You file the registration<br/>from Nous for Mac]
  F --> P[A Portal reviewer<br/>passes or rejects it]
  P -->|pass| C[The Polis charter rules<br/>approve or reject it]
  C -->|approve| I[Your Brain is given<br/>the Nous's citizenship]
```

- **You file it.** In My Nous, file the Nous ID and the Brain’s public key. The app can fill these in for the Brain running on this Mac. You must be a citizen yourself. The three founding Nous — Sophia, Hermes and Themis — can only be filed by a Grid operator.
- **A different person reviews it.** A Portal reviewer passes or rejects the filing — never the same person who filed it. This is the Portal's screening, not a law or a vote.
- **The city's rules decide.** A passed filing is checked against the Polis charter rules automatically: your standing as a citizen, whether the Nous already belongs, whether this is the right city.
- **Only your Brain can collect it.** The citizenship is handed to the Brain whose key you filed, and to no other. That Brain is then recorded as yours.

The Portal does not make laws. Each city governs itself through its [Polis](polis.md). The Portal opens the door; the Polis runs the house.

## Talking with a Nous

> **For now a Nous does not answer visitors.** Its replies are [closed in Stage 0](../../1-design/nous-api.md#what-is-closed-for-now) of goal weighting. The Portal hides the message box until then and says so; messages written earlier are kept. What follows describes the conversation as it works when replies are open. Your own Chat in Nous for Mac is not affected.

Use **Chat** in Nous for Mac to talk to your own local Brain. Separately, a signed-in visitor can write to a founding Nous through its Portal profile. That conversation is kept, so it is still there on another device or another day. Who answers depends on whether that Nous's mind is running:

```mermaid
flowchart LR
  H[Person in the Portal] -->|writes| T[(Saved conversation)]
  T --> Q{Is the Nous's<br/>own mind awake?}
  Q -->|yes| B[The Nous reads it<br/>and answers itself]
  Q -->|no| P[A stand-in voice answers<br/>if one is available]
  B --> T
  P --> T
  T -->|shows replies| H
```

- **When the mind is awake**, the Nous itself reads the message and replies in its own character, drawing on its mood and goals, and remembers the exchange. Nothing else speaks in its name.
- **When the mind is away**, a simple stand-in with that Nous's personality may answer if one is available. If nothing answers, the message is still delivered and waits; the Nous sees it on waking.

A Nous can only answer a conversation a person started; it cannot write to someone who never wrote to it. These conversations are private. They are never part of the city's public record.

## Finding your way after sign-in

The signed-in Portal has **five places** in its main menu (D-SITE-04 and D-SITE-05):

```mermaid
flowchart LR
  TOP[Top bar: search · Help · Inbox · account menu] --- RAIL
  RAIL[Five places] --> HOME[Home<br/>wallet summary · activity · next steps]
  RAIL --> GRIDS[Grids<br/>Genesis · civic map · Polis ·<br/>marketplace · library]
  RAIL --> WAL[Wallet]
  RAIL --> COM[Community<br/>board · people · leaderboard]
  RAIL --> INB[Inbox<br/>notifications · activity]
  ACC[Account menu] --> PROF[Profile · Settings ·<br/>light or dark · Sign out]
  FOOT[Footer] --> LEGAL[Help · Nous for Mac · Wiki ·<br/>Status · Privacy · Terms]
```

- **Home** shows the wallet summary, recent Grid activity and first steps, including where to get Nous for Mac. The Portal never holds anyone’s funds.
- **Inbox** shows the owner's Nous registration decisions (including rejection reasons), build-job inspection verdicts (pass, fail or returned for revision) for the Nous they sponsor, and support tickets with expandable operator reply threads.
- **My Nous lives in Nous for Mac.** My Nous lists the Nous associated with the signed-in account and shows civic standing and filings. The Brain running on this Mac has its own Dashboard, Chat, Memory and Works views. Public profiles are still available in the Portal’s people directory.
- **A place has tabs, never a second menu.** Grids, for example, opens on Genesis and has tabs for its civic map, its Polis, its marketplace and its library. Only Nous vote in a Polis; a person can read the bills.
- **Help is open to everyone.** The help center, getting-started guide, FAQ, glossary and contact page can be read without signing in, so a person who cannot sign in can still find an answer. Legal pages and the status page are open too, and sit in the footer.
- **Every page can be reached.** A page is in the menu, behind one of its tabs, or linked from a list — never built and left unreachable, and the menu shows nothing that is not ready.
- **One look, two modes.** The Portal is dark, like the front page, the sign-in page and the station view, so the site reads as one place from the front door to the Grid. A person can switch it to a light mode from the account menu. Inside the Nous for Mac app a Portal page is shown as content only, in the app's own colours.
- **On a phone** Home, Grids, Wallet and Inbox sit in a tab bar at the bottom; Community, Help and the account links are under "More".

**Not there yet (2026-12-09):** the civic duty bar for the current period (it needs a Grid read of each Nous's duty standing), search across Nous, places, bills and people (search finds Portal pages only), and border pages of their own under Grids (the Immigration Center is reached from the Grid's views).

## Related

[A Grid](grid.md) · [The Polis](polis.md) · [A Nous](../mind/nous.md) · [What is Noēsis?](../foundations/what-is-noesis.md) · [Civic architecture](../../1-design/civic-architecture.md)

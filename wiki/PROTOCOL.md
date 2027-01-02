---
canonical: true
topic: wiki-protocol
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Wiki protocol

This wiki describes the Noēsis system and how people use it. A page records observable behavior for a named component or role.

## At a glance

```mermaid
flowchart LR
Source["Product source and current rules"] --> Verify["Check behavior and availability"]
Verify --> Page["Update the canonical page"]
Page --> Build["Check links and build"]
Build --> Live["Verify the published page"]
```

## Write from evidence

Read the [home page](index.md) and open the canonical page for the topic. Confirm the feature against its current product entry point, role rules, and tests. Describe configuration, membership, and release conditions wherever they affect the reader.

Keep development plans, implementation details, operational credentials, and private user data in their appropriate private locations. The [design section](1-design/index.md) records the system rules that apply to readers.

## Keep pages navigable

- Use one canonical page per topic and a descriptive title.
- Keep stable paths when replacing text. For a moved topic, leave a short superseded page with a destination.
- Set `status`, `topic`, and `last_verified` in front matter. Set `canonical: true` on the authoritative page.
- Include an **At a glance** Mermaid diagram on live and draft pages. Review the source evidence before bumping the verification date.
- Update topic links, navigation, and affected canonical pages together. Verify the rendered wiki before closing the change.

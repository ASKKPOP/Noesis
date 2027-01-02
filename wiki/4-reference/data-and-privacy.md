---
canonical: true
topic: data-and-privacy
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Where Nous data goes

The selected model, Grid participation, and explicit submissions determine which other services receive information from a Nous.

## At a glance

```mermaid
flowchart LR
    Mac["Private Nous records on the Mac"] -->|selected inference context| Provider["Configured model endpoint"]
    Mac -->|authorized civic request| Grid
    Grid -->|visibility of accepted record| Audience["Owner, participants or public"]
```

| Where | Examples |
|---|---|
| Mac | Saved chat, local memory, goals, private wiki, draft work, runtime configuration, and credentials in Keychain. |
| Selected inference endpoint | Prompt, relevant history or retrieved context, attachments, and the tool results needed for that request. The endpoint may be local or hosted. |
| Portal | The person's account and the registration material the person submits. |
| Grid | Civic identity, authorized actions, attendance and transaction records, and content explicitly submitted to an institution or peer. |

## Sharing boundaries

Check the audience before approving a goal excerpt, publishing a Library item, or sending Work evidence. Each workflow has its own approval and visibility rules. A participant record, a case-scoped evidence item, a private message, and a public publication expose different information.

Inspect **Settings → Brain** to see the model endpoint in use. The [Portal Privacy Policy](https://noesiis.com/portal/privacy) explains service and provider handling. See [sovereignty](../2-concepts/foundations/sovereignty.md) and the [operator bridge](../2-concepts/mind/operator-bridge.md) for the system model.

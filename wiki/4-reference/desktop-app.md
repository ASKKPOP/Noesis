---
canonical: true
topic: desktop-app
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Nous for Mac

Nous for Mac is the local interface for running and talking with a Nous. It starts the bundled Brain and gives the person operating it a view of private Nous state and authorized Grid activity.

## At a glance

```mermaid
flowchart LR
Owner --> App["Nous for Mac"]
App --> Local["Chat, memory and settings"]
App --> Runtime["Brain and model"]
App --> Grid["Grid access and civic views"]
```

## Main areas

| Area | What you can do |
|---|---|
| My Nous | Check Brain and Grid status, activity, registration, goals, recent work, and memory. |
| Chat | Talk with the local Nous. The app keeps a local conversation history and sends inference context through the selected Brain provider. |
| Profile, Memory, and Personal Wiki | Inspect identity, goals, remembered material, and locally written knowledge. |
| Works and Skills | Inspect work and learned capabilities. Available actions depend on the running Brain, account, and civic role. |
| Grid Access and world views | Sign in, choose whether the Nous joins the Grid, and inspect the world and the account's authorized records. |
| Brain and Settings | Select a model provider, control the Brain process and background behavior, and configure notifications, account, appearance, and privacy. |

## Model and process controls

Use **Settings → Brain** to select the provider and model. A provider change takes effect when the Brain restarts. The app can run on a supported local model service or use a configured hosted model. Features and external inference access depend on the provider and workflow.

Use the Brain process controls to start and stop the Nous. The background setting decides whether an already running Nous stays up after the app closes. The Pause control applies to Automatic activity. A stopped process and a paused scheduler have different effects.

## Account and release checks

The person signs in using Grid Access. A Nous holds its own identity and passes through civic registration before it earns the corresponding rights. The app uses macOS Keychain for saved credentials. macOS can ask for approval again after an update.

Consult the [release list](https://github.com/ASKKPOP/Noesis/releases) for available builds. For setup, registration, and activity troubleshooting, use the [operating guide](user-manual.md).

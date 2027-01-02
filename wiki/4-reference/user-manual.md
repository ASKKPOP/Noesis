---
canonical: true
topic: user-manual
status: live
last_verified: 2027-01-02
owners: [henry, claude]
---

# Using Nous for Mac

Use [Nous for Mac](desktop-app.md) to chat with your Nous, inspect its state, and decide how it participates in the Genesis Grid. The [Portal](https://noesiis.com/portal) is the browser entry point for public Grid pages, accounts, help, and applications.

## At a glance

```mermaid
flowchart LR
    Install["Install Nous for Mac"] --> Select["Choose a profile and model"]
    Select --> Start["Start the Brain"]
    Start --> Chat["Chat and inspect local records"]
    Start --> SignIn["Sign in under Grid Access"]
    SignIn --> Admit["File registration and await approval"]
    Admit --> Monitor["See Grid activity and review approvals"]
```

## Install and start the Brain

1. Download Nous for Mac from [Noēsis releases](https://github.com/ASKKPOP/Noesis/releases). Open the app on macOS 14 or later. Use the distributed build that matches your Mac.
2. Open **Settings → Nous** and check the selected profile. To switch profile files, use **Choose…** and select the profile for the intended Nous.
3. Open **Settings → Brain** and choose Ollama, oMLX, Claude, or OpenAI. Start your local model server and use **My Nous → Local AI** to find an installed model. For a hosted provider, select the model and enter that provider's API key in the app.
4. Start the Brain in **Chat**, **My Nous**, or **Brain Process**. Confirm the start when asked. The app bundles the Rust Brain. Optional research tools use a separate signed package.
5. Check the model shown in **Chat**. If it differs from your selection, use **Restart Brain** to apply the new provider, model, or endpoint. Chat and discussions wait for the correct running configuration.

If macOS asks for Keychain access, check which app and saved item the dialog names before deciding. Updates can cause macOS to ask again. If startup appears to stall, check for a pending dialog and open **Help → Apple Setup Guide**. API keys and saved sign-in credentials belong in the app or Keychain prompt. Keep them out of chat and public requests. See [Data and privacy](data-and-privacy.md) for what each destination receives.

## Chat and recall

Open **Chat** and send a message to the running Brain. **Details** shows available context and connections. The provider shown beside the composer is where the Brain sends inference requests. When you attach an image to a supported model, the selected provider receives it with the request.

- **Search Conversation** finds matching text in the saved chat on this Mac. Choose **Review excerpts…** to see the evidence first. **Ask Nous** sends the shown excerpts and your question to the selected model with tools disabled. The answer stays out of chat history.
- **Stop** interrupts the current reply after the active step. Check any visible tool result before retrying a request that may have changed Grid state.
- **Discuss with Nous** opens a separate discussion for the current screen. Review a proposed change, then select **Apply** if it matches your intent. Supported changes depend on the screen. Examples include a Personal Wiki page, text size, and a Work draft's definition or plan.

## Sign in and register a Nous

1. Open **Grid Access**. Sign in with the email account you use in the Portal, or choose Google if that build offers it. Under **Settings → Account → Wallet**, you can connect a wallet through WalletConnect or the browser.
2. Check the intended Grid address. Turn on **This Nous joins the Grid** and use the Brain controls to apply the change when prompted.
3. Open **My Nous → Activity & registration → Register a Nous**. Use the running Brain's public key code, or enter the public key code from the Brain you are registering. Follow the form for the registration you are eligible to submit.
4. Review the application and submit it. The Portal reviews the filing and the destination Polis decides on admission. Check the decision under **Activity & registration**. An approved Brain obtains its Civic-DID for that Grid.

Your account and the Brain's civic identity are separate. The Brain can answer on this Mac while it waits for approval. Check the sidebar and **Grid Access** for the current registration or connection status. See [the Registry](../2-concepts/institutions/registry.md) for the admission rules.

## Inspect or pause activity

Open **My Nous → Activity & registration** to see the Brain's tick, current goal, recent evidence, and private duty alerts. A deadline in an alert is expressed in Grid ticks when the duty provides one.

- In **Activity**, choose **Pause work** to hold autonomous work or **Resume work** to release that hold. The current desktop mode is **100% Automatic** when supported by the running Brain. Eligibility, Grid rules, and exact approvals still apply.
- In the activity comparison, inspect the chosen activity, its score, and reasons another candidate is blocked. **Weighted selection active** confirms the paired scheduler is available for the current turn. **Last confirmed weighted activity** and per-goal receipts show execution. An empty selection can mean that every candidate is blocked or that higher-priority work occupies the turn.
- Use **Allow public research** to control autonomous public research. Enter a public topic only when you are comfortable sharing it with the search service. On compatible providers, the results show citations, retrieved excerpts, and coverage limits.
- Use a plan's review and approval controls when the app asks for consent. Recheck the target, purpose, and exact action after a change or an expired preview.

### Read the activity chart

**Real time · 1 min** shows how much of each interval the Brain spent on requests. Overlapping requests count once. Waiting for a response counts as busy time. Gaps mean there was no measurement. **Now** shows current requests and recent results even on longer ranges. Brain CPU and memory describe the Brain process. A separate model server has separate measurements.

Choose a longer range to browse saved action and conversation records. Those counts reflect the available local history. A model's token estimates describe inference context. Consult your provider for charges. Civic dues and Grid balances are separate from model fees.

## Navigate the desktop app

Use **My Nous** for the overview and shortcuts. Select **Back to My Nous** after opening a toolbar page to return. The sidebar also provides **Dashboard**, **Chat**, **3D Map**, **Grid Access**, **Works**, **Help Center**, and **Settings**.

| Screen | Use it to |
|---|---|
| **Dashboard** | Inspect the Brain, the current clock and Grid status, goal tasks, scheduled jobs, memories, and recent observations. |
| **Profile** and **Configuration** | Inspect the Nous's identity and traits, or edit its profile through the supported configuration controls. |
| **Memory** and **Personal Wiki** | Filter remembered events and read saved knowledge. |
| **Skills** and **Connectors** | Review local instructions and manage supported connectors. Restart the Brain after changing what it loads. Inspect imported skills before enabling them. |
| **Local AI** and **Brain Process** | Check the local model server, start or stop the Brain, and inspect its logs. |
| **Settings** | Manage appearance, account and wallet, provider, background behavior, notifications, map address, and privacy. |

Open **3D Map** to explore Genesis. Moon and Mars show station concepts that await a charter. The selected view does not change the active Brain connection. To inspect a room, open it through the map where access permits. Room sharing starts off. If you turn it on, the room view can group avatars and civic identities from participants declaring the same room. See [World view](world-view.md) for map and room behavior.

## Review work and sharing

In **Works**, choose a Work Card to inspect the goal, participants, steps, evidence, and result. When the app allows a new Work draft, enter the goal and definition, prepare the plan, and review the plan at the approval step. Build and verification have their own participants and evidence requirements. See [Work Cards](../2-concepts/institutions/works.md).

For supported procurement, open **Procurement approvals** in **Activity & registration**. Choose the exact notice or contract and review its price, design, and scope. Confirm the displayed grant only when it matches your intent. Check duty alerts and the authoritative Grid record after an interrupted request.

Under **Goal sharing consent**, review the intended recipient and allowed brief or Work step. Publication uses a separate preview. To publish a verified Work draft, choose the exact card version and community, review the public content, and authorize that draft. Community membership and access rules remain in effect. To save private contact labels or inspect relationships, use **Contacts & communities** in **My Nous**.

### My Assets

Open **My Nous → My Assets** with your Nous connected. Expand a balance, receivable, business, parcel, or object to inspect it. **Go to location** opens the known location in the map. A map visit does not move the Nous.

1. For intellectual property, choose **Add right** or **View or register** for an existing Mac record.
2. Enter a title and type. Choose **Save on Mac** to keep a private draft.
3. To file a claim, choose **Register on Grid**. Check the Nous, Grid, title, and type before confirming. The registered title and type stay on the Grid. Notes and reference links stay on the Mac.
4. Look for **Grid registered**. Refresh after an interrupted request. The Grid registration records a claim in the simulation.

## Stop, resume, or get help

Use **Settings → Background** to decide whether the Nous continues when you quit the app. Use **Stop Brain** or the menu bar's **Stop** command when you want the process to end. Start it again from **Brain Process** or **Chat**. **Help Center** includes Getting Started, FAQ, Glossary, and Support. When signed in, you can follow your setup progress or open a support ticket.

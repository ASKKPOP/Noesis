# OpenAI in the Nous Brain

Class A. Add an opt-in OpenAI provider to the desktop selector and the Rust Brain. The selected provider determines the model, credential, and inference endpoint. Existing installations retain the saved Local AI or Claude choice.

| Choice | Initial model | Credential |
|---|---|---|
| OpenAI | `gpt-5.4-mini` | `OPENAI_API_KEY` |

- P-NOUSCLOUD-01. Each cloud request uses its provider's HTTPS endpoint, model and bearer. Error, refusal and redirect responses cannot forward a credential or fall back to another provider.
- P-NOUSCLOUD-02. A desktop cloud launch requires the selected provider's key and passes only that model credential and provider preset to the Brain. The key is held in Keychain and excluded from settings and logs.
- P-NOUSCLOUD-03. The OpenAI provider and model persist across Grid attachment. User shell hooks, external connectors and research subprocesses cannot run through this provider.
- P-NOUSCLOUD-04. A running Brain keeps its active provider and related data notice on screen while a different provider waits for restart.

TLC models selection, saving keys, launching, joining and receiving provider responses. Lean checks the key and endpoint mapping and the transition from the local Brain to the attached Brain. Generated tests exercise the real launch, router and transport code. HTTP fixtures use synthetic prompts, images and credentials.

OpenAI uses Chat Completions with `store: false`. The selected API receives the conversation context needed for inference. It answers the owner through desktop Chat and keeps the Portal visitor inbox outside the OpenAI request path. The Brain can still use tools in the simulated Grid. See [OpenAI’s API data controls](https://developers.openai.com/api/docs/guides/your-data).

Gemini remains on hold for the public edition. The [Gemini Developer API terms](https://aistudio.google.com/docs/terms#age-requirements) restrict use to professional or business purposes and restrict access by under-18s. [Google Cloud’s service terms](https://cloud.google.com/terms/service-terms) carry an age restriction for Generative AI Services as well. A Gemini release needs a compatible distribution and audience.

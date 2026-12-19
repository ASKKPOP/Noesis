# Configured automatic Work draft boundary

Class A. `P-GOALWORKDRAFT-01` and `P-GOALWORKDRAFT-02` cover the publication and read boundaries.

Free-form model output for Define, Plan, Build, Test and the generic independent Verify review is retained in a private notebook row marked `work-draft`. It cannot advance a Work Card. Valid JSON, an actual read reference, and a source-verified quote establish shape and reference provenance; they cannot establish that a model's arbitrary prose is authorized for publication or that a requirement has been satisfied. Generic configured public submission remains pending a trusted publication workflow. Legacy Work behavior is retained. Typed Space/Battery/receipt actions retain their existing boundaries. Private drafts are stored under card ID/version/stage and cannot overwrite an owner-authored notebook row.

Configured model-driven evidence tools allow only exact, parameterless GET requests for clock, regions, zones, environments, EAIS and published Library entries. A catalog entry with a path variable is not exposed, and the actual caller rejects model-generated query arguments, path suffixes, request bodies and non-GET methods before dispatch. The independent review workflow discovers referenced entry IDs through the published Library collection before retrieving the exact published source; it compares the source hash and quotes, and saves the review privately. A fixed peer clock Work uses literal text and observed numeric evidence without model-generated data.

| Verification leg | Evidence |
| --- | --- |
| TLA+ | Two clean final TLC runs of `GoalWorkDraftBoundary`: 537,108 states generated, 4,134 distinct, depth 6, two mode/origin/validity changes, Boolean request flags. Removing publication guard violated `DraftPrivacy`. Existing `WorkSetup` model updated to private retention: two clean runs, 3,456 generated / 1,920 distinct, depth 3. |
| Lean | Two clean runs of `GoalWorkDraftBoundary`: `configured_model_draft_private`, `legacy_unchanged`, `configured_read_parameterless`; mutated publish predicate rejected. Two clean runs of updated `WorkSetup` proof. |
| Generated | `draft_boundary_properties` two properties, 10,000 cases each over ten seeds 921731–921740. Mutation allowing model publication shrank to `events = [(true, false)]`, retained in regression seed file; actual HTTP integration also rejected that mutation. |
| Integration | Grid Work parity suite 9/9, twice; 1,000 cases each in existing generated integration suites for seeds 921731 and 921732. Work library suite 31/31; independent review focused suite passed again. Public assertions inspect outgoing Grid HTTP and local draft rows. |

The abstract formal proof covers classification and the read fence, rather than the public provenance of a future executor. The actual HTTP integration tests cover the no-post outcome after arbitrary model replies and the no-read outcome for model-generated query strings. This change intentionally holds generic Work Cards pending independently authorized publication and semantic verification. It does not supply that authority or create a Work completion receipt.

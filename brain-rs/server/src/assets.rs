//! Read-only views scoped to the Brain's attached Grid. Null means unknown; [] is a successful empty read.
use crate::{brain::Brain, grid::GridLink, property::is_parcel_id};
use noesis_brain::property::civic_did_hash;
use serde_json::{json, Value};

async fn read(link: &GridLink, path: &str) -> Option<Value> {
    let (200..=299, body) = link.get_explorer_text(path).await? else {
        return None;
    };
    serde_json::from_str(&body).ok()
}

fn text(value: &Value) -> Option<&str> {
    value.as_str().filter(|s| !s.trim().is_empty())
}

fn amount(value: &Value) -> Option<&str> {
    text(value).filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
}

fn balance<'a>(result: &'a Option<Value>, did: &str, key: &str) -> Option<&'a str> {
    let row = result.as_ref()?;
    if row["civic_did"].as_str()? != did {
        return None;
    }
    amount(&row[key])
}

// P-ASSETS-01. Only the exact owner identifier in the authoritative field counts.
// Builder, visitor, seller and occupant information does not establish ownership.
fn owned<'a>(
    result: &'a Option<Value>,
    key: &str,
    field: &str,
    owner: &str,
) -> Option<Vec<&'a Value>> {
    if owner.is_empty() || owner.trim() != owner {
        return None;
    }
    let mut mine = vec![];
    for item in result.as_ref()?[key].as_array()? {
        if key == "parcels" {
            match item["status"].as_str()? {
                "available" if item.get(field)?.is_null() => continue,
                "owned" => (),
                _ => return None,
            }
        }
        if text(&item[field])? == owner {
            mine.push(item);
        }
    }
    Some(mine)
}

fn receivables(result: Option<Value>) -> Option<Vec<Value>> {
    result?["owed_to_me"]
        .as_array()?
        .iter()
        .map(|row| {
            let id = text(&row["iou_id"])?;
            let wei = amount(&row["amount_wei"])?;
            Some(json!({"iou_id":id,"amount_wei":wei}))
        })
        .collect()
}

async fn furnishings(link: &GridLink, id: &str) -> Option<Vec<Value>> {
    let body = read(link, &format!("/api/v1/civic/parcels/{id}/interior")).await?;
    if body["parcel_id"] != id {
        return None;
    }
    let mut items = vec![];
    for area in body["interior"]["areas"].as_array()? {
        let name = text(&area["name"])?;
        for item in area["objects"].as_array()? {
            let kind = text(&item["kind"])?;
            let class = text(&item["class"])?;
            items.push(json!({"area":name, "kind":kind, "class":class}));
        }
    }
    Some(items)
}

async fn parcels(link: &GridLink, did: &str) -> Option<Vec<Value>> {
    let body = read(link, "/api/v1/civic/parcels").await;
    // Use one timeout budget for all interiors. Slow room reads must not hide
    // the land, account and other independently available categories.
    let deadline = tokio::time::Instant::now() + crate::grid::REQUEST_TIMEOUT;
    let mut parcels = vec![];
    for p in owned(
        &body,
        "parcels",
        "owner_civic_did_hash",
        &civic_did_hash(did),
    )? {
        let id = text(&p["id"]).filter(|s| is_parcel_id(s))?;
        let (structure, items) = match p.get("structure")? {
            Value::Null => (Value::Null, Some(vec![])),
            s => {
                let kind = text(&s["type"])?;
                let visibility = text(&s["visibility"])?;
                (
                    json!({"type":kind,"visibility":visibility}),
                    tokio::time::timeout_at(deadline, furnishings(link, id))
                        .await
                        .ok()
                        .flatten(),
                )
            }
        };
        parcels.push(json!({
            "id":id, "crew_parcel":text(&p["crew_parcel"]), "zone":text(&p["zone"]),
            "zone_kind":text(&p["zone_kind"]), "zone_label":text(&p["zone_label"]),
            "ring":p["ring"].as_i64(), "sector":p["sector"].as_i64(), "level":p["level"].as_i64(),
            "condition":text(&p["condition"]), "structure":structure, "furnishings":items
        }));
    }
    Some(parcels)
}

fn objects(result: Option<Value>, did: &str) -> Option<Vec<Value>> {
    owned(&result,"objects","owner_did",did)?.into_iter().map(|o| {
        let id = text(&o["object_id"])?;
        Some(json!({"object_id":id,"function_type":text(&o["function_type"]), "zone":text(&o["zone"]), "status":text(&o["status"])}))
    }).collect()
}

fn shops(result: Option<Value>, did: &str) -> Option<Vec<Value>> {
    owned(&result, "shops", "ownerDid", did)?
        .into_iter()
        .map(|shop| {
            let name = text(&shop["name"])?;
            Some(json!({"name":name}))
        })
        .collect()
}

fn edges(result: Option<Value>) -> Option<Vec<Value>> {
    result?["edges"].as_array()?.iter().map(|edge| {
        let peer = text(&edge["counterparty_did"])?;
        let warmth = text(&edge["warmth_bucket"])?;
        let tick = edge["recency_tick"].as_u64()?;
        let hash = text(&edge["edge_hash"])?;
        Some(json!({"counterparty_did":peer,"warmth_bucket":warmth,"recency_tick":tick,"edge_hash":hash}))
    }).collect()
}

impl Brain {
    fn asset_owner(&self) -> Option<(&GridLink, &str)> {
        let link = self.grid.get()?;
        let did = link.tokens.civic_did();
        (!did.is_empty() && did.trim() == did).then_some((link, did))
    }

    pub(crate) async fn local_assets(&self) -> Value {
        let Some((link, did)) = self.asset_owner() else {
            return json!({"joined":false});
        };
        let (land, orbital, stores, account, credit, ious) = tokio::join!(
            parcels(link, did),
            read(link, "/api/v1/orbital/objects"),
            read(link, "/api/v1/economy/shops"),
            read(link, "/api/v1/civic/account"),
            read(link, "/api/v1/civic/credit"),
            read(link, "/api/v1/civic/ious")
        );
        json!({
            "joined":true, "grid_url":link.base_url, "civic_did":did,
            "parcels":land, "objects":objects(orbital,did), "shops":shops(stores,did),
            "balance_wei":balance(&account,did,"balance_wei"), "credit_balance":balance(&credit,did,"credit_balance"),
            "owed_to_me":receivables(ious)
        })
    }

    pub(crate) async fn local_relationships(&self) -> Value {
        let Some((link, did)) = self.asset_owner() else {
            return json!({"joined":false});
        };
        let ties = if noesis_brain::social_logic::is_nous_did(&self.did) {
            read(link, &format!("/api/v1/nous/{}/relationships", self.did)).await
        } else {
            None
        };
        json!({"joined":true,"grid_url":link.base_url,"civic_did":did,"edges":edges(ties)})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::{
        prelude::*,
        test_runner::{Config, RngSeed, TestRunner},
    };

    #[test]
    fn only_current_owner_and_never_false_empty() {
        // P-ASSETS-01. The model marks each record as mine, another owner's, or invalid.
        let strategy = (
            "[a-z0-9]{1,16}",
            0..5u8,
            prop::collection::vec(0..6u8, 0..12),
        );
        for seed in [161301, 161302] {
            eprintln!("P-ASSETS-01 seed {seed}");
            let mut runner = TestRunner::new(Config {
                cases: 1000,
                rng_seed: RngSeed::Fixed(seed),
                failure_persistence: None,
                ..Config::default()
            });
            runner.run(&strategy, |(suffix, mode, classes)| {
                let did = format!("did:civic:noesis:{suffix}");
                for (key, field, owner) in [("objects","owner_did",did.clone()), ("shops","ownerDid",did.clone()), ("parcels","owner_civic_did_hash",civic_did_hash(&did))] {
                    let mut selected = vec![];
                    let mut records = vec![];
                    for (id, class) in classes.iter().enumerate() {
                        let candidate = match class {
                            0 => { selected.push(id); json!(owner) }
                            1 => json!(format!("{owner}x")),
                            2 => json!(format!(" {owner}")),
                            3 => json!(format!("{owner} ")),
                            4 => json!(format!("other-{suffix}")),
                            _ => Value::Null,
                        };
                        records.push(json!({"id":id,(field):candidate,"status":"owned","builder_did":owner}));
                    }
                    let response = match mode {
                        0 => None,
                        1 => Some(json!({})),
                        2 => Some(json!({(key):false})),
                        _ => Some(json!({(key):records})),
                    };
                    let expected = (mode >= 3 && !classes.contains(&5)).then_some(selected);
                    let actual = owned(&response,key,field,&owner).map(|rows| rows.iter().map(|row| row["id"].as_u64().unwrap() as usize).collect::<Vec<_>>());
                    prop_assert_eq!(actual,expected);
                    prop_assert!(owned(&response,key,field,"").is_none());
                    let padded = format!(" {owner}"); prop_assert!(owned(&response,key,field,&padded).is_none());
                }
                Ok(())
            }).unwrap();
        }
    }

    // Minimal counterexample for inverted owner comparison, seed 161301.
    #[test]
    fn sole_owned_object_is_present() {
        let did = "did:civic:noesis:0";
        let body = json!({"objects":[{"owner_did":did,"object_id":"0"}]});
        let mine = objects(Some(body), did).unwrap();
        assert_eq!(mine.len(), 1);
        assert_eq!(mine[0]["object_id"], "0");
    }

    #[test]
    fn available_parcel_is_empty_and_damaged_items_are_unknown() {
        let vacant = Some(json!({"parcels":[{"status":"available","owner_civic_did_hash":null}]}));
        assert_eq!(
            owned(&vacant, "parcels", "owner_civic_did_hash", "me"),
            Some(vec![])
        );
        let invalid = Some(json!({"parcels":[{"status":"available","owner_civic_did_hash":"me"}]}));
        assert_eq!(
            owned(&invalid, "parcels", "owner_civic_did_hash", "me"),
            None
        );
        assert_eq!(
            objects(Some(json!({"objects":[{"owner_did":"me"}]})), "me"),
            None
        );
        assert_eq!(
            receivables(Some(
                json!({"owed_to_me":[{"iou_id":"one","amount_wei":"1.5"}]})
            )),
            None
        );
        assert_eq!(edges(Some(json!({"edges":[{}]}))), None);
    }
}

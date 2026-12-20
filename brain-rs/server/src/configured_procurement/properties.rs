//! Generated inputs exercise real projection, receipt matching and durable transition helpers.
use super::*;
use proptest::prelude::*;

const DID: &str = "did:noesis:nous:property";
const CIVIC: &str = "did:civic:noesis:genesis:nous:property";
const KEY: &str = "11111111-1111-4111-8111-111111111111";
const NOTICE: &str = "22222222-2222-4222-8222-222222222222";
const CONTRACT: &str = "33333333-3333-4333-8333-333333333333";
const FP: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 10_000,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}
fn sample_items() -> Vec<DesignItem> {
    serde_json::from_value(json!([{"kind":"door","pos":[0,1.1,-19.85],"size":[1,2.2,0.3]}]))
        .unwrap()
}
fn take() -> Action {
    Action::Take {
        target_id: NOTICE.into(),
        expected_notice_sha256: FP.into(),
        wage_wei: "100".into(),
        design_items: sample_items(),
    }
}
fn take_receipt() -> Json {
    json!({"receipt":{"operation_key":KEY,"action":"procurement_take","target_id":NOTICE,"civic_did":CIVIC,"notice_sha256":FP,"wage_wei":"100","contract_id":CONTRACT}})
}

proptest! {
    #![proptest_config(config())]
    // P-RUSTPROC-01: notice identity/hash, amount, parcel, open tick and own capacity are conjunctive.
    #[test]
    fn procurement_authority_generated(price in 0u128..1_000_000, budget in 0u128..1_000_000, elapsed in 0u64..200, mutation in 0u8..8, take_job in any::<bool>()) {
        let action = if take_job {Action::Take{target_id:NOTICE.into(),expected_notice_sha256:FP.into(),wage_wei:price.to_string(),design_items:sample_items()}} else {Action::Bid{target_id:NOTICE.into(),expected_notice_sha256:FP.into(),price_wei:price.to_string(),artifact_spec:"Public receipt".into()}};
        let mut observation=json!({"notice_sha256":FP,"lifetime_tick":elapsed,"notice":{"notice_id":NOTICE,"status":"open","budget_wei":budget.to_string(),"parcel_id":if take_job{json!("parcel")}else{Json::Null},"deadline_tick":100}});
        let mut mine=json!({"contracts":[]});
        match mutation {1=>observation["notice_sha256"]=json!("invalid"),2=>observation["notice"]["notice_id"]=json!(CONTRACT),3=>observation["notice"]["status"]=json!("closed"),4=>observation["notice"]["parcel_id"]=if take_job{Json::Null}else{json!("parcel")},5=>mine["contracts"]=json!([{"status":"active"}]),6=>mine["contracts"]=json!([{"status":"fired","parcel_id":"parcel"}]),_=>{}}
        let expected=elapsed<=100 && (mutation==0||mutation==7||!take_job&&matches!(mutation,5|6)) && price<=budget && (!take_job||price==budget&&price>0);
        prop_assert_eq!(action.valid() && matches!(eligibility(&action,Some(&observation),Some(&mine)),Eligibility::Ready(_)),expected);
    }
    // P-RUSTPROC-02: generated sequences of database reservations, receipt confirmations,
    // restarts (reload), and stale snapshots never create two child records or lose pending.
    #[test]
    fn procurement_durable_sequence_generated(steps in prop::collection::vec(0u8..7,1..20)) {
        let conn=Connection::open_in_memory().unwrap();table(&conn).unwrap();
        let a=take();conn.execute("INSERT INTO local_procurement_approvals (did,civic_did,operation_key,revision,action_json,state) VALUES (?,?,?,?,?,'ready')",params![DID,CIVIC,KEY,1,serde_json::to_string(&a).unwrap()]).unwrap();
        let original=load(&conn,DID,CIVIC).unwrap().remove(0);
        let mut state=0u8;
        let mut model_finished=false;
        for step in steps {
            match step {
                0|1=>{let actual=reserve(&conn,DID,&original,Some("100")).unwrap();prop_assert_eq!(actual,state==0);if actual{state=1;}},
                2|3=>{
                    let mut r=take_receipt();
                    if step==2 { r["receipt"]["wage_wei"]=json!("101"); }
                    if let Some(exact)=exact_receipt(&a,KEY,CIVIC,&r) {
                        let actual=finish(&conn,DID,CIVIC,&original,&exact,10).unwrap();
                        prop_assert_eq!(actual,state==1);
                        if actual { state=2; model_finished=true; }
                    }
                },
                4=>{let current=load(&conn,DID,CIVIC).unwrap();if state==1{prop_assert!(current.iter().any(|j|j.key==KEY&&j.pending()));}},
                5=>{let result:usize=conn.query_row("SELECT COUNT(*) FROM local_procurement_approvals WHERE state='complete'",[],|r|r.get(0)).unwrap();prop_assert_eq!(result,usize::from(model_finished));},
                _=>{prop_assert!(load(&conn,"another-member",CIVIC).unwrap().is_empty());},
            }
            let children=conn.query_row("SELECT COUNT(*) FROM local_procurement_approvals WHERE operation_key!=?",[KEY],|r|r.get::<_,usize>(0)).unwrap();prop_assert_eq!(children,usize::from(model_finished));
            if model_finished {
                let alert: String=conn.query_row("SELECT state FROM local_duty_alerts WHERE did=? AND operation='procurement_take'",[DID],|r|r.get(0)).unwrap(); prop_assert_eq!(alert,"recovered");
                let mut child=load(&conn,DID,CIVIC).unwrap().remove(0);
                prop_assert!(parent_binding(&conn,DID,CIVIC,&child).is_some());
                child.parent_key=Some(CONTRACT.into());
                prop_assert!(parent_binding(&conn,DID,CIVIC,&child).is_none());
            }
        }
    }
    // P-RUSTPROC-03: any mismatched immutable field prevents exact recovery and child advancement.
    #[test]
    fn procurement_receipt_binding_generated(mutation in 0u8..10, wrong in "[a-z0-9]{1,48}") {
        let mut v=take_receipt();let field=match mutation{1=>"operation_key",2=>"action",3=>"target_id",4=>"civic_did",5=>"notice_sha256",6=>"wage_wei",7=>"contract_id",_=>""};
        if !field.is_empty(){v["receipt"][field]=json!(format!("wrong-{wrong}"));}
        if mutation==8{v=Json::Null;}
        let r=exact_receipt(&take(),KEY,CIVIC,&v);
        prop_assert_eq!(r.is_some(),matches!(mutation,0|9));
        if let Some(receipt)=r{let child=child_action(&take(),&receipt).unwrap();prop_assert!(matches!(&child,Action::Design{expected_design_sha256:None,expected_returned_count:0,..}),"child not a first design");prop_assert_eq!(child.target(),CONTRACT);}
    }
}

#[test]
fn canonical_design_matches_node_wire_text() {
    let expected = hash(br#"[{"kind":"door","pos":[0,1.1,-19.85],"size":[1,2.2,0.3]}]"#);
    assert_eq!(design_hash(&sample_items()), Some(expected));
}

#[test]
fn mismatched_civic_receipt_cannot_recover() {
    let mut receipt = take_receipt();
    receipt["receipt"]["civic_did"] = json!("wrong-0");
    assert!(exact_receipt(&take(), KEY, CIVIC, &receipt).is_none());
}

#[test]
fn generic_catalog_cannot_supply_procurement_authority() {
    use noesis_brain::json::Value;
    for key in [
        "procurement_cas",
        "receipt_operation_key",
        "procurement_cas_version",
        "operation_key",
        "expected_notice_sha256",
        "expected_design_sha256",
        "expected_returned_count",
    ] {
        for (method, path) in [
            ("GET", "/api/v1/procurement/contracts/mine"),
            ("POST", "/api/v1/procurement/contracts/:contractId/built"),
        ] {
            let tool = vec![
                ("method".into(), Value::Str(method.into())),
                ("path".into(), Value::Str(path.into())),
            ];
            let args = Value::Object(vec![
                ("contractId".into(), Value::Str("fixture".into())),
                (key.into(), Value::Str("fixture".into())),
            ]);
            assert!(crate::grid_tools::relay_request(&tool, &args, 1).is_err());
        }
    }
}

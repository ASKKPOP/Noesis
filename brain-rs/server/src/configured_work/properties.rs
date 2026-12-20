//! Generated real projection, clock/evidence and durable receipt transition checks.
use super::readiness::{card, card_hash, grant, transition, DID, ID, KEY, ME, OTHER};
use super::*;
use proptest::prelude::*;
fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 10_000,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}
const ACTIONS: [Action; 10] = [
    Action::Create,
    Action::Answer,
    Action::Define,
    Action::Plan,
    Action::PlanApprove,
    Action::Build,
    Action::Test,
    Action::Verify,
    Action::Deploy,
    Action::Notice,
];
fn scoped(a: Action, c: &J) -> J {
    let op = match a {
        Action::Plan => "set_plan",
        Action::PlanApprove => "approve_plan",
        Action::Build => "complete_step",
        Action::Test => "record_check",
        Action::Notice => "announce",
        _ => a.name(),
    };
    let mut v = json!({"work_cas_version":1,"civic_did":ME,"kind":"nous","lifetime_tick":199,"work":c,"work_sha256":card_hash(c),"may":if matches!(a,Action::Plan|Action::PlanApprove){json!(["set_plan","approve_plan"])}else{json!([op])}});
    if c["goal"]
        .as_str()
        .unwrap()
        .starts_with("Check the Grid clock")
    {
        v["clock_binding"] = json!({"epoch":3,"started_at":123456,"lifetime_origin":100});
        v["clock_tick"] = json!(99);
    }
    v
}
fn receipt_value(g: &Grant, before: &J) -> J {
    let after = transition(g.action, &g.public_fields, before, 99);
    json!({"work_cas_version":1,"civic_did":ME,"receipt":{"operation_key":g.operation_key,"action":g.action.operation(),"work_id":ID,"civic_did":ME,"base_version":g.version,"base_work_sha256":g.expected_work_sha256,"request":g.public_fields,"result_version":after["version"],"result_work_sha256":card_hash(&after),"work":after}})
}
proptest! {
 #![proptest_config(config())]
 // P-RUSTWORK-01: exact identity/card/version/role and a typed public grant are conjunctive.
 #[test]
 fn work_authority_generated(a in 0usize..10,m in 0u8..11,wrong in "[a-z0-9]{1,18}"){
    let action=ACTIONS[a];let c=card(action);let mut g=grant(action,&c,7);let mut d=scoped(action,&c);
    match m {1=>g.public_fields["private"]=json!(wrong),2=>g.version=Some(8),3=>g.expected_work_sha256=Some("f".repeat(64)),4=>d["civic_did"]=json!(OTHER),5=>d["kind"]=json!("person"),6=>d["work_sha256"]=json!("e".repeat(64)),7=>d["may"]=json!([]),8=>g.operation_key="bad".into(),9=>d["work"]["builder"]=json!("did:civic:noesis:genesis:nous:mutant"),_=>{}}
    if action==Action::Create {prop_assert_eq!(g.valid(false),!matches!(m,1|2|3|8));}
    else {let parsed:Detail=serde_json::from_value(d).unwrap();let allowed=parsed.valid(ME,"genesis",ID)&&parsed.eligible(&g,ME);prop_assert_eq!(allowed,m==0||m==10);}
 }
 // P-RUSTWORK-02: bound current boot, lifetime origin and monotonic public evidence.
 #[test]
 fn work_clock_evidence_generated(a in 0usize..4, observed_tick in 85u64..106, mutation in 0u8..8){
    let action=[Action::Build,Action::Test,Action::Verify,Action::Deploy][a];let c=card(action);let mut d=scoped(action,&c);let mut observed=json!({"epoch":3,"startedAt":123456,"tick":observed_tick});
    match mutation{1=>d["clock_binding"]["lifetime_origin"]=json!(101),2=>observed["startedAt"]=json!(123457),3=>observed["epoch"]=json!(4),4=>{d.as_object_mut().unwrap().remove("clock_binding");d.as_object_mut().unwrap().remove("clock_tick");},5=>d["clock_binding"]["epoch"]=json!(4),6=>d["clock_tick"]=json!(1000),_=>{}}
    let parsed:Detail=serde_json::from_value(d).unwrap();let body=parsed.valid(ME,"genesis",ID).then(||parsed.clock_body(action,&observed)).flatten();let expected=matches!(mutation,0|7)&&observed_tick>=99&&(action!=Action::Build||observed_tick<=100);prop_assert_eq!(body.is_some(),expected);
 }
 // P-RUSTWORK-03: exact immutable receipt proves the complete expected transition.
 #[test]
 fn work_receipt_binding_generated(a in 0usize..10,m in 0u8..12,noise in "[a-z0-9]{1,20}"){
    let action=ACTIONS[a];let c=card(action);let g=grant(action,&c,7);let mut v=receipt_value(&g,&c);
    match m{1=>v["receipt"]["operation_key"]=json!("wrong"),2=>v["receipt"]["action"]=json!("wrong"),3=>v["receipt"]["civic_did"]=json!(OTHER),4=>v["receipt"]["result_version"]=json!(999),5=>v["receipt"]["request"]["extra"]=json!(noise),6=>v["receipt"]["base_work_sha256"]=json!("a".repeat(64)),7=>v["receipt"]["work"]["goal"]=json!("Different goal"),8=>v["receipt"]["result_work_sha256"]=json!("a".repeat(64)),9=>v["civic_did"]=json!(OTHER),10=>v["work_cas_version"]=json!(2),_=>{}}
    let before=serde_json::from_value::<Card>(c).unwrap();let result=receipt(&g,(action!=Action::Create).then_some(&before),ME,"genesis",&v.to_string(),None);prop_assert_eq!(result.is_some(),m==0||m==11);
 }
 // P-RUSTWORK-03: stateful generated sequences exercise durable reservation, hold and receipt recovery.
 #[test]
 fn work_journal_generated(steps in prop::collection::vec(0u8..7,1..15)){
    let c=Connection::open_in_memory().unwrap();let before=card(Action::Create);let g=grant(Action::Create,&before,7);prop_assert!(authorize(&c,&g,ME,"genesis",false).unwrap());let exact=receipt_value(&g,&before).to_string();let mut state=0u8;
    for step in steps {
        let current=load(&c,DID).unwrap();
        if let Some(job)=current {
            match step{0|1=>{let reserved=reserve(&c,&job,None,None).unwrap();prop_assert_eq!(reserved,state==0||state==1);if reserved{state=1;}},2=>{if state==1{prop_assert!(change(&c,&job,"sent","sent_hold").unwrap());state=2;}},3=>{let mut bad=receipt_value(&g,&before);bad["receipt"]["civic_did"]=json!(OTHER);prop_assert!(receipt(&g,None,ME,"genesis",&bad.to_string(),None).is_none());},4=>{if state==1||state==2{prop_assert!(receipt(&g,None,ME,"genesis",&exact,None).is_some());prop_assert!(finish(&c,&job,&exact,None,10).unwrap());state=3;}},5=>{prop_assert!(!authorize(&c,&g,ME,"genesis",false).unwrap());},_=>{prop_assert_eq!(job.phase,match state{0=>"ready",1=>"sent",_=>"sent_hold"});}}
        }else{prop_assert_eq!(state,3);prop_assert!(!authorize(&c,&g,ME,"genesis",false).unwrap());}
        let done:usize=c.query_row("SELECT COUNT(*) FROM local_work_approvals WHERE phase='done'",[],|r|r.get(0)).unwrap();prop_assert_eq!(done,usize::from(state==3));
    }
 }
}

#[test]
fn owner_public_fields_reject_duplicate_json() {
    let raw = format!(
        r#"{{"did":"{DID}","revision":7,"operation_key":"{KEY}","action":"create","work_id":null,"version":null,"expected_work_sha256":null,"public_fields":{{"goal":"one","goal":"two","for_whom":"Grid","builder":"{ME}"}}}}"#
    );
    assert!(serde_json::from_str::<Grant>(&raw).is_err());
}

#[test]
fn create_receipt_rejects_wrong_civic_did() {
    let before = card(Action::Create);
    let grant = grant(Action::Create, &before, 7);
    let mut response = receipt_value(&grant, &before);
    response["receipt"]["civic_did"] = json!(OTHER);
    assert!(receipt(&grant, None, ME, "genesis", &response.to_string(), None).is_none());
}

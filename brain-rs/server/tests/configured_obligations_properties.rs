//! P-GOALPAY-01/02, generated candidate, request, receipt, and repeated fresh-read conformance.
use noesis_brain_server::obligations::{
    select_configured_obligation, AuthenticatedResponse, Candidate, DueMethod, Payment, Responses,
};
use proptest::{
    prelude::*,
    test_runner::{Config, RngAlgorithm, TestRng, TestRunner},
};
use serde_json::{json, Value};
const ME: &str = "did:civic:noesis:genesis:nous:owner";
const OTHER: &str = "did:civic:noesis:genesis:nous:other";
const DUE: &str = "823b1e76-1830-487b-8cdd-000000000001";

fn runner(name: &str) -> TestRunner {
    let seed = std::env::var("PBT_SEED")
        .ok()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(173);
    let cases = std::env::var("PBT_CASES")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .unwrap_or(10000);
    eprintln!("{name}: cases={cases} seed={seed}");
    let mut bytes = [0; 32];
    bytes[..8].copy_from_slice(&seed.to_le_bytes());
    TestRunner::new_with_rng(
        Config {
            cases,
            failure_persistence: None,
            ..Config::default()
        },
        TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
    )
}

struct Snapshot {
    account: Value,
    credit: Value,
    dues: Value,
    ious: Value,
}
impl Snapshot {
    fn new(
        balances: (u64, u64),
        assessed: (u64, u64),
        window: (u64, u64),
        status: u8,
        iou: bool,
        standing: bool,
    ) -> Self {
        let (wei, labor) = balances;
        let (amount, credit) = assessed;
        let (time, deadline) = window;
        let due = json!({"due_id": DUE, "period":"first", "amount_wei": amount.to_string(), "amount_credit": credit.to_string(),
            "status": (["assessed", "paid", "delinquent"][status as usize]), "paid_in": if status == 1 { Some("wei") } else { None }, "due_tick": deadline});
        let debts = if iou {
            vec![
                json!({"iou_id":"iou:1", "counterparty_civic_did": OTHER, "amount_wei":amount, "created_tick":1}),
            ]
        } else {
            vec![]
        };
        Self {
            account: json!({"civic_did":ME,"balance_wei":wei.to_string()}),
            credit: json!({"civic_did":ME,"credit_balance":labor.to_string()}),
            dues: json!({"dues":[due], "count":1, "standing":if standing {"met"} else {"denied"}, "obligation_cas_version":1,"lifetime_tick":time,"civic_did":ME}),
            ious: json!({"i_owe":debts, "owed_to_me":[], "obligation_cas_version":1,"civic_did":ME}),
        }
    }
    fn select(&self) -> Result<Option<Payment>, noesis_brain_server::obligations::InvalidSnapshot> {
        fn auth(body: &str) -> AuthenticatedResponse<'_> {
            AuthenticatedResponse {
                civic_did: ME,
                status: 200,
                body,
            }
        }
        select_configured_obligation(
            ME,
            Responses {
                account: auth(&self.account.to_string()),
                credit: auth(&self.credit.to_string()),
                dues: auth(&self.dues.to_string()),
                ious: auth(&self.ious.to_string()),
            },
        )
    }
}

#[test]
fn p_goalpay_01_fresh_funded_eligible_own_obligations_only() {
    runner("P-GOALPAY-01")
        .run(
            &(
                0u64..1000,
                0u64..1000,
                1u64..1000,
                1u64..1000,
                0u64..200,
                0u64..200,
                0u8..3,
                any::<bool>(),
                any::<bool>(),
                0u8..7,
            ),
            |(wei, labor, amount, credit, time, deadline, status, iou, standing, fault)| {
                let mut s = Snapshot::new(
                    (wei, labor), (amount, credit), (time, deadline), status, iou, standing,
                );
                match fault {
                    1 => s.dues["obligation_cas_version"] = json!(2),
                    2 => s.dues["civic_did"] = json!(OTHER),
                    3 => s.ious["civic_did"] = json!(OTHER),
                    4 => s.ious["obligation_cas_version"] = json!(null),
                    5 => s.dues["lifetime_tick"] = json!(null),
                    6 => s.account["civic_did"] = json!(OTHER),
                    _ => {}
                }
                let result = s.select();
                if fault != 0 {
                    prop_assert!(result.is_err());
                    return Ok(());
                }
                let candidate = result.unwrap().map(|p| p.candidate().clone());
                if status == 0 && time <= deadline && (amount <= wei || credit <= labor) {
                    let Some(Candidate::Due {
                        id,
                        method,
                        amount: paid,
                    }) = candidate
                    else {
                        return Err(TestCaseError::fail("eligible due ignored"));
                    };
                    prop_assert_eq!(id, DUE);
                    let preferred = if credit <= labor {
                        DueMethod::Labor
                    } else {
                        DueMethod::Wei
                    };
                    prop_assert_eq!(method, preferred);
                    prop_assert_eq!(
                        paid.decimal(),
                        if preferred == DueMethod::Labor {
                            credit.to_string()
                        } else {
                            amount.to_string()
                        }
                    );
                } else if iou && standing && amount <= wei {
                    let Some(Candidate::Iou { id, amount: paid }) = candidate else {
                        return Err(TestCaseError::fail("eligible IOU ignored"));
                    };
                    prop_assert_eq!(id, "iou:1");
                    prop_assert_eq!(paid.decimal(), amount.to_string());
                } else {
                    prop_assert!(candidate.is_none());
                }
                Ok(())
            },
        )
        .unwrap();
}

#[test]
fn p_goalpay_02_exact_receipt_and_stateful_reread() {
    runner("P-GOALPAY-02").run(&(1u64..1000,any::<bool>(),proptest::collection::vec((0u8..8,any::<bool>()),1..10)), |(amount,iou,steps)| {
        let mut snapshot=Snapshot::new((amount,0),(amount,1),(0,1),if iou {1} else {0},iou,true);
        let mut debits=0;
        for (fault, settled) in steps {
            let Some(payment)=snapshot.select().unwrap() else { prop_assert_eq!(debits,1); continue; };
            let request=payment.request(ME);
            prop_assert_eq!(request.method,"POST");
            prop_assert_eq!(request.path,if iou {"/api/v1/civic/ious/iou%3A1/pay".into()} else {format!("/api/v1/civic/dues/{DUE}/pay")});
            let mut receipt=if iou {json!({"paid":true,"iou_id":"iou:1","amount_wei":amount,"obligation_cas_version":1,"civic_did":ME,"counterparty_civic_did":OTHER})} else {json!({"ok":true,"paid_in":"wei","due_id":DUE,"amount":amount.to_string(),"obligation_cas_version":1,"civic_did":ME})};
            let mut status=200;
            match fault {1=>receipt["obligation_cas_version"]=json!(2),2=>receipt["civic_did"]=json!(OTHER),3=>receipt[if iou {"amount_wei"} else {"amount"}]=json!(amount+1),4=>receipt[if iou {"iou_id"} else {"due_id"}]=json!("different"),5=>receipt[if iou {"counterparty_civic_did"} else {"paid_in"}]=json!(ME),6=>status=409,7=>receipt["extra"]=json!(true),_=>{}}
            prop_assert_eq!(payment.acknowledged(ME,status,&receipt.to_string()),fault==0);
            // The next cycle observes the server's actual state, even if its receipt was lost.
            if settled || fault==0 {
                debits+=1;
                snapshot.account["balance_wei"]=json!("0");
                if iou {snapshot.ious["i_owe"]=json!([])} else {snapshot.dues["dues"][0]["status"]=json!("paid");snapshot.dues["dues"][0]["paid_in"]=json!("wei");}
            }
            prop_assert!(debits<=1);
        }
        Ok(())
    }).unwrap();
}

/// Seed 173 counterexample when the deadline comparison was deliberately removed.
#[test]
fn expired_assessed_due_is_not_authorized_even_when_funded() {
    let snapshot = Snapshot::new((246, 0), (1, 1), (84, 0), 0, false, false);
    assert!(snapshot.select().unwrap().is_none());
}

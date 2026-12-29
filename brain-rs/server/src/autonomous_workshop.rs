//! P-AWORK-01. A paired turn can propose candidates, never select or execute them.
use crate::{
    activity_grid_candidates as physics, activity_movement_candidates as movement, brain::Brain,
    grid::GridLink, grid_tools::GridCaller, llm::Options, stage0_release::ActiveStage0,
    workshop_policy as policy,
};
use serde_json::{json, Value};
use std::sync::Arc;

fn operation_id() -> Option<String> {
    let s = crate::social::nonce().ok()?;
    let variant = (s.as_bytes()[16] as char).to_digit(16)? & 3 | 8;
    Some(format!(
        "{}-{}-4{}-{:x}{}-{}",
        &s[..8],
        &s[8..12],
        &s[13..16],
        variant,
        &s[17..20],
        &s[20..]
    ))
}

fn design(text: &str, targets: &[String]) -> Option<Value> {
    let plan = physics::strict(text)?;
    let spec = &plan["spec"];
    if !physics::fields(
        &plan,
        &[
            "title",
            "purpose",
            "layout",
            "spec",
            "target",
            "arrival_window_ticks",
        ],
    ) || !targets.iter().any(|t| plan["target"] == *t)
        || !(1..=64).contains(&plan["arrival_window_ticks"].as_u64()?)
        || !physics::fields(spec, &physics::SPEC_KEYS)
    {
        return None;
    }
    for key in ["title", "purpose", "layout"] {
        let s = plan[key].as_str()?;
        if s.trim().is_empty() || s.len() > 2048 {
            return None;
        }
    }
    for key in physics::SPEC_KEYS {
        let n = spec[key].as_f64()?;
        if !(0.0..=1_000_000_000.0).contains(&n) || (key == "mass_kg" && n == 0.0) {
            return None;
        }
    }
    // P-HARDPHYS-01. Require demanding work on both budgets. Grid judges overloads.
    for (load, capacity) in [
        ("consumption_W", "generation_W"),
        ("dissipated_W", "radiated_W"),
    ] {
        let available = spec[capacity].as_f64()?;
        if available <= 0.0 || 10.0 * spec[load].as_f64()? < 9.0 * available {
            return None;
        }
    }
    Some(plan)
}

// Receipt identifiers and private design text never enter the model request.
fn lesson(f: &Value) -> Option<String> {
    if f.is_null() {
        return Some(String::new());
    }
    let mut text = String::from(" Your last rejected autonomous check had these violations:");
    for issue in f["violations"].as_array()? {
        let name = issue.as_str()?;
        let (demand, capacity) = match name {
            "structural" => ("load_N", "yield_N"),
            "thermal" => ("dissipated_W", "radiated_W"),
            "power" => ("consumption_W", "generation_W"),
            "energy" => ("energyOut_J", "energyIn_J"),
            "mass" => ("massOut_kg", "massIn_kg"),
            "orbital" => {
                text.push_str(&format!(
                    " orbital: altitude_km={} was rejected. Choose a stable Earth orbit.",
                    f["spec"]["altitude_km"].as_number()?
                ));
                continue;
            }
            "dimensional" => {
                text.push_str(" dimensional: check all units and required numeric fields.");
                continue;
            }
            _ => return None,
        };
        text.push_str(&format!(" {name}: {demand}={} exceeded {capacity}={}. Redesign to keep {capacity} at least as large as {demand}.",
            f["spec"][demand].as_number()?,f["spec"][capacity].as_number()?));
    }
    text.push_str(" In layout, briefly explain the equipment or operating change that addresses each failure. Choose your own new budgets.");
    Some(text)
}

fn route(review: &Value) -> bool {
    let p = &review["observation"]["projection"];
    p["eligible"] == true
        && p["hidden"] == false
        && p["travel_budget_ticks"] == 1
        && p["cost_wei"] == "0"
}

impl Brain {
    pub(crate) async fn plan_workshop(
        &self,
        link: &Arc<GridLink>,
        revision: u64,
        tick: i64,
        activation: &ActiveStage0,
    ) -> Option<()> {
        let round = policy::next(
            &self.lock_ledger(),
            &self.did,
            &self.grid_name,
            revision,
            tick as u64,
        )?;
        let [a, b] = round.targets.as_slice() else {
            return None;
        };
        let caller = link.restricted_caller()?;
        let civic = caller.tokens.civic_did();
        if round.endpoint != link.base_url || round.civic != civic {
            return None;
        }
        let move_id = operation_id()?;
        let check_id = operation_id()?;
        let (first, second, m, p, feedback) = tokio::join!(
            self.movement_review("act_move", a),
            self.movement_review("act_move", b),
            caller.call(movement::read(Some(&move_id), None)),
            caller.call(physics::read(Some(&check_id))),
            self.workshop_feedback(&round)
        );
        let (404, mt) = m.ok()? else { return None };
        let (404, pt) = p.ok()? else { return None };
        if physics::strict(&mt)? != json!({"error":"movement_receipt_not_found"})
            || physics::strict(&pt)? != json!({"error":"physics_receipt_not_found"})
        {
            return None;
        }
        let targets: Vec<_> = [first, second]
            .into_iter()
            .flatten()
            .filter(route)
            .filter_map(|r| {
                r["observation"]["projection"]["target"]
                    .as_str()
                    .map(String::from)
            })
            .collect();
        if targets.is_empty() {
            return None;
        }

        let feedback = feedback?;
        let mut prompt = format!(
            "Choose one useful original orbital Workshop design for {} at Grid turn {}. \
             Choose its purpose and equipment yourself. Plan a related trip to one of {}. \
             Each trip takes one Grid tick. Choose a realistic arrival window based on need. \
             Return only a compact JSON object with nonempty strings title, purpose, layout \
             (equipment and arrangement), target (one exact destination), an integer \
             arrival_window_ticks (1 to 64) and an object spec. Use exactly these keys in \
             spec with finite nonnegative numeric engineering budgets up to 1 billion: {}. \
             Use positive mass, consistent units and a one second energy interval. Numeric \
             specifications and movement are public. Do not claim construction or results. \
             Check massOut_kg <= massIn_kg, energyOut_J <= energyIn_J, load_N <= yield_N, \
             dissipated_W <= radiated_W, consumption_W <= generation_W and Earth-orbit \
             altitude_km >= 160. Design for simultaneous peak operation of useful equipment. \
             Use positive generation_W and radiated_W. Target consumption_W at 90-95% of \
             generation_W and dissipated_W at 90-95% of radiated_W at the same instant. \
             Both must reach at least 90%. Keep realistic reserves and explain the peak \
             workload in layout.",
            round.env,
            tick,
            serde_json::to_string(&targets).ok()?,
            physics::SPEC_KEYS.join(", ")
        );
        prompt.push_str(&lesson(&feedback)?);
        let current = || {
            self.autonomy.current(revision)
                && self.grid.get().is_some_and(|g| Arc::ptr_eq(g, link))
                && self.lock_mind().last_tick_seen == Some(tick)
        };
        if !activation.with_current(|| {
            current() && policy::attempt(&self.lock_ledger(), &self.did, &round, tick as u64)
        })? {
            return None;
        }
        let options = Options {
            json_mode: true,
            think: Some(false),
            max_tokens: 1024,
            ..Default::default()
        };
        // One generation on the selected adapter per attempt. No model fallback,
        // conversation, personal context or tools are supplied to the model.
        let router = self.automatic_router();
        let reply = {
            let span = router
                .usage
                .activity
                .begin(crate::activity::Kind::Inference);
            let result = router.primary.generate(&prompt, &options).await.ok()?;
            span.reply(&result.usage);
            router.usage.record(&result.usage);
            result
        };
        let noesis_brain::json::Value::Str(text) = reply.text else {
            return None;
        };
        let mut plan = design(&text, &targets)?;
        if !feedback.is_null() {
            // Attach only after strict parsing so the model cannot invent evidence.
            plan["physics_feedback"] = feedback;
        }
        let target = plan["target"].as_str()?;
        let (mv, pv) = tokio::join!(
            self.movement_review("act_move", target),
            self.physics_review()
        );
        let pair = Pair {
            plan,
            movement: mv?,
            physics: pv?,
            move_id,
            check_id,
        };
        activation.with_current(|| {
            if !current() {
                return None;
            }
            let goals = self.lock_telos();
            pair.store(
                &self.lock_ledger(),
                &goals,
                &self.did,
                &self.grid_name,
                &round,
                tick as u64,
            )
        })?
    }
}

struct Pair {
    plan: Value,
    movement: Value,
    physics: Value,
    move_id: String,
    check_id: String,
}

impl Pair {
    fn store(
        self,
        c: &rusqlite::Connection,
        goals: &noesis_brain::telos::TelosManager,
        did: &str,
        grid: &str,
        round: &policy::Round,
        tick: u64,
    ) -> Option<()> {
        let Self {
            plan,
            movement: mv,
            physics: pv,
            move_id,
            check_id,
        } = self;
        let target = plan["target"].as_str()?;
        let revision = round.revision;
        if !route(&mv) || mv["policy_revision"] != revision || pv["policy_revision"] != revision {
            return None;
        }
        let m = &mv["observation"];
        let p = &pv["observation"];
        let by = m["lifetime_tick"]
            .as_u64()?
            .checked_add(plan["arrival_window_ticks"].as_u64()?)?;
        let env = p["environments"]
            .as_array()?
            .iter()
            .find(|e| e["environment"]["name"] == round.env)?;
        let common = json!({"did":did,"policy_revision":revision,"goal_id":round.goal_id,"goal_revision":round.goal_revision,"task_id":round.task_id,"relevance":10_000});
        let mut mg = json!({"plan_id":move_id,"action":"act_move","target":target,"expected_projection_sha256":m["projection_sha256"],"move_budget":round.move_budget,"travel_tick_budget":round.travel_tick_budget,"visibility_consent":true,"arrive_by_lifetime_tick":by});
        let mut pg = json!({"plan_id":check_id,"env":round.env,"spec":plan["spec"],"expected_environment_sha256":env["environment_sha256"],"check_budget":round.check_budget,"public_spec":true});
        for grant in [&mut mg, &mut pg] {
            grant.as_object_mut()?.extend(common.as_object()?.clone());
        }
        let move_grant = movement::parse_grant(mg.to_string().as_bytes())?;
        let check_grant = physics::parse_grant(pg.to_string().as_bytes())?;
        let tx = c.unchecked_transaction().ok()?;
        if !policy::record(&tx, did, round, tick, &plan, &mg, &pg).ok()?
            || !movement::register_in(
                &tx,
                grid,
                &round.civic,
                &round.endpoint,
                goals,
                &move_grant,
                m,
            )
            .ok()?
            || !physics::register_in(
                &tx,
                grid,
                &round.civic,
                &round.endpoint,
                goals,
                &check_grant,
                p,
            )
            .ok()?
        {
            return None;
        }
        tx.commit().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    // P-HARDPHYS-01. Both demands must reach 90%. Grid judges overloads.
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn simultaneous_peak_load(
            power in prop_oneof![Just(0u64), 1u64..100_000_000],
            cooling in prop_oneof![Just(0u64), 1u64..100_000_000],
            electric_pct in prop_oneof![Just(89u64), Just(90), Just(101), 0u64..=150],
            thermal_pct in prop_oneof![Just(89u64), Just(90), Just(101), 0u64..=150],
        ) {
            let mut spec = Value::Object(Default::default());
            for key in physics::SPEC_KEYS { spec[key] = json!(1); }
            spec["generation_W"] = json!(power);
            spec["radiated_W"] = json!(cooling);
            spec["consumption_W"] = json!((power * electric_pct) as f64 / 100.0);
            spec["dissipated_W"] = json!((cooling * thermal_pct) as f64 / 100.0);
            let plan = json!({"title":"a","purpose":"b","layout":"c","spec":spec,
                "target":"market","arrival_window_ticks":1});
            prop_assert_eq!(design(&plan.to_string(), &["market".to_owned()]).is_some(),
                power > 0 && cooling > 0 && electric_pct >= 90 && thermal_pct >= 90);
        }
    }

    // P-PHYSLEARN-01. Feedback contains only public engineering facts.
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn public_failure_feedback(load in 2u64..1_000_000, nonce in any::<u64>()) {
            let private=format!("private-{nonce}");
            let f=json!({"source_id":private,"tick":nonce,"spec":{"load_N":load,"yield_N":1},"violations":["structural"]});
            let text = lesson(&f).unwrap();
            prop_assert!(text.contains("structural") && text.contains(&load.to_string()));
            prop_assert!(!text.contains(&private) && !text.contains("source_id") && !text.contains("tick"));
            prop_assert_eq!(lesson(&Value::Null).unwrap(),"");
        }
    }

    // P-AWORK-01. The model supplies the design, never the approval scope.
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn generated_workshop_boundaries(
            number in prop_oneof![Just(-1i64),Just(0i64),Just(1_000_000_001i64),Just(1_000_000_000i64),1i64..1_000_000_000],
            delay in prop_oneof![Just(0u64),Just(1u64),Just(64u64),Just(65u64),2u64..64], extra in any::<bool>(),
            selected in any::<bool>(), key in 0usize..physics::SPEC_KEYS.len(),
        ) {
            prop_assert!(physics::uuid(&operation_id().unwrap()));
            let mut spec = Value::Object(Default::default());
            for k in physics::SPEC_KEYS {spec[k] = json!(number);}
            let mut plan=json!({"title":"a","purpose":"b","layout":"c","spec":spec,
                "target":if selected {"market"} else {"other"}, "arrival_window_ticks":delay});
            if extra {plan["spec"][physics::SPEC_KEYS[key]]=json!("not a number");}
            let allowed = vec!["market".to_owned()];
            prop_assert_eq!(design(&plan.to_string(), &allowed).is_some(),
                selected && number > 0 && number <= 1_000_000_000 && (1..=64).contains(&delay) && !extra);
            plan["check_budget"]=json!(100);
            prop_assert!(design(&plan.to_string(), &allowed).is_none());
        }
    }

    // P-AWORK-01. A rejected second grant must leave neither plan nor spending behind.
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn paired_registration(eligible in any::<bool>(), hidden in any::<bool>(), delay in 1u64..=64,
            mass in 1u64..1_000_000) {
            use noesis_brain::telos::{GoalType,GoalDomain,TelosManager};
            let c=rusqlite::Connection::open_in_memory().unwrap();
            c.execute_batch(crate::schema::LEDGER_SCHEMA).unwrap();
            crate::activity_comparison::snapshot(&c,"d").unwrap();
            c.execute_batch(policy::SCHEMA).unwrap();
            let mut goals=TelosManager::default();
            let goal=goals.add_goal("orbital station",GoalType::LongTerm,0.8,GoalDomain::General,0);
            c.execute("INSERT INTO goal_tasks(goal_key,description,status) VALUES (?,'plan','pending')",[&goal.id]).unwrap();
            c.execute("INSERT INTO workshop_policy(did,policy_id,grid,revision,goal,goal_revision,task,cap,endpoint,civic) VALUES('d','p','genesis',1,?,?,?,1,'grid','civic')",rusqlite::params![goal.id,goal.revision,c.last_insert_rowid()]).unwrap();
            let round=policy::next(&c,"d","genesis",1,2).unwrap();
            prop_assert!(policy::attempt(&c,"d",&round,2));
            let mut spec=json!({});
            for key in physics::SPEC_KEYS {spec[key]=json!(mass);}
            let plan=json!({"title":"station","purpose":"repair","layout":"bench","target":"market","arrival_window_ticks":delay,"spec":spec});
            let id=operation_id().unwrap();
            let pair=Pair {
                plan:design(&plan.to_string(),&round.targets).unwrap(),
                movement:json!({"policy_revision":1,"observation":{"projection":{"eligible":true,"hidden":hidden,"target":"market","action":"act_move","travel_budget_ticks":1,"cost_wei":"0"},"clock_tick":2,"lifetime_tick":42,"projection_sha256":"a".repeat(64)}}),
                physics:json!({"policy_revision":1,"observation":{"eligible":eligible,"environments":[{"environment":{"name":"Earth-orbit"},"environment_sha256":"b".repeat(64)}],"lifetime_tick":42}}),
                move_id:id.clone(),check_id:operation_id().unwrap(),
            };
            let valid=eligible&&!hidden;
            prop_assert_eq!(pair.store(&c,&goals,"d","genesis",&round,2).is_some(),valid);
            prop_assert_eq!(policy::active(&c,"d"),valid);
            prop_assert_eq!(policy::next(&c,"d","genesis",1,3).is_none(),valid);
            if valid {
                let grant:String=c.query_row("SELECT grant_json FROM activity_movement_plans WHERE plan_id=?",[id],|r|r.get(0)).unwrap();
                prop_assert_eq!(physics::strict(&grant).unwrap()["arrive_by_lifetime_tick"].as_u64(),Some(42+delay));
            }
        }
    }
}

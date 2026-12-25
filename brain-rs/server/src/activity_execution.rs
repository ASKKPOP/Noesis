//! Trusted paired scheduler. Each configured turn obtains a fresh measured release
//! and live authenticated Grid proof before executing the exact weighted choice.
use crate::{activity_comparison, brain::Brain, stage0_release::{activate_current_stage0, ActiveStage0}};
use std::{path::PathBuf, sync::{Arc, atomic::{AtomicBool,Ordering}}};

struct Inflight<'a>(&'a AtomicBool);
impl Drop for Inflight<'_> {fn drop(&mut self){self.0.store(false,Ordering::SeqCst);}}

impl Brain {
    pub(crate) fn stage0_verified(&self) -> bool {
        let verified=self.stage0_verified_tick.load(Ordering::SeqCst);
        verified>=0 && self.lock_mind().last_tick_seen==Some(verified) && self.autonomy.started().is_some()
            && self.stage0_active_receipt.lock().ok().and_then(|mark|mark.clone()).is_some_and(|mark|mark.with_current(||true)==Some(true))
    }

    pub(crate) fn start_weighted_activity(self: &Arc<Self>, tick: i64) -> Option<tokio::task::JoinHandle<()>> {
        let state=PathBuf::from(std::env::var_os("NOESIS_STAGE0_STATE_FILE")?);
        if !state.is_absolute() || self.data_dir.is_none() || !self.autonomy.configured() || tick<0 {return None;}
        let link=self.grid.get()?.clone();
        let revision=self.autonomy.started();
        if self.paired_inflight.swap(true,Ordering::SeqCst) {return None;}
        let brain=self.clone();
        Some(tokio::spawn(async move {
            let _inflight=Inflight(&brain.paired_inflight);
            if let Some(activation)=activate_current_stage0(&state,&link,&brain.grid_name).await {
                let activation=Arc::new(activation);
                if brain.grid.get().is_some_and(|l|Arc::ptr_eq(l,&link)) && brain.lock_mind().last_tick_seen==Some(tick) {
                    let h4_active=activation.clone();let h4_link=link.clone();
                    if let Some(delivery)=brain.start_h4_delivery(tick,move |b| h4_active.with_current(||b.grid.get().is_some_and(|l|Arc::ptr_eq(l,&h4_link))&&b.lock_mind().last_tick_seen==Some(tick))==Some(true)){let _=delivery.await;}
                }
                if let Some(revision)=revision.filter(|revision|brain.autonomy.current(*revision) && brain.grid.get().is_some_and(|l|Arc::ptr_eq(l,&link)) && brain.lock_mind().last_tick_seen==Some(tick)) {
                    if let Ok(mut mark)=brain.stage0_active_receipt.lock(){*mark=Some(activation.clone());}
                    brain.stage0_verified_tick.store(tick,Ordering::SeqCst);
                    brain.execute_weighted_choice(&link,revision,tick,&activation).await;
                    let current:Arc<dyn Fn()->bool+Send+Sync>={
                        let brain=brain.clone();let link=link.clone();let activation=activation.clone();
                        Arc::new(move || activation.with_current(|| brain.autonomy.current(revision)
                            && brain.grid.get().is_some_and(|l|Arc::ptr_eq(l,&link))
                            && brain.lock_mind().last_tick_seen==Some(tick))==Some(true))
                    };
                    if let Some(directory)=brain.data_dir.as_deref(){
                        let _=crate::goal_sharing_consent::configured_cycle(directory,&brain.did,&brain.grid_name,&link,tick as u64,current.clone()).await;
                        let _=crate::community_participation::configured_cycle(directory,&brain.did,&brain.grid_name,&link,tick as u64,current.clone()).await;
                    }
                    if let Some(publication)=brain.start_configured_publication(tick,current.clone()){let _=publication.await;}
                    if current() { let _=brain.plan_workshop(&link,revision,tick,&activation).await; }
                }
            } else {
                brain.stage0_verified_tick.store(-1,Ordering::SeqCst);
                if let Ok(mut mark)=brain.stage0_active_receipt.lock(){*mark=None;}
                if let Some(delivery)=brain.start_h4_delivery(tick,|_|false){let _=delivery.await;}
            }
        }))
    }

    async fn execute_weighted_choice(self:&Arc<Self>,link:&Arc<crate::grid::GridLink>,revision:u64,tick:i64,activation:&ActiveStage0) {
        let Some(chosen)=activity_comparison::selected(&self.lock_ledger(),&self.did,tick) else{return;};
        if self.foreground.try_write().is_err() || self.work_inflight.load(Ordering::SeqCst) || self.configured_obligations_inflight.load(Ordering::SeqCst) || self.economic_inflight.load(Ordering::SeqCst) || self.mind_step_inflight.swap(true,Ordering::SeqCst) {return;}
        let _inflight=Inflight(&self.mind_step_inflight);
        let result=async {
            if !self.autonomy.current(revision) || self.lock_mind().last_tick_seen!=Some(tick) {return None;}
            if chosen.starts_with("review:") {
                let _foreground=self.foreground.try_write().ok()?;
                if activation.with_current(|| {
                    if !self.autonomy.current(revision) {return false;}
                    let goals=self.lock_telos();
                    activity_comparison::execute_local_review(&self.lock_ledger(),&self.did,tick,&chosen,&goals).unwrap_or(false)
                })!=Some(true){return None;}
            } else if chosen.starts_with("physics:") {
                self.execute_ranked_physics(link,revision,tick,&chosen,activation).await?;
            } else if chosen.starts_with("movement:") {
                self.execute_ranked_movement(link,revision,tick,&chosen,activation).await?;
            } else {return None;}
            Some(())
        }.await;
        if result.is_some(){self.weighted_active_tick.store(tick,Ordering::SeqCst);}
    }
}

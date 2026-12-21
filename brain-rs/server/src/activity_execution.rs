//! Trusted weighted scheduler. Only a current measured, paired release may execute
//! the exact choice from the latest committed comparison.
use crate::{activity_comparison, brain::Brain, stage0_release::activate_current_stage0};
use std::{path::PathBuf, sync::{Arc, atomic::Ordering}};

impl Brain {
    pub(crate) fn start_weighted_activity(self: &Arc<Self>, tick: i64) -> Option<tokio::task::JoinHandle<()>> {
        let state=PathBuf::from(std::env::var_os("NOESIS_STAGE0_STATE_FILE")?);
        if !state.is_absolute() || self.data_dir.is_none() || !self.autonomy.configured() || tick<0 {return None;}
        let link=self.grid.get()?.clone();
        let revision=self.autonomy.started()?;
        let chosen=activity_comparison::selected(&self.lock_ledger(),&self.did,tick)?;
        if self.foreground.try_write().is_err() || self.work_inflight.load(Ordering::SeqCst) || self.configured_obligations_inflight.load(Ordering::SeqCst) || self.economic_inflight.load(Ordering::SeqCst) || self.mind_step_inflight.swap(true,Ordering::SeqCst) {return None;}
        let brain=self.clone();
        Some(tokio::spawn(async move {
            let result=async {
                let activation=activate_current_stage0(&state,&link,&brain.grid_name).await?;
                if !brain.autonomy.current(revision) || !brain.grid.get().is_some_and(|l|Arc::ptr_eq(l,&link)) {return None;}
                if chosen.starts_with("review:") {
                    let _foreground=brain.foreground.try_write().ok()?;
                    if activation.with_current(|| {
                        if !brain.autonomy.current(revision) {return false;}
                        let goals=brain.lock_telos();
                        activity_comparison::execute_local_review(&brain.lock_ledger(),&brain.did,tick,&chosen,&goals).unwrap_or(false)
                    })!=Some(true){return None;}
                } else if chosen.starts_with("physics:") {
                    brain.execute_ranked_physics(&link,revision,tick,&chosen,&activation).await?;
                } else if chosen.starts_with("movement:") {
                    brain.execute_ranked_movement(&link,revision,tick,&chosen,&activation).await?;
                } else {return None;}
                Some(())
            }.await;
            if result.is_some() {brain.weighted_active_tick.store(tick,Ordering::SeqCst);}
            brain.mind_step_inflight.store(false,Ordering::SeqCst);
        }))
    }
}

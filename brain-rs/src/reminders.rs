//! Reminders (`reminders/store.py`): notes a Nous sets for its future self, fired once when
//! their tick arrives. Off the Grid they come only from scheduled `reminder` tasks, which carry
//! a tick and no condition.

#[derive(Debug, Clone, PartialEq)]
pub struct Reminder {
    pub id: String,
    pub note: String,
    pub due_tick: Option<i64>,
    pub fired: bool,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct ReminderStore {
    pub reminders: Vec<Reminder>,
    counter: u64,
}

impl ReminderStore {
    pub fn schedule(&mut self, note: &str, due_tick: Option<i64>) {
        self.counter += 1;
        self.reminders.push(Reminder { id: format!("rem-{}", self.counter), note: note.to_string(), due_tick, fired: false });
    }

    /// Mark every reminder due at `tick` fired, and return their notes in schedule order.
    pub fn fire_due(&mut self, tick: i64) -> Vec<String> {
        let mut fired = Vec::new();
        for r in &mut self.reminders {
            if !r.fired && r.due_tick.is_some_and(|due| tick >= due) {
                r.fired = true;
                fired.push(r.note.clone());
            }
        }
        fired
    }

    pub fn pending(&self) -> Vec<&Reminder> {
        self.reminders.iter().filter(|r| !r.fired).collect()
    }
}

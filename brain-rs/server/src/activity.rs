//! Local, per-Brain activity. Only categories, counts and monotonic times survive a call.
use noesis_brain::json::{self, Object, Value};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Inference,
    Tools,
    Grid,
    Social,
    Construction,
}
const KINDS: [(Kind, &str); 5] = [
    (Kind::Inference, "inference"),
    (Kind::Tools, "tools"),
    (Kind::Grid, "grid"),
    (Kind::Social, "social"),
    (Kind::Construction, "construction"),
];

#[derive(Default)]
struct Category {
    starts: Vec<Duration>,
    finished: i64,
    last: Option<(Duration, Duration)>,
}

#[derive(Default)]
struct State {
    categories: [Category; KINDS.len()],
    busy_since: Option<Duration>,
    busy_ms: i64,
    rate: Option<f64>,
}

fn ms(time: Duration) -> i64 {
    time.as_millis() as i64
}

impl State {
    fn start(&mut self, kind: Kind, now: Duration) {
        self.categories[kind as usize].starts.push(now);
        self.busy_since.get_or_insert(now);
    }

    // P-DOING-01. A span leaves exactly once, including when a future is dropped.
    fn end(&mut self, kind: Kind, start: Duration, now: Duration, tokens: Option<i64>) {
        let row = &mut self.categories[kind as usize];
        let index = row
            .starts
            .iter()
            .position(|s| *s == start)
            .expect("paired start");
        row.starts.remove(index);
        row.finished = row.finished.saturating_add(1);
        row.last = Some((now, now - start));
        if kind == Kind::Inference {
            // P-DOING-02. Average over the full request, including model routing.
            let elapsed = ms(now - start);
            self.rate = tokens
                .filter(|n| *n >= 0 && elapsed > 0)
                .map(|n| n as f64 * 1000. / elapsed as f64);
        }
        // P-DOING-04. Quantize interval endpoints on the same clock as uptime.
        if self.categories.iter().all(|c| c.starts.is_empty()) {
            self.busy_ms += ms(now) - ms(self.busy_since.take().unwrap());
        }
    }

    fn snapshot(&self, now: Duration) -> Value {
        let busy = self.busy_ms + self.busy_since.map_or(0, |at| ms(now) - ms(at));
        let mut fields = vec![
            ("uptime_ms".into(), Value::Int(ms(now))),
            ("busy_ms".into(), Value::Int(busy)),
        ];
        let duration = |d: Option<Duration>| d.map_or(Value::Null, |v| Value::Int(ms(v)));
        for (kind, name) in KINDS {
            let row = &self.categories[kind as usize];
            let mut values = vec![
                ("active".into(), Value::Int(row.starts.len() as i64)),
                ("finished".into(), Value::Int(row.finished)),
                (
                    "elapsed_ms".into(),
                    duration(row.starts.first().map(|at| now - *at)),
                ),
                (
                    "last_ms".into(),
                    duration(row.last.map(|(_, duration)| duration)),
                ),
                ("age_ms".into(), duration(row.last.map(|(at, _)| now - at))),
            ];
            if kind == Kind::Inference {
                values.push((
                    "tokens_per_second".into(),
                    self.rate.map_or(Value::Null, Value::Float),
                ));
            }
            fields.push((name.into(), Value::Object(values)));
        }
        Value::Object(fields)
    }
}

#[derive(Clone)]
pub struct Activity {
    origin: Instant,
    state: Arc<Mutex<State>>,
}

impl Default for Activity {
    fn default() -> Self {
        Self {
            origin: Instant::now(),
            state: Default::default(),
        }
    }
}

impl Activity {
    pub fn begin(&self, kind: Kind) -> Span {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        let start = self.origin.elapsed();
        state.start(kind, start);
        Span {
            activity: self.clone(),
            kind,
            start,
            tokens: None,
        }
    }

    pub fn snapshot(&self) -> Value {
        self.state
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .snapshot(self.origin.elapsed())
    }
}

#[must_use]
pub struct Span {
    activity: Activity,
    kind: Kind,
    start: Duration,
    tokens: Option<i64>,
}

impl Span {
    pub fn reply(mut self, usage: &Object) {
        if let Some(Value::Int(n)) = json::get(usage, "completion_tokens") {
            self.tokens = Some(*n);
        }
    }
}

impl Drop for Span {
    fn drop(&mut self) {
        let mut state = self
            .activity
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        state.end(
            self.kind,
            self.start,
            self.activity.origin.elapsed(),
            self.tokens,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn field<'a>(row: &'a Value, name: &str) -> &'a Value {
        let Value::Object(fields) = row else {
            panic!("row expected")
        };
        json::get(fields, name).unwrap()
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        // P-DOING-01. Concurrent calls may finish out of order or get cancelled.
        #[test]
        fn spans(ops in prop::collection::vec((0..5usize,any::<bool>(),0..30usize,0..5000u64),0..32)) {
            let activity=Activity::default();
            let mut state=State::default();
            let mut live=Vec::new();
            let mut finished=[0i64;5];
            let mut now=Duration::ZERO;
            let mut busy=0;
            for (index,start,pick,us) in ops {
                let dt=Duration::from_micros(us);
                now+=dt;
                if !live.is_empty(){busy+=ms(now)-ms(now-dt);}
                if start || live.is_empty() {
                    let kind=KINDS[index].0;
                    state.start(kind,now);
                    live.push((kind,now,activity.begin(kind)));
                } else {
                    let (kind,at,guard)=live.remove(pick%live.len());
                    state.end(kind,at,now,None);
                    drop(guard);
                    finished[kind as usize]+=1;
                }
                let snapshot=state.snapshot(now);
                let actual=activity.snapshot();
                prop_assert_eq!(field(&snapshot,"busy_ms"),&Value::Int(busy));
                prop_assert_eq!(field(&snapshot,"uptime_ms"),&Value::Int(now.as_millis() as i64));
                for (kind,key) in KINDS {
                    let expected=live.iter().filter(|s| s.0==kind).count();
                    for data in [&actual,&snapshot] {
                        let row=field(data,key);
                        prop_assert_eq!(field(row,"active"),&Value::Int(expected as i64));
                        prop_assert_eq!(field(row,"finished"),&Value::Int(finished[kind as usize]));
                    }
                    let oldest=live.iter().find(|s| s.0==kind).map(|s|Value::Int((now-s.1).as_millis() as i64)).unwrap_or(Value::Null);
                    prop_assert_eq!(field(field(&snapshot,key),"elapsed_ms"),&oldest);
                }
            }
        }

        // P-DOING-02. A missing count, failure or zero duration clears a previous rate.
        #[test]
        fn latest_rate(rows in prop::collection::vec((prop_oneof![Just(0i64),any::<i64>()],0..20u64,any::<bool>()),1..24)) {
            let mut state=State::default();
            let mut now=Duration::ZERO;
            for (n,ms,reported) in rows {
                let start=now;
                state.start(Kind::Inference,start);
                now+=Duration::from_millis(ms);
                state.end(Kind::Inference,start,now,reported.then_some(n));
                let result=state.snapshot(now);
                let rate=field(field(&result,"inference"),"tokens_per_second");
                if reported && n>=0 && ms>0 {
                    let Value::Float(v)=rate else {panic!("expected rate")};
                    prop_assert!((v*ms as f64/1000.0-n as f64).abs()<=1e-12*(n as f64).max(1.));
                } else {prop_assert_eq!(rate,&Value::Null);}
            }
        }
    }
}

//! P-PULSE-06. In-memory counts only. No model text, keys or identifiers.
use super::{json, Object, Value};
use std::sync::{Arc, Mutex};

#[derive(Default, Clone)]
pub struct Usage {
    counts: Arc<Mutex<[i64; 4]>>,
    pub activity: crate::activity::Activity,
}

impl Usage {
    pub fn record(&self, usage: &Object) {
        let mut counts = self.counts.lock().unwrap_or_else(|e| e.into_inner());
        let (input, output) = (
            json::get(usage, "prompt_tokens"),
            json::get(usage, "completion_tokens"),
        );
        let delta = match (input, output) {
            (Some(Value::Int(i)), Some(Value::Int(o))) if *i >= 0 && *o >= 0 => [*i, *o, 1, 0],
            _ => [0, 0, 0, 1],
        };
        for (count, n) in counts.iter_mut().zip(delta) {
            *count = count.saturating_add(n);
        }
    }

    pub fn snapshot(&self) -> Value {
        let totals = *self.counts.lock().unwrap_or_else(|e| e.into_inner());
        let mut fields: Object = ["input", "output", "reported", "missing"]
            .into_iter()
            .zip(totals)
            .map(|(key, n)| (key.to_string(), Value::Int(n)))
            .collect();
        fields.push(("activity".into(), self.activity.snapshot()));
        Value::Object(fields)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    proptest! {
        #![proptest_config(ProptestConfig::with_cases(1000))]
        #[test]
        fn reported_tokens(rows in prop::collection::vec((any::<i64>(),any::<i64>(),any::<bool>()),1..60)) {
            let usage = Usage::default();
            let mut expected = [0i128;4];
            for (i,o,present) in rows {
                usage.clone().record(&vec![("prompt_tokens".into(),Value::Int(i)),
                    ("completion_tokens".into(), if present { Value::Int(o) } else { Value::Null })]);
                if present && i>=0 && o>=0 {
                    expected[0]+=i as i128;
                    expected[1]+=o as i128;
                    expected[2]+=1;
                } else { expected[3]+=1; }
                prop_assert_eq!(*usage.counts.lock().unwrap(), expected.map(|n| n.min(i64::MAX as i128) as i64));
            }
        }
    }
}

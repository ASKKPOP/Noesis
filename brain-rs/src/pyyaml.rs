//! YAML read the way the Python Brain reads its configuration: PyYAML's `yaml.safe_load`
//! (YAML 1.1).
//!
//! YAML 1.2 readers, `yaml-rust2`'s own loader among them, disagree with PyYAML on plain
//! scalars: `yes` / `no` / `on` / `off` are booleans here, `010` is octal, `1e3` (no dot) is
//! text, `1_000` is 1000 and `1:30` is 90. So the document is built from the parser's
//! events and every plain scalar is resolved with PyYAML's rules. A repeated key keeps its
//! first position and its last value, like a Python dict. Not supported: timestamps stay
//! text (the Brain only prints them, and a date prints as written), and merge keys (`<<`).

use std::collections::HashMap;

use yaml_rust2::parser::{Event, EventReceiver, Parser};
use yaml_rust2::scanner::TScalarStyle;

use crate::json::Value;
use crate::pytext::py_str;

/// A plain (unquoted) scalar as PyYAML resolves it.
pub fn resolve_plain(text: &str) -> Value {
    match text {
        "" | "~" | "null" | "Null" | "NULL" => return Value::Null,
        "yes" | "Yes" | "YES" | "true" | "True" | "TRUE" | "on" | "On" | "ON" => return Value::Bool(true),
        "no" | "No" | "NO" | "false" | "False" | "FALSE" | "off" | "Off" | "OFF" => return Value::Bool(false),
        _ => {}
    }
    resolve_int(text).or_else(|| resolve_float(text)).unwrap_or_else(|| Value::Str(text.to_string()))
}

fn split_sign(text: &str) -> (bool, &str) {
    match text.as_bytes().first() {
        Some(b'-') => (true, &text[1..]),
        Some(b'+') => (false, &text[1..]),
        _ => (false, text),
    }
}

fn all_in(s: &str, allowed: impl Fn(u8) -> bool) -> bool {
    !s.is_empty() && s.bytes().all(allowed)
}

fn digit_or_underscore(b: u8) -> bool {
    b.is_ascii_digit() || b == b'_'
}

/// `[0-9][0-9_]*(:[0-5]?[0-9])+` split at the colons; the head must start with 1–9 for an
/// integer, any digit for a float.
fn sexagesimal(body: &str, head_nonzero: bool) -> Option<Vec<&str>> {
    let parts: Vec<&str> = body.split(':').collect();
    let head = parts[0];
    if parts.len() < 2 || !all_in(head, digit_or_underscore) || !head.as_bytes()[0].is_ascii_digit() {
        return None;
    }
    if head_nonzero && head.as_bytes()[0] == b'0' {
        return None;
    }
    let tail_ok = parts[1..].iter().all(|p| match p.as_bytes() {
        [d] => d.is_ascii_digit(),
        [t, d] => (b'0'..=b'5').contains(t) && d.is_ascii_digit(),
        _ => false,
    });
    tail_ok.then_some(parts)
}

fn integer(negative: bool, digits: &str, radix: u32) -> Option<Value> {
    let digits = digits.replace('_', "");
    if digits.is_empty() {
        return None; // PyYAML raises on `0b_`; the value stays text here
    }
    match i64::from_str_radix(&digits, radix) {
        Ok(n) => Some(Value::Int(if negative { -n } else { n })),
        Err(_) if radix == 10 => {
            Some(Value::BigInt(format!("{}{}", if negative { "-" } else { "" }, digits.trim_start_matches('0'))))
        }
        Err(_) => None,
    }
}

fn resolve_int(text: &str) -> Option<Value> {
    let (negative, body) = split_sign(text);
    if let Some(bits) = body.strip_prefix("0b") {
        return if all_in(bits, |b| b == b'0' || b == b'1' || b == b'_') { integer(negative, bits, 2) } else { None };
    }
    if let Some(hex) = body.strip_prefix("0x") {
        return if all_in(hex, |b| b.is_ascii_hexdigit() || b == b'_') { integer(negative, hex, 16) } else { None };
    }
    if body == "0" {
        return Some(Value::Int(0));
    }
    if body.len() > 1 && body.starts_with('0') && all_in(&body[1..], |b| (b'0'..=b'7').contains(&b) || b == b'_') {
        let rest = body[1..].replace('_', "");
        return if rest.is_empty() { Some(Value::Int(0)) } else { integer(negative, &rest, 8) };
    }
    if body.starts_with(|c: char| ('1'..='9').contains(&c)) && all_in(body, digit_or_underscore) {
        return integer(negative, body, 10);
    }
    let mut value: i64 = 0;
    for part in sexagesimal(body, true)? {
        value = value.checked_mul(60)?.checked_add(part.replace('_', "").parse::<i64>().ok()?)?;
    }
    Some(Value::Int(if negative { -value } else { value }))
}

fn resolve_float(text: &str) -> Option<Value> {
    let (negative, body) = split_sign(text);
    let signed = text.len() != body.len();
    let sign = if negative { -1.0 } else { 1.0 };
    match body {
        ".inf" | ".Inf" | ".INF" => return Some(Value::Float(sign * f64::INFINITY)),
        ".nan" | ".NaN" | ".NAN" if !signed => return Some(Value::Float(f64::NAN)),
        _ => {}
    }
    // base 60: `[0-9][0-9_]*(:[0-5]?[0-9])+\.[0-9_]*`
    if let Some((whole, frac)) = body.rsplit_once('.') {
        if whole.contains(':') {
            if !frac.bytes().all(digit_or_underscore) {
                return None;
            }
            let mut value = 0.0;
            for part in sexagesimal(whole, false)? {
                value = value * 60.0 + part.replace('_', "").parse::<f64>().ok()?;
            }
            let frac = frac.replace('_', "");
            if !frac.is_empty() {
                value += format!("0.{frac}").parse::<f64>().ok()?;
            }
            return Some(Value::Float(sign * value));
        }
    }
    // `[0-9][0-9_]*\.[0-9_]*([eE][-+][0-9]+)?`, or unsigned `\.[0-9][0-9_]*([eE][-+][0-9]+)?`
    let (mantissa, exponent) = match body.find(['e', 'E']) {
        Some(i) => (&body[..i], Some(&body[i + 1..])),
        None => (body, None),
    };
    let (whole, frac) = mantissa.split_once('.')?;
    let frac_ok = frac.bytes().all(digit_or_underscore);
    let shape_ok = if whole.is_empty() {
        !signed && frac.as_bytes().first().is_some_and(u8::is_ascii_digit) && frac_ok
    } else {
        all_in(whole, digit_or_underscore) && whole.as_bytes()[0].is_ascii_digit() && frac_ok
    };
    let exponent_ok = exponent.is_none_or(|e| {
        e.len() >= 2 && (e.starts_with('+') || e.starts_with('-')) && e[1..].bytes().all(|b| b.is_ascii_digit())
    });
    if !shape_ok || !exponent_ok {
        return None;
    }
    let whole = whole.replace('_', "");
    let frac = frac.replace('_', "");
    let normal = format!(
        "{}.{}{}",
        if whole.is_empty() { "0" } else { &whole },
        if frac.is_empty() { "0" } else { &frac },
        exponent.map_or(String::new(), |e| format!("e{e}"))
    );
    Some(Value::Float(sign * normal.parse::<f64>().ok()?))
}

/// Python dict key equality between two loaded keys: `True == 1 == 1.0`, `False == 0`.
fn same_key(a: &Value, b: &Value) -> bool {
    let number = |v: &Value| match v {
        Value::Bool(b) => Some(f64::from(u8::from(*b))),
        Value::Int(n) => Some(*n as f64),
        Value::Float(x) => Some(*x),
        _ => None,
    };
    match (number(a), number(b)) {
        (Some(x), Some(y)) => x == y,
        (None, None) => a == b,
        _ => false,
    }
}

#[derive(Default)]
struct Builder {
    /// Open containers: the value so far, a mapping key waiting for its value, the anchor.
    stack: Vec<(Value, Option<Value>, usize)>,
    /// The keys of each open mapping, as loaded, beside their text in the object.
    keys: Vec<Vec<Value>>,
    anchors: HashMap<usize, Value>,
    doc: Option<Value>,
    error: Option<String>,
}

impl Builder {
    fn add(&mut self, value: Value, anchor: usize) {
        if anchor > 0 {
            self.anchors.insert(anchor, value.clone());
        }
        match self.stack.last_mut() {
            None => {
                if self.doc.is_none() {
                    self.doc = Some(value);
                }
            }
            Some((Value::List(items), _, _)) => items.push(value),
            Some((Value::Object(object), pending, _)) => match pending.take() {
                None => *pending = Some(value),
                Some(key) => {
                    let keys = self.keys.last_mut().expect("a key list per open mapping");
                    // A repeated key keeps its first form and position and takes the last value.
                    match keys.iter().position(|k| same_key(k, &key)) {
                        Some(i) => object[i].1 = value,
                        None => {
                            object.push((py_str(Some(&key)), value));
                            keys.push(key);
                        }
                    }
                }
            },
            Some(_) => self.error = Some("internal: a scalar on the container stack".into()),
        }
    }
}

impl EventReceiver for Builder {
    fn on_event(&mut self, ev: Event) {
        match ev {
            Event::Scalar(text, style, anchor, tag) => {
                if style == TScalarStyle::Plain && tag.is_none() && text == "=" {
                    // PyYAML resolves a lone `=` to the `value` tag, which safe_load refuses.
                    self.error = Some("could not determine a constructor for the tag 'tag:yaml.org,2002:value'".into());
                    return;
                }
                let explicit_str = tag.as_ref().is_some_and(|t| t.suffix == "str" || t.suffix.ends_with(":str"));
                let value =
                    if style == TScalarStyle::Plain && !explicit_str { resolve_plain(&text) } else { Value::Str(text) };
                self.add(value, anchor);
            }
            Event::SequenceStart(anchor, _) => self.stack.push((Value::List(Vec::new()), None, anchor)),
            Event::MappingStart(anchor, _) => {
                self.stack.push((Value::Object(Vec::new()), None, anchor));
                self.keys.push(Vec::new());
            }
            Event::SequenceEnd | Event::MappingEnd => {
                if let Some((value, _, anchor)) = self.stack.pop() {
                    if matches!(value, Value::Object(_)) {
                        self.keys.pop();
                    }
                    self.add(value, anchor);
                }
            }
            Event::Alias(id) => match self.anchors.get(&id).cloned() {
                Some(value) => self.add(value, 0),
                None => self.error = Some("an alias names no anchor".into()),
            },
            _ => {}
        }
    }
}

/// `yaml.safe_load(text)` of the first document; `Ok(None)` for an empty document.
pub fn safe_load(text: &str) -> Result<Option<Value>, String> {
    let mut builder = Builder::default();
    Parser::new_from_str(text).load(&mut builder, false).map_err(|e| format!("not valid YAML: {e}"))?;
    match builder.error {
        Some(why) => Err(format!("not valid YAML: {why}")),
        None => Ok(builder.doc),
    }
}

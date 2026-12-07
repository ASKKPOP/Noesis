//! `int(text)` as Python reads a decimal integer from text, for query parameters.
//!
//! Python first turns every Unicode decimal digit into its ASCII digit and every Unicode
//! space into a space, then reads: optional surrounding spaces, an optional sign, digits
//! with single underscores allowed between them. Anything else is a `ValueError`.

use crate::pytext::is_space;

/// The zero of every block of Unicode decimal digits (category Nd), Unicode 16.0, as
/// Python 3.14's `unicodedata` lists it. Each block is ten consecutive code points 0–9.
const DIGIT_ZEROS: [u32; 76] = [
    0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6, 0xe50, 0xed0,
    0xf20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0, 0x1c40, 0x1c50, 0xa620,
    0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30, 0x10d40, 0x11066, 0x110f0, 0x11136,
    0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x116d0, 0x116da, 0x11730, 0x118e0, 0x11950, 0x11bf0,
    0x11c50, 0x11d50, 0x11da0, 0x11f50, 0x16130, 0x16a60, 0x16ac0, 0x16b50, 0x16d70, 0x1ccf0, 0x1d7ce, 0x1d7d8,
    0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e4f0, 0x1e5f1, 0x1e950, 0x1fbf0,
];

/// The value of a Unicode decimal digit, or `None`.
pub fn decimal_digit(c: char) -> Option<u8> {
    let code = c as u32;
    // DIGIT_ZEROS is sorted: the block, if any, starts at the last zero at or below `code`.
    let i = DIGIT_ZEROS.partition_point(|&zero| zero <= code);
    let zero = *DIGIT_ZEROS.get(i.checked_sub(1)?)?;
    let value = code - zero;
    (value < 10).then_some(value as u8)
}

/// `int(text)`, saturated to the i64 range (the sign is kept). `None` where Python raises.
pub fn parse_int(text: &str) -> Option<i64> {
    // Python: transform digits and spaces, then strip ASCII whitespace.
    let mapped: Vec<char> = text
        .chars()
        .map(|c| if is_space(c) { ' ' } else { decimal_digit(c).map_or(c, |d| char::from(b'0' + d)) })
        .collect();
    let mut s = &mapped[..];
    while let [first, rest @ ..] = s {
        if !first.is_ascii_whitespace() && *first != ' ' {
            break;
        }
        s = rest;
    }
    while let [rest @ .., last] = s {
        if !last.is_ascii_whitespace() && *last != ' ' {
            break;
        }
        s = rest;
    }
    let negative = match s.first() {
        Some('-') => true,
        Some('+') => false,
        _ => {
            return digits(s, false);
        }
    };
    digits(&s[1..], negative)
}

fn digits(s: &[char], negative: bool) -> Option<i64> {
    if s.is_empty() || s[0] == '_' || s[s.len() - 1] == '_' {
        return None;
    }
    let mut value: i64 = 0;
    let mut previous_underscore = false;
    for &c in s {
        if c == '_' {
            if previous_underscore {
                return None;
            }
            previous_underscore = true;
            continue;
        }
        previous_underscore = false;
        let d = c.to_digit(10)? as i64;
        value = value.saturating_mul(10).saturating_add(d);
    }
    Some(if negative { -value } else { value })
}

/// `float(text)`: Unicode digits and whitespace read as Python reads them, single
/// underscores between digits, `inf` / `infinity` / `nan` in any case. `None` where Python raises.
pub fn parse_float(text: &str) -> Option<f64> {
    let mapped: String = text
        .chars()
        .map(|c| if is_space(c) { ' ' } else { decimal_digit(c).map_or(c, |d| char::from(b'0' + d)) })
        .collect();
    let s = mapped.trim_matches(|c: char| c == ' ' || c.is_ascii_whitespace());
    let chars: Vec<char> = s.chars().collect();
    let mut cleaned = String::with_capacity(s.len());
    for (i, &c) in chars.iter().enumerate() {
        if c == '_' {
            let between = i > 0 && chars[i - 1].is_ascii_digit() && chars.get(i + 1).is_some_and(char::is_ascii_digit);
            if !between {
                return None;
            }
            continue;
        }
        if !(c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')) {
            return None;
        }
        cleaned.push(c);
    }
    cleaned.parse().ok()
}

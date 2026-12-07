//! Reading a stored timestamp back the way the Python Brain does:
//! `datetime.fromisoformat(text).isoformat()`.
//!
//! Only the forms the Brain's databases hold are read: what `isoformat()` writes
//! (`2026-12-01T09:30:00.123456+05:30`, with or without the fraction or the offset), what
//! SQLite's `datetime('now')` writes (`2026-12-01 09:30:00`), a bare date, and `Z`. Python
//! accepts more (`T09:30`, `+0530`, any separator, week dates) and its grammar differs
//! between versions; those are refused here. See `brain/parity/README.md`.

fn number(s: &[u8]) -> Option<u32> {
    if s.is_empty() || !s.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(s.iter().fold(0, |n, d| n * 10 + u32::from(d - b'0')))
}

fn days_in_month(year: u32, month: u32) -> u32 {
    match month {
        2 if year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400)) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// `HH:MM:SS` → seconds, with the hour bounded by `max_hour`.
fn clock(s: &[u8], max_hour: u32) -> Option<(u32, u32, u32)> {
    if s.len() != 8 || s[2] != b':' || s[5] != b':' {
        return None;
    }
    let (h, m, sec) = (number(&s[0..2])?, number(&s[3..5])?, number(&s[6..8])?);
    (h <= max_hour && m <= 59 && sec <= 59).then_some((h, m, sec))
}

/// A fraction of 1–6 digits, as microseconds.
fn fraction(s: &[u8]) -> Option<u32> {
    if s.is_empty() || s.len() > 6 {
        return None;
    }
    Some(number(s)? * 10u32.pow(6 - s.len() as u32))
}

/// The offset after the time: `Z`, or `±HH:MM`, `±HH:MM:SS`, `±HH:MM:SS.ffffff`.
/// Python reads each field as two digits without a range check and refuses only an
/// offset of a whole day or more (`+05:60` is `+06:00`). Returns (sign, seconds, µs).
fn offset(s: &[u8]) -> Option<(i8, u32, u32)> {
    if s == b"Z" {
        return Some((1, 0, 0));
    }
    let sign = match s.first()? {
        b'+' => 1,
        b'-' => -1,
        _ => return None,
    };
    let rest = &s[1..];
    let fields = |t: &[u8]| -> Option<u32> {
        let (h, m) = (number(t.get(0..2)?)?, number(t.get(3..5)?)?);
        (t[2] == b':').then_some(h * 3600 + m * 60)
    };
    let (seconds, us) = match rest.len() {
        5 => (fields(rest)?, 0),
        8 if rest[5] == b':' => (fields(rest)? + number(&rest[6..8])?, 0),
        n if n > 9 && rest[5] == b':' && rest[8] == b'.' => (fields(rest)? + number(&rest[6..8])?, fraction(&rest[9..])?),
        _ => return None,
    };
    (seconds < 86_400).then_some((sign, seconds, us))
}

/// `datetime.fromisoformat(text).isoformat()`, or `None` where it is refused.
pub fn read_back(text: &str) -> Option<String> {
    let s = text.as_bytes();
    if s.len() < 10 || s[4] != b'-' || s[7] != b'-' {
        return None;
    }
    let (year, month, day) = (number(&s[0..4])?, number(&s[5..7])?, number(&s[8..10])?);
    if year == 0 || !(1..=12).contains(&month) || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let date = format!("{year:04}-{month:02}-{day:02}");
    if s.len() == 10 {
        return Some(format!("{date}T00:00:00"));
    }
    if s[10] != b'T' && s[10] != b' ' {
        return None;
    }
    let rest = &s[11..];
    let (h, m, sec) = clock(rest.get(..8)?, 23)?;
    let mut rest = &rest[8..];
    let mut micro = 0;
    if rest.first() == Some(&b'.') {
        let digits = rest[1..].iter().take_while(|c| c.is_ascii_digit()).count();
        micro = fraction(&rest[1..1 + digits])?;
        rest = &rest[1 + digits..];
    }
    let mut out = format!("{date}T{h:02}:{m:02}:{sec:02}");
    if micro != 0 {
        out.push_str(&format!(".{micro:06}"));
    }
    if rest.is_empty() {
        return Some(out);
    }
    let (sign, seconds, us) = offset(rest)?;
    // CPython makes a zero-second offset UTC even when it has microseconds.
    if seconds == 0 {
        out.push_str("+00:00");
        return Some(out);
    }
    out.push(if sign > 0 { '+' } else { '-' });
    out.push_str(&format!("{:02}:{:02}", seconds / 3600, seconds / 60 % 60));
    if seconds % 60 != 0 || us != 0 {
        out.push_str(&format!(":{:02}", seconds % 60));
    }
    if us != 0 {
        out.push_str(&format!(".{us:06}"));
    }
    Some(out)
}

/// `datetime.fromtimestamp(secs + micros/1e6, timezone.utc).isoformat()`: the microseconds
/// are written only when they are not zero, as Python writes them.
pub fn utc_isoformat(secs: i64, micros: u32) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Days since 1970-01-01 to a civil date (H. Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let fraction = if micros == 0 { String::new() } else { format!(".{micros:06}") };
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}{fraction}+00:00",
        rem / 3600,
        rem / 60 % 60,
        rem % 60
    )
}
